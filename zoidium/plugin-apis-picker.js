(function (global) {
  "use strict";

  // CM3 add picker fixes ----------------------------------------------
  //
  // The Effects and Objects add picker (ui-1.0.72.js, generateAdd) builds a
  // Map from the live registry array when it opens, then searches with
  // `new Fuse(array)`. Fuse reads that array lazily, so an entry a plugin
  // registers while the picker is open is found by search but has no Map row,
  // and appendChild(undefined) throws. Searching a snapshot keeps the results
  // aligned with the rows the picker built.
  //
  // The picker's `name` key also carries a 0.4 weight on the description, so
  // Fuse can rank "Time Offset" (its description mentions bevel) above "Bevel
  // Alpha" for the query "Bevel". Instances keyed on `name` are therefore
  // re-ordered by name match tier: exact, then prefix, then substring, then
  // the rest. Fuse's order is kept inside each tier.
  function fuseKeysIncludeName(keys) {
    return Array.isArray(keys) && keys.some(function (key) {
      return key === "name" || (!!key && typeof key === "object" && key.name === "name");
    });
  }

  function nameMatchTier(name, query) {
    if (name === query) return 0;
    if (name.indexOf(query) === 0) return 1;
    if (name.indexOf(query) !== -1) return 2;
    return 3;
  }

  function rankByNameMatch(results, pattern, wrapped) {
    if (!Array.isArray(results) || results.length < 2 || typeof pattern !== "string") return results;
    var query = pattern.trim().toLowerCase();
    if (!query) return results;
    var tiers = [[], [], [], []];
    results.forEach(function (result) {
      var item = wrapped ? result && result.item : result;
      var name = item && typeof item.name === "string" ? item.name.toLowerCase() : "";
      tiers[nameMatchTier(name, query)].push(result);
    });
    return tiers[0].concat(tiers[1], tiers[2], tiers[3]);
  }

  function installFuseSnapshots() {
    var OriginalFuse = global.Fuse;
    if (typeof OriginalFuse !== "function" || OriginalFuse.__zoidiumSnapshot) return;
    function SnapshotFuse(list, options) {
      var source = Array.isArray(list) ? list.slice() : list;
      var fuse = Reflect.construct(OriginalFuse, [source, options], SnapshotFuse);
      if (options && fuseKeysIncludeName(options.keys)) {
        var wrapped = !!(Array.isArray(options.include) && options.include.length);
        // Looked up at call time, so the Native FX prototype patch still applies.
        Object.defineProperty(fuse, "search", {
          configurable: true,
          writable: true,
          value: function search(pattern) {
            var results = OriginalFuse.prototype.search.apply(this, arguments);
            try {
              return rankByNameMatch(results, pattern, wrapped);
            } catch (_error) {
              // Ranking is cosmetic; the unranked results still answer the query.
              return results;
            }
          },
        });
      }
      return fuse;
    }
    // Instances share CM3's prototype, so prototype patches (such as the
    // Native FX search priority) keep applying.
    SnapshotFuse.prototype = OriginalFuse.prototype;
    Object.keys(OriginalFuse).forEach(function (key) { SnapshotFuse[key] = OriginalFuse[key]; });
    Object.defineProperty(SnapshotFuse, "__zoidiumSnapshot", { value: true });
    global.Fuse = SnapshotFuse;
  }

  // CM3's picker key handler moves the highlight through lastElementChild and
  // nextElementSibling, then reads classList on the result. With no matching
  // rows that result is null and the handler throws. Arrow keys in that state
  // have nothing to move, so they stop before reaching CM3.
  function installEmptyPickerArrowGuard() {
    if (typeof global.addEventListener !== "function") return;
    global.addEventListener("keydown", function (event) {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      var input = event.target;
      if (!input || !input.classList || !input.classList.contains("pz-filterbox")) return;
      var panel = input.parentElement;
      var children = panel && panel.children ? Array.prototype.slice.call(panel.children) : [];
      var list = children.find(function (child) { return child.classList && child.classList.contains("pz-options"); });
      var hasRows = !!list && Array.prototype.some.call(list.children, function (child) {
        return child.tagName === "LI";
      });
      if (hasRows) return;
      if (!event.isComposing && event.keyCode !== 229) event.preventDefault();
      event.stopPropagation();
    }, true);
  }

  installFuseSnapshots();
  installEmptyPickerArrowGuard();
})(typeof globalThis !== "undefined" ? globalThis : this);

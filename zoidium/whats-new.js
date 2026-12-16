// The What's new window: after an update it lists the changes since the version
// this browser last acknowledged. The same rule serves every deployment. A dev
// build moves one version at a time, and a main build moves over several, so it
// shows all versions in between.
// Notes come from zoidium/release-notes.js. Settings (zoidium/settings.js) owns
// the switch that turns the window off and a button that opens it at any time.
(function installWhatsNew(global) {
  "use strict";

  var STORAGE_KEY = "zoidium.whats-new";
  var TOUR_KEY = "zoidium.welcome-tour.completed";
  var WINDOW_ID = "zoidium:whats-new";
  var PUBLIC_SITE = "https://zoidium.pages.dev";
  var SECTIONS = [["added", "Added"], ["changed", "Changed"], ["fixed", "Fixed"]];
  // Browsers that used Zoidium before this window existed have no record. On dev
  // they already had version 340. Elsewhere 340 itself was the last big release,
  // and nothing has told those users about it yet.
  var FIRST_SEEN = { dev: 340, main: 339 };

  function currentVersion() {
    return Number(global.ZOIDIUM_RUNTIME?.assetVersion) || 0;
  }

  function isLoopback() {
    return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(global.location?.hostname || "");
  }

  // The desktop app serves the main release from a loopback address too.
  function channel() {
    if (isLoopback()) return /Electron\//.test(global.navigator?.userAgent || "") ? "main" : "dev";
    return /^dev\./.test(global.location?.hostname || "") ? "dev" : "main";
  }

  function notes() {
    return Array.isArray(global.ZoidiumReleaseNotes) ? global.ZoidiumReleaseNotes : [];
  }

  function readSeen() {
    try {
      var value = JSON.parse(global.localStorage.getItem(STORAGE_KEY) || "null");
      return value && Number.isFinite(value.seen) ? value.seen : null;
    } catch (_error) {
      return null;
    }
  }

  function writeSeen(version) {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify({ seen: version }));
      return true;
    } catch (_error) {
      return false;
    }
  }

  function usedBefore() {
    try {
      return global.localStorage.getItem(TOUR_KEY) === "true";
    } catch (_error) {
      return false;
    }
  }

  function element(tagName, className, text) {
    var node = global.document.createElement(tagName);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  // **bold** is the only markup a note can use.
  function appendText(node, text) {
    String(text).split("**").forEach(function (part, index) {
      if (!part) return;
      node.appendChild(index % 2 ? element("strong", "", part) : global.document.createTextNode(part));
    });
    return node;
  }

  function formatDate(value) {
    var date = new Date(value + "T00:00:00Z");
    if (Number.isNaN(date.getTime())) return "";
    return date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
  }

  function renderRelease(release) {
    var section = element("section", "zoidium-whats-new-release");
    var heading = element("h2", "", "Version " + release.version);
    heading.appendChild(element("span", "zoidium-whats-new-date", formatDate(release.date)));
    section.appendChild(heading);
    if (release.intro) section.appendChild(appendText(element("p"), release.intro));
    SECTIONS.forEach(function (entry) {
      var items = release[entry[0]];
      if (!items || !items.length) return;
      section.appendChild(element("h3", "", entry[1]));
      var list = element("ul");
      items.forEach(function (item) { list.appendChild(appendText(element("li"), item)); });
      section.appendChild(list);
    });
    return section;
  }

  // The desktop app and a local server have no documentation pages.
  function changelogUrl() {
    return (isLoopback() ? PUBLIC_SITE : "") + "/docs/changelog/";
  }

  function mount(body, options) {
    var controls = global.ZoidiumUI.controls;
    var scroller = element("div", "zoidium-whats-new-notes");
    options.shown.forEach(function (release) { scroller.appendChild(renderRelease(release)); });
    if (options.earlier.length) {
      var more = controls.button({
        title: "Show earlier versions",
        onClick: function () {
          options.earlier.forEach(function (release) { scroller.insertBefore(renderRelease(release), more.element); });
          more.element.remove();
        },
      });
      scroller.appendChild(more.element);
    }
    body.appendChild(scroller);
    if (!options.startup) return;
    body.appendChild(controls.checkbox({
      label: "Don't show this again until the next update",
      value: false,
      // Applies at once, so a reload without closing the window counts too.
      onChange: function (checked) { writeSeen(checked ? options.current : options.seen); },
    }).element);
    body.appendChild(controls.note("To turn off update notes completely, open Settings.").element);
  }

  function show(options) {
    var height = Math.min(560, Math.max(260, (global.innerHeight || 720) - 80));
    return global.ZoidiumUI.openWindow({
      id: WINDOW_ID,
      className: "zoidium-whats-new",
      title: "What's new in Zoidium",
      subtitle: "Version " + options.current,
      placement: "center",
      width: 520,
      height: height,
      mount: function (body, win) {
        mount(body, options);
        win.setFooter([
          {
            title: "Full changelog",
            onClick: function () { global.open(changelogUrl(), "_blank", "noopener,noreferrer"); },
          },
          { title: "Close", variant: "primary", onClick: function () { win.close(); } },
        ]);
        return function () {};
      },
    });
  }

  // Opens the window on request, with the newest version first.
  function open() {
    var current = currentVersion();
    var known = notes().filter(function (release) { return release.version <= current; });
    global.ZoidiumUI.getWindow?.(WINDOW_ID)?.close();
    return show({ startup: false, current: current, shown: known.slice(0, 1), earlier: known.slice(1) });
  }

  function start() {
    var current = currentVersion();
    if (!current || typeof global.ZoidiumUI?.openWindow !== "function") return;
    var seen = readSeen();
    // A first visit has nothing to compare with, and the welcome notice is open.
    // With update notes off, later versions count as seen.
    if (seen === null && !usedBefore() || global.ZoidiumSettings?.showsUpdateNotes?.() === false) {
      writeSeen(current);
      return;
    }
    if (seen === null) seen = Math.min(current, FIRST_SEEN[channel()]);
    // Without storage the choice below could not be kept, so do not nag.
    if (!writeSeen(seen)) return;
    var known = notes().filter(function (release) { return release.version <= current; });
    var shown = known.filter(function (release) { return release.version > seen; });
    if (!shown.length) return;
    show({ startup: true, current: current, seen: seen, shown: shown, earlier: known.slice(shown.length) });
  }

  global.ZoidiumWhatsNew = Object.freeze({ open: open });

  if (global.document.readyState === "loading") {
    global.document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})(window);

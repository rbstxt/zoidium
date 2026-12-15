"use strict";

// Optical Flares options window browser area: Flare, Elements and Presets tabs
// with tiles, favorites and custom-layer entries.

module.exports = function createBrowser(deps) {
    var PZ = deps.PZ;
    var ctl = deps.ctl;
    var winData = deps.winData;
    var thumbs = deps.thumbs;
    var root = deps.root;
    var view = deps.view;
    var types = deps.types;
    var typeOptions = deps.typeOptions;
    var makeElement = deps.makeElement;
    var makeButton = deps.makeButton;
    var read = deps.read;
    var safeType = deps.safeType;
    var selectedElement = deps.selectedElement;
    var applyPreset = deps.applyPreset;
    var applyRecords = deps.applyRecords;
    var addElementOfType = deps.addElementOfType;
    var addCustomElement = deps.addCustomElement;
    var duplicateElement = deps.duplicateElement;
    var removeElement = deps.removeElement;
    var moveElement = deps.moveElement;
    var resetAll = deps.resetAll;
    var renderStack = deps.renderStack;

    var addType = 0;
    var checker = winData.loadPreviewBg() === "checker";
    var favs = winData.loadFavs();
    var browserTab = "flare";
    var lensMode = "basic";
    var presetCategory = "Cinematic";
    var presetFavOnly = false;

    function addElement() {
        addElementOfType(addType);
    }

        function checkerClass(canvas) {
            if (!canvas || !canvas.classList) return;
            if (typeof canvas.classList.toggle !== "function") return;
            canvas.classList.toggle("of-checker", checker);
        }

        /* ---------------- browser ---------------- */

        function makeTile(name, type, tint, onClick) {
            var tile = makeElement("div", "of-tile");
            tile.title = name;
            var canvas = makeElement("canvas");
            canvas.width = 160;
            canvas.height = 56;
            checkerClass(canvas);
            thumbs.drawThumb(canvas, type, tint);
            tile.appendChild(canvas);
            var row = makeElement("div", "of-tile-row");
            row.appendChild(makeElement("span", "of-tile-name", name));
            tile.appendChild(row);
            tile.onclick = function () { onClick(); };
            return tile;
        }

        function browserGrid() {
            var grid = makeElement("div", "of-grid");
            return grid;
        }

        function renderFlareTab(panel) {
            if (!panel) return;
            panel.textContent = "";
            var grid = browserGrid();
            PZ.opticalflares.PRESETS.forEach(function (preset) {
                var thumbType = preset.key === "sparkle" ? 7 : preset.key === "scifi" ? 9
                    : preset.key === "anamorphic" ? 3 : 0;
                grid.appendChild(makeTile(preset.name, thumbType, [1, 1, 1], function () {
                    applyPreset(preset.key);
                }));
            });
            panel.appendChild(grid);
            panel.appendChild(ctl.buttonRow([{
                title: "Reset All",
                hint: "Restores the default stack and every flare setting. Undo restores the previous state.",
                onClick: resetAll,
            }]).element);
            view.panels.flare = panel;
        }

        function selectedElementType() {
            var element = selectedElement();
            return element ? safeType(element) : -1;
        }

        function renderElementsTab() {
            var panel = view.panels.elements;
            if (!panel) return;
            panel.textContent = "";
            var sub = makeElement("div", "of-sub");
            var basicButton = makeButton("Basic", "of-mini" + (lensMode === "basic" ? " on" : ""), "Show the element types", function () {
                lensMode = "basic";
                renderElementsTab();
            });
            var customButton = makeButton("Custom", "of-mini" + (lensMode === "custom" ? " on" : ""), "Show the custom layers", function () {
                lensMode = "custom";
                renderElementsTab();
            });
            sub.appendChild(basicButton);
            sub.appendChild(customButton);
            panel.appendChild(sub);
            var grid = browserGrid();
            if (lensMode === "basic") {
                var activeType = selectedElementType();
                types.forEach(function (type, index) {
                    var tile = makeTile(type.name, index, type.color, function () {
                        addElementOfType(index);
                    });
                    if (index === activeType && tile.classList) tile.classList.add("active");
                    grid.appendChild(tile);
                });
            } else {
                var layers = root.properties.positioning.customLayers;
                ["layer1", "layer2", "layer3"].forEach(function (key, slot) {
                    var layer = layers && layers[key];
                    var asset = layer ? read(layer) : null;
                    var tile = makeTile(
                        asset ? "Custom Layer " + (slot + 1) : "Custom " + (slot + 1) + " (empty)",
                        0,
                        [1, 1, 1],
                        function () {
                            if (!asset) return;
                            addCustomElement(slot);
                        }
                    );
                    grid.appendChild(tile);
                });
                var hint = makeElement("div", "of-hint",
                    "Assign Custom Layers in the Custom Layers section, then use them as a Lens Texture.");
                panel.appendChild(grid);
                panel.appendChild(hint);
                return;
            }
            panel.appendChild(grid);
        }

        function refreshElementsTab() {
            if (view.panels && view.panels.elements) renderElementsTab();
        }

        function renderPresetsTab(panel) {
            if (!panel) return;
            panel.textContent = "";
            var category = ctl.select({
                label: "Presets",
                value: presetCategory,
                options: ["Cinematic", "Rainbow (8)", "Gold (8)"].map(function (name) {
                    return { value: name.replace(/ \(8\)$/, ""), label: name };
                }),
                onChange: function (v) {
                    presetCategory = v;
                    renderPresetsTab(view.panels.presets);
                },
            });
            panel.appendChild(category.element);
            var favOnly = ctl.checkbox({
                label: "Favorites only",
                value: presetFavOnly,
                onChange: function (v) {
                    presetFavOnly = Boolean(v);
                    renderPresetsTab(view.panels.presets);
                },
            });
            panel.appendChild(favOnly.element);
            var grid = browserGrid();
            var names = thumbs.variantNames(presetCategory);
            var shown = 0;
            names.forEach(function (name, idx) {
                var favKey = presetCategory + ":" + name;
                if (presetFavOnly && !favs[favKey]) return;
                shown += 1;
                var tile = makeTile((favs[favKey] ? "* " : "") + name,
                    thumbs.variantThumbType(presetCategory, idx), thumbs.variantTint(presetCategory, idx), function () {
                        applyRecords(thumbs.variantRecords(presetCategory, idx));
                    });
                var row = tile.children && tile.children[tile.children.length - 1];
                var favButton = makeButton(favs[favKey] ? "Unfav" : "Fav",
                    "of-mini" + (favs[favKey] ? " on" : ""), "Toggle favorite", function () {
                        if (favs[favKey]) delete favs[favKey];
                        else favs[favKey] = true;
                        winData.saveFavs(favs);
                        renderPresetsTab(view.panels.presets);
                    });
                if (row) row.appendChild(favButton);
                else tile.appendChild(favButton);
                grid.appendChild(tile);
            });
            panel.appendChild(grid);
            var count = presetCategory === "Cinematic" ? "8 cinematic presets - Afterglow to Flash In The Darkness"
                : presetCategory === "Rainbow" ? "8 rainbow flares presets"
                : "8 gold flares presets";
            panel.appendChild(makeElement("div", "of-section-label",
                shown === names.length ? count : shown + " of " + names.length + " favorites"));
            view.panels.presets = panel;
        }

        function browserSection(section) {
            var bgRow = makeElement("div", "of-sub");
            var bgSelect = ctl.select({
                label: "Preview bg",
                value: checker ? "checker" : "black",
                options: [
                    { value: "black", label: "Black" },
                    { value: "checker", label: "Checker" },
                ],
                onChange: function (v) {
                    checker = v === "checker";
                    winData.savePreviewBg(checker ? "checker" : "black");
                    renderStack();
                    if (view.panels.flare) renderFlareTab(view.panels.flare);
                    refreshElementsTab();
                    if (view.panels.presets) renderPresetsTab(view.panels.presets);
                },
            });
            bgRow.appendChild(bgSelect.element);
            section.body.appendChild(bgRow);
            view.panels = {};
            section.body.appendChild(ctl.tabs({
                value: browserTab,
                tabs: [
                    {
                        id: "flare",
                        title: "Flare",
                        render: function (panel) { renderFlareTab(panel); },
                    },
                    {
                        id: "elements",
                        title: "Elements",
                        render: function (panel) {
                            view.panels.elements = panel;
                            renderElementsTab();
                        },
                    },
                    {
                        id: "presets",
                        title: "Presets",
                        render: function (panel) { renderPresetsTab(panel); },
                    },
                ],
                onChange: function (id) { browserTab = id; },
            }).element);
        }

        function elementsSection(section) {
            var addSelect = ctl.select({
                label: "Add type",
                value: String(addType),
                options: typeOptions(),
                onChange: function (v) { addType = Number(v); },
            });
            view.stackList = makeElement("div", "of-stack");
            view.emptyNote = makeElement("div", "of-hint", "No elements. Add one or apply a preset.");
            section.body.appendChild(addSelect.element);
            section.body.appendChild(view.stackList);
            section.body.appendChild(view.emptyNote);
            section.body.appendChild(ctl.buttonRow([
                { title: "Add", variant: "primary", onClick: addElement },
                { title: "Duplicate", onClick: duplicateElement },
                { title: "Remove", variant: "danger", onClick: removeElement },
            ]).element);
            section.body.appendChild(ctl.buttonRow([
                { title: "Move Up", onClick: function () { moveElement(-1); } },
                { title: "Move Down", onClick: function () { moveElement(1); } },
            ]).element);
        }

        function resetRow(section, title, hint, onReset) {
            section.body.appendChild(ctl.buttonRow([{
                title: title,
                hint: hint,
                onClick: onReset,
            }]).element);
        }


    return {
        checkerClass: checkerClass,
        refreshElementsTab: refreshElementsTab,
        browserSection: browserSection,
        elementsSection: elementsSection,
        resetRow: resetRow,
    };
};

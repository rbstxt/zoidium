"use strict";

// Optical Flares options window element stack operations: insert, remove,
// move, presets and resets through the host object list commands.

module.exports = function createStack(deps) {
    var root = deps.root;
    var edit = deps.edit;
    var editContext = deps.editContext;
    var group = deps.group;
    var renderStack = deps.renderStack;
    var PZ = deps.PZ;
    var winData = deps.winData;
    var Element = deps.Element;
    var ops = deps.ops;
    var types = deps.types;
    var record = deps.record;
    var getSelected = deps.getSelected;
    var setSelected = deps.setSelected;
    var getSuspended = deps.getSuspended;
    var setSuspended = deps.setSuspended;

        /* ---------------- stack operations ---------------- */

        function insertAt(index, data) {
            edit.createObject.call(editContext, {
                newParentAddress: root.stack.getAddress(),
                newIdx: index,
                baseType: root.stack.type,
                subType: data.type,
                data: data,
            });
        }

        function removeAt(index) {
            edit.deleteObject.call(editContext, {
                oldParentAddress: root.stack.getAddress(),
                oldIdx: index,
            });
        }

        function moveTo(from, to) {
            var address = root.stack.getAddress();
            edit.moveObject.call(editContext, {
                oldParentAddress: address,
                oldIdx: from,
                newParentAddress: address,
                newIdx: to,
            });
        }

        // Runs one or more stack edits as a single undo step, then refreshes
        // the window once.
        function mutate(fn) {
            setSuspended(getSuspended() + 1);
            try {
                group(fn);
            } finally {
                setSuspended(getSuspended() - 1);
            }
            renderStack();
        }

        function selectedElement() {
            var selected = getSelected();
            return selected >= 0 && selected < root.stack.length ? root.stack[selected] : null;
        }

        function addElementOfType(type) {
            mutate(function () {
                insertAt(root.stack.length, winData.copy(Element.create(type)));
                setSelected(root.stack.length - 1);
            });
        }

        function addCustomElement(slot) {
            mutate(function () {
                var data = winData.copy(Element.create(0));
                if (data.properties && data.properties.lensTexture) {
                    data.properties.lensTexture.textureImage = slot + 7;
                }
                insertAt(root.stack.length, data);
                setSelected(root.stack.length - 1);
            });
        }

        function duplicateElement() {
            var element = selectedElement();
            if (!element) return;
            var selected = getSelected();
            mutate(function () {
                insertAt(selected + 1, winData.copy(element));
                setSelected(selected + 1);
            });
        }

        function removeElement() {
            if (!selectedElement()) return;
            var selected = getSelected();
            mutate(function () {
                removeAt(selected);
                setSelected(Math.max(0, Math.min(selected, root.stack.length - 1)));
            });
        }

        function moveElement(delta) {
            var selected = getSelected();
            var target = selected + delta;
            if (!selectedElement() || target < 0 || target >= root.stack.length) return;
            mutate(function () {
                moveTo(selected, target);
                setSelected(target);
            });
        }

        function applyRecords(records) {
            mutate(function () {
                for (var i = root.stack.length - 1; i >= 0; i--) removeAt(i);
                records.forEach(function (data, index) {
                    insertAt(index, data);
                });
                setSelected(0);
            });
        }

        function applyPreset(key) {
            applyRecords(PZ.opticalflares.presetData(key));
        }

        // Restores the default stack and every root property group in one
        // undo step.
        function resetAll() {
            mutate(function () {
                ops.resetAll(root.properties.flareSetup);
                ops.resetAll(root.properties.positioning);
                ops.resetAll(root.properties.motionBlur);
                ops.resetAll(root.properties.global);
                for (var i = root.stack.length - 1; i >= 0; i--) removeAt(i);
                PZ.opticalflares.presetData("default").forEach(function (data, index) {
                    insertAt(index, data);
                });
                setSelected(0);
            });
        }

        function resetGroup(list) {
            if (!list) return;
            group(function () { ops.resetAll(list); });
            renderStack();
        }

        function resetSelectedElement() {
            var element = selectedElement();
            if (!element) return;
            group(function () {
                ops.resetAll(element.properties.element);
                ops.resetAll(element.properties.globalParams);
                ops.resetAll(element.properties.matteBox);
                ops.resetAll(element.properties.lensTexture);
            });
            renderStack();
        }

        function changeType(element, index) {
            var old = element.type;
            if (old === index) return;
            var nameProp = element.properties.name;
            var oldName = nameProp.get();
            var typeProp = element.properties.element.elementType;
            group(function () {
                record(typeProp, index, old);
                if (oldName === types[old].name) record(nameProp, types[index].name, oldName);
            });
        }


    return {
        insertAt: insertAt,
        removeAt: removeAt,
        moveTo: moveTo,
        mutate: mutate,
        selectedElement: selectedElement,
        addElementOfType: addElementOfType,
        addCustomElement: addCustomElement,
        duplicateElement: duplicateElement,
        removeElement: removeElement,
        moveElement: moveElement,
        applyRecords: applyRecords,
        applyPreset: applyPreset,
        resetAll: resetAll,
        resetGroup: resetGroup,
        resetSelectedElement: resetSelectedElement,
        changeType: changeType,
    };
};

(function installObject3DRegistry() {
  "use strict";

  if (
    typeof PZ === "undefined" ||
    !PZ.object3d ||
    typeof PZ.object3d.create !== "function"
  ) {
    return;
  }

  PZ.zoidium = PZ.zoidium || {};
  if (PZ.zoidium.object3d && PZ.zoidium.object3d.__zoidiumRegistryPatch) {
    return;
  }

  var THREE_API = typeof THREE !== "undefined" ? THREE : null;
  var originalCreate = PZ.object3d.create;
  var classRegistry = new Map();
  var trackedObjects = iterableWeakSet();
  var missingObjects = iterableWeakSet();
  var usageTracker = null;
  var typePattern = /^zoidium:([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/;

  // Projects own both registered and missing objects. The registry needs
  // iteration for restoration and usage checks without owning retired graphs.
  function iterableWeakSet() {
    const entries = new WeakMap(), references = new Set();
    const cleanup = new FinalizationRegistry(reference => references.delete(reference));
    return {
      add(object) {
        if (!entries.has(object)) {
          const reference = new WeakRef(object);
          entries.set(object, reference);
          references.add(reference);
          cleanup.register(object, reference, reference);
        }
        return this;
      },
      has(object) { return entries.has(object); },
      delete(object) {
        const reference = entries.get(object);
        if (!reference) return false;
        entries.delete(object);
        cleanup.unregister(reference);
        return references.delete(reference);
      },
      *[Symbol.iterator]() {
        for (const reference of references) {
          const object = reference.deref();
          if (object) yield object;
          else references.delete(reference);
        }
      },
      forEach(visit) { for (const object of this) visit(object, object, this); },
    };
  }

  // Shared JSON clone (zoidium/shared/props.js). This pre-init script runs
  // before the shared overlay scripts load, but cloneJson is only called at
  // runtime, once every overlay script is in place. Pinned by
  // test/shared-helpers.test.js.
  function cloneJson(value) {
    return ZoidiumPluginApis.props.cloneJson(value);
  }

  function parseType(type) {
    var match = typeof type === "string" ? type.match(typePattern) : null;
    return match
      ? {
          pluginId: match[1],
          objectId: match[2],
        }
      : null;
  }

  function isPluginType(type) {
    return typeof type === "string" && type.indexOf("zoidium:") === 0;
  }

  function getObjectMetadata(type, definition, missing) {
    var parsed = parseType(type) || {};
    return {
      id: definition && definition.pluginId || parsed.pluginId || "unknown",
      name: definition && definition.pluginName || parsed.pluginId || "Unknown plugin",
      version: definition && definition.pluginVersion || "",
      author: definition && definition.pluginAuthor || "",
      object: definition && definition.objectId || parsed.objectId || type,
      objectType: type,
      objectName: definition && definition.name || parsed.objectId || type,
      missing: Boolean(missing),
    };
  }

  function notifyTrack(object, missing) {
    if (!usageTracker || typeof usageTracker.track !== "function") {
      return;
    }
    try {
      usageTracker.track(object, object._zoidiumObjectMetadata, Boolean(missing));
    } catch (error) {
      console.error("Zoidium object3d usage tracker failed", error);
    }
  }

  function trackObject(object, metadata, missing) {
    trackedObjects.add(object);
    if (missing) {
      missingObjects.add(object);
    } else {
      missingObjects.delete(object);
    }
    object._zoidiumObjectMetadata = metadata;
    object._zoidiumMissingObject = Boolean(missing);
    notifyTrack(object, missing);
  }

  function untrackObject(object) {
    var wasTracked = trackedObjects.delete(object);
    missingObjects.delete(object);
    if (!wasTracked || !usageTracker || typeof usageTracker.untrack !== "function") {
      return;
    }
    try {
      usageTracker.untrack(object, object._zoidiumObjectMetadata, Boolean(object._zoidiumMissingObject));
    } catch (error) {
      console.error("Zoidium object3d usage tracker cleanup failed", error);
    }
  }

  function createMissing(type, data) {
    var metadata = getObjectMetadata(type, null, true);
    var missing = type === "zoidium:text-plus/character-material" && PZ.object3d.group
      ? new MissingCharacterMaterial(type)
      : new MissingObject3D(type, metadata);
    missing.type = type;
    trackObject(missing, metadata, true);
    if (data !== undefined) {
      missing.load(data);
    }
    return missing;
  }

  function instantiate(definition) {
    var instance;
    try {
      if (
        definition.factory.prototype &&
        definition.factory.prototype instanceof PZ.object3d
      ) {
        instance = new definition.factory();
      } else {
        instance = definition.factory({
          PZ: PZ,
          THREE: THREE_API,
          type: definition.type,
          definition: definition,
          getAsset: definition.getAsset,
        });
      }

      if (
        typeof instance === "function" &&
        instance.prototype instanceof PZ.object3d
      ) {
        instance = new instance();
      }
    } catch (error) {
      console.error("Zoidium 3D object factory failed for " + definition.type, error);
      return createMissing(definition.type);
    }

    if (!(instance instanceof PZ.object3d)) {
      console.error("Zoidium 3D object factory did not return a PZ.object3d: " + definition.type);
      return createMissing(definition.type);
    }

    if (typeof instance.load !== "function" || instance.load === PZ.object3d.prototype.load) {
      console.error("Zoidium 3D object class has no custom load method: " + definition.type);
      return createMissing(definition.type);
    }

    instance.type = definition.type;
    if (definition.name) {
      // The object picker name is the persisted default name for a new object.
      // Keep it aligned with the manifest entry instead of CM3's generic
      // "3D Object" fallback.
      instance.defaultName = definition.name;
    }
    trackObject(instance, getObjectMetadata(definition.type, definition, false), false);

    var originalLoad = instance.load;
    instance.load = function (data) {
      var serializableData = data;
      if (data && typeof data.toJSON === "function") {
        serializableData = data.toJSON();
      }
      var migratedData = serializableData;
      if (typeof definition.migrate === "function") {
        migratedData = definition.migrate(
          cloneJson(serializableData),
          serializableData && serializableData.schemaVersion || 0
        );
        if (migratedData === undefined) {
          migratedData = serializableData;
        }
      }
      return originalLoad.call(this, migratedData);
    };

    var originalUnload = instance.unload;
    instance.unload = function () {
      untrackObject(this);
      if (typeof originalUnload === "function") {
        return originalUnload.apply(this, arguments);
      }
      return undefined;
    };

    return instance;
  }

  function registerClass(definition) {
    definition = definition || {};
    var type = String(definition.type || "");
    if (!parseType(type)) {
      throw new Error(
        "A custom 3D object type must use zoidium:<plugin-id>/<object-id>: " + type
      );
    }
    var factory = definition.factory || definition.create;
    if (typeof factory !== "function") {
      throw new Error("A custom 3D object class requires a factory: " + type);
    }
    if (classRegistry.has(type)) {
      throw new Error("A custom 3D object class is already registered: " + type);
    }

    var parsed = parseType(type);
    var entry = {
      type: type,
      schemaVersion: Number(definition.schemaVersion) || 1,
      factory: factory,
      migrate: definition.migrate,
      getAsset: definition.getAsset,
      pluginId: definition.pluginId || parsed.pluginId,
      pluginName: definition.pluginName || parsed.pluginId,
      pluginVersion: definition.pluginVersion || "",
      pluginAuthor: definition.pluginAuthor || "",
      objectId: definition.objectId || parsed.objectId,
      name: definition.name || parsed.objectId,
    };
    classRegistry.set(type, entry);

    return function unregister() {
      unregisterClass(type);
    };
  }

  function belongsToCurrentProject(object) {
    var project = globalThis.CM && globalThis.CM.project;
    // Standalone hosts have no editor to distinguish active and retired trees.
    if (!project) return true;
    var seen = new Set();
    for (var current = object; current && !seen.has(current); current = current.parent) {
      if (current === project) return true;
      seen.add(current);
    }
    return false;
  }

  function unregisterClass(type) {
    var entry = classRegistry.get(type);
    if (!entry) {
      return;
    }
    var active = Array.from(trackedObjects).some(function (object) {
      return (
        !missingObjects.has(object) && belongsToCurrentProject(object) &&
        object._zoidiumObjectMetadata &&
        object._zoidiumObjectMetadata.objectType === type
      );
    });
    if (active) {
      throw new Error("Cannot unregister a 3D object class while it is in use: " + type);
    }
    classRegistry.delete(type);
  }

  function forPlugin(plugin, manifest, getAsset) {
    plugin = plugin || {};
    if (typeof manifest === "function" && getAsset === undefined) {
      getAsset = manifest;
      manifest = null;
    }
    var declaredTypes = new Set();
    var declaredNames = new Map();
    if (manifest && Array.isArray(manifest.objectClasses)) {
      manifest.objectClasses.forEach(function (definition) {
        if (!definition) return;
        declaredTypes.add(definition.type);
        if (definition.name) declaredNames.set(definition.type, definition.name);
      });
    }
    return {
      registerClass: function (definition) {
        definition = definition || {};
        var rawType = String(definition.type || "");
        var type = rawType.indexOf("zoidium:") === 0
          ? rawType
          : "zoidium:" + plugin.id + "/" + rawType;
        var parsed = parseType(type);
        if (!parsed || parsed.pluginId !== plugin.id) {
          throw new Error("A plugin may only register its own 3D object namespace: " + type);
        }
        if (manifest && !declaredTypes.has(type)) {
          throw new Error("The 3D object class is not declared by the plugin manifest: " + type);
        }
        return registerClass({
          type: type,
          schemaVersion: definition.schemaVersion,
          factory: definition.factory || definition.create,
          migrate: definition.migrate,
          getAsset: getAsset,
          pluginId: plugin.id,
          pluginName: plugin.name || plugin.id,
          pluginVersion: plugin.version || "",
          pluginAuthor: plugin.author || "",
          objectId: definition.objectId || parsed.objectId,
          name: declaredNames.get(type) || definition.name || parsed.objectId,
        });
      },
      parseType: parseType,
    };
  }

  // The list can change while a replacement loads, so the fallback takes
  // the replacement's current slot, never the slot it had at the start.
  function restoreFailed(parent, replacement, type, data, error) {
    replacement.unload();
    var fallback = createMissing(type, data);
    var index = parent.indexOf(replacement);
    if (index >= 0) parent.splice(index, 1, fallback);
    else untrackObject(fallback);
    console.error("Zoidium could not restore 3D object " + type, error);
  }

  function restoreMissing(pluginId) {
    var candidates = Array.from(missingObjects).filter(function (object) {
      return !pluginId || object._zoidiumObjectMetadata && object._zoidiumObjectMetadata.id === pluginId;
    });

    return candidates.reduce(function (promise, missing) {
      return promise.then(function () {
        var parent = missing.parent;
        if (!parent || typeof parent.indexOf !== "function") {
          untrackObject(missing);
          return;
        }
        var index = parent.indexOf(missing);
        if (index < 0) {
          untrackObject(missing);
          return;
        }

        var data = missing.toJSON();
        var replacement = PZ.object3d.create(data && data.type || missing.missingType);
        missing.unload();
        parent.splice(index, 1, replacement);

        try {
          var loading = replacement.load(data);
          replacement.loading = loading;
          return Promise.resolve(loading).then(function () {
            if (replacement._zoidiumMissingObject) {
              throw new Error("The object class is still unavailable: " + missing.missingType);
            }
          }).catch(function (error) {
            restoreFailed(parent, replacement, missing.missingType, data, error);
          });
        } catch (error) {
          restoreFailed(parent, replacement, missing.missingType, data, error);
        }
      });
    }, Promise.resolve());
  }

  function unregisterPlugin(pluginId) {
    Array.from(classRegistry.keys()).forEach(function (type) {
      var entry = classRegistry.get(type);
      if (entry && entry.pluginId === pluginId) {
        unregisterClass(type);
      }
    });
  }

  function setUsageTracker(tracker) {
    usageTracker = tracker || null;
    if (!usageTracker || typeof usageTracker.track !== "function") {
      return;
    }
    trackedObjects.forEach(function (object) {
      notifyTrack(object, missingObjects.has(object));
    });
  }

  function isInUse(pluginId) {
    return Array.from(trackedObjects).some(function (object) {
      return (
        !missingObjects.has(object) && belongsToCurrentProject(object) &&
        object._zoidiumObjectMetadata &&
        object._zoidiumObjectMetadata.id === pluginId
      );
    });
  }

  // Material parents retain a native Group when Text+ is unavailable. Their
  // serialized slot payloads stay untouched while descendant Text renders.
  class MissingCharacterMaterial extends (PZ.object3d.group || PZ.object3d) {
    constructor(type) {
      super();
      this.missingType = type;
      this._zoidiumMissingData = { type: type, objects: [], customProperties: [] };
    }

    load(data) {
      if (data && typeof data.toJSON === "function") data = data.toJSON();
      this._zoidiumMissingData = cloneJson(data || this._zoidiumMissingData);
      var normalized = Object.assign({ objects: [], customProperties: [] }, this._zoidiumMissingData);
      super.load(normalized);
    }

    toJSON() {
      return Object.assign(cloneJson(this._zoidiumMissingData), super.toJSON(), { type: this.missingType });
    }

    unload() {
      super.unload();
      untrackObject(this);
    }
  }

  class MissingObject3D extends PZ.object3d {
    constructor(type, metadata) {
      super();
      this.missingType = type;
      this._zoidiumObjectMetadata = metadata;
      this._zoidiumMissingObject = true;
      this._zoidiumMissingData = {
        type: type,
        schemaVersion: 1,
      };
      this.threeObj =
        THREE_API && THREE_API.Object3D ? new THREE_API.Object3D() : null;
      this.properties.add("missingDependency", {
        dynamic: !0,
        name: "Missing 3D Object",
        type: PZ.property.type.TEXT,
        value: "Requires plugin: " + metadata.id,
        readOnly: !0,
      });
      this.properties.name.set("Missing " + metadata.objectName);
    }

    load(data) {
      this._zoidiumMissingData = cloneJson(data || this._zoidiumMissingData);
      if (!this._zoidiumMissingData.type) {
        this._zoidiumMissingData.type = this.missingType;
      }
      this.properties.name.set("Missing " + this._zoidiumObjectMetadata.objectName);
      this.properties.missingDependency.load();
    }

    toJSON() {
      return cloneJson(this._zoidiumMissingData);
    }

    update() {}

    prepare() {
      return Promise.resolve();
    }

    unload() {
      untrackObject(this);
    }
  }

  // CM3 stores each part of an imported OBJ file as the JSON of its geometry,
  // and three.js writes a random uuid there. The same file then became a new
  // asset on every import. Take the uuid from the content, so that equal parts
  // share one asset. Files that a user picks have a name and stay as they are.
  function installStableModelData() {
    var prototype = PZ.assetList && PZ.assetList.prototype;
    if (!prototype || typeof prototype.createFromFile !== "function") return;
    var createFromFile = prototype.createFromFile;
    prototype.createFromFile = async function createFromStableModelData(type, file) {
      var args = Array.from(arguments);
      if (type === PZ.asset.type.GEOMETRY && file && file.name === undefined && args[2] === undefined) {
        args[1] = await withContentUuid(file);
      }
      return createFromFile.apply(this, args);
    };
  }

  async function withContentUuid(blob) {
    if (blob.type !== "application/json") return blob;
    // The header is ASCII, so its length in characters is its length in bytes.
    var header = /^\{"metadata":\{[\x20-\x7e]*?\},"uuid":"(?=[0-9A-Fa-f-]{36}")/.exec(await blob.slice(0, 512).text());
    if (!header) return blob;
    var start = header[0], rest = blob.slice(start.length + 36);
    var hash = await PZ.asset.hash(new Blob([start, rest]));
    var uuid = hash.toUpperCase().replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");
    return new Blob([start, uuid, rest], { type: blob.type });
  }

  var api = {
    __zoidiumRegistryPatch: true,
    registerClass: registerClass,
    unregisterClass: unregisterClass,
    unregisterPlugin: unregisterPlugin,
    forPlugin: forPlugin,
    restoreMissing: restoreMissing,
    setUsageTracker: setUsageTracker,
    isInUse: isInUse,
    getTrackedObjects: function () {
      return Array.from(trackedObjects);
    },
    isRegistered: function (type) {
      return classRegistry.has(type);
    },
    parseType: parseType,
  };

  installStableModelData();
  PZ.zoidium.define("object3d", api, "core/object3d-registry");
  PZ.object3d.create = function (type) {
    if (isPluginType(type)) {
      var definition = classRegistry.get(type);
      return definition ? instantiate(definition) : createMissing(type);
    }
    return originalCreate.apply(this, arguments);
  };
})();

// Bound shared-camera evaluation to authored camera hierarchies. Plans are
// rebuilt for every lookup: property edits and shutter times can change both
// selection and dependencies while the project frame stays the same.
parts.cameraSearch = function (PZ, TYPE) {
  function isCamera(object) {
    return object.type === 6 || object.type === TYPE || object instanceof PZ.object3d.camera;
  }
  function hasExpression(value, seen) {
    if (!value || typeof value !== 'object') return false;
    if (seen) {
      if (seen.has(value)) return false;
      seen.add(value);
    }
    if (value.expression) return true;
    const nextSeen = seen || new Set([value]);
    // Inspect only property payloads, never ownership links or observers.
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) if (hasExpression(value[i], nextSeen)) return true;
      return false;
    }
    if (value instanceof PZ.propertyList) {
      for (const key in value) if (Object.prototype.hasOwnProperty.call(value, key) && hasExpression(value[key], nextSeen)) return true;
      return false;
    }
    return hasExpression(value.objects, nextSeen) || hasExpression(value.childProperties, nextSeen);
  }
  function plan(scene) {
    const nodes = [];
    const required = new Set();
    const ancestors = [];
    function walk(objects) {
      if (!objects) return;
      for (let i = 0; i < objects.length; i++) {
        const object = objects[i];
        nodes.push(object);
        if (isCamera(object)) {
          required.add(object);
          for (let j = 0; j < ancestors.length; j++) required.add(ancestors[j]);
        }
        if (object.objects) {
          ancestors.push(object);
          walk(object.objects);
          ancestors.pop();
        }
      }
    }
    walk(scene.objects);
    if (!required.size) return null;
    // Expressions may read world transforms or execute arbitrary native code.
    // Constraints and custom objects may depend on siblings as well. Inspect only
    // scenes with a possible camera, without evaluating any property reader.
    const constrained = nodes.some(object =>
      object.properties?.zoidiumTrackTo && object.properties.zoidiumTrackTo.value !== '' ||
      object.properties?.zoidiumFollow && object.properties.zoidiumFollow.value !== '');
    const full = constrained || nodes.some(object => hasExpression(object.properties) || hasExpression(object.customProperties) ||
      object.__zoidiumRepeater ||
      !(Number.isInteger(object.type) && object.type >= 0 && object.type <= 6 || object.type === 99 || object.type === TYPE) ||
      object.objects && !(PZ.object3d.group && Object.getPrototypeOf(object) === PZ.object3d.group.prototype));
    return { full, required, constrained };
  }
  function update(scene, time, evaluation) {
    function walk(objects) {
      for (const object of objects) {
        if (!evaluation.required.has(object)) continue;
        if (object.objects) {
          // Native groups recursively update their object list. Use a receiver
          // with only required children, sharing the real properties and Three
          // transform. Never replace or reparent the authored object list.
          const receiver = Object.create(object);
          receiver.objects = object.objects.filter(child => evaluation.required.has(child)).map(child => {
            if (!child.objects) return child;
            return { update: () => walk([child]) };
          });
          object.update.call(receiver, time);
        } else object.update(time);
      }
    }
    if (evaluation.constrained) scene.update(time);
    else if (evaluation.full) for (const object of scene.objects) object.update(time);
    else walk(scene.objects);
    scene.threeObj.updateMatrixWorld(true);
  }
  return { plan, update };
};

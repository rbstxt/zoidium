"use strict";
// Masks made from shapes. A shape comes from the Shape+ primitives and is
// stored as an ordinary closed mask path.
const { primitivePath } = require("./primitives.js");
const { nextOutlineColor } = require("./mask-metadata.js");
const g = require("./editor-geometry.js");

const SHAPES = [
  { id: "rectangle", label: "Rectangle" },
  { id: "rounded", label: "Rounded rectangle" },
  { id: "ellipse", label: "Ellipse" },
  { id: "polygon", label: "Polygon" },
  { id: "star", label: "Star" },
];

// Half the frame for rectangles, an equal-sided box for the round shapes.
function centeredBox(kind, [width, height], center = [width / 2, height / 2]) {
  const side = Math.min(width, height) * .6;
  const size = kind === "rectangle" || kind === "rounded" ? [width / 2, height / 2] : [side, side];
  return { center, size };
}

// Shift keeps the sides equal, Alt draws from the center.
function dragBox(start, end, { shiftKey, altKey } = {}) {
  let delta = g.sub(end, start);
  if (shiftKey) {
    const side = Math.max(...delta.map(Math.abs));
    delta = delta.map(value => value < 0 ? -side : side);
  }
  const size = delta.map(value => Math.max(.01, Math.abs(value)));
  return altKey ? { center: start, size: g.mul(size, 2) } : { center: g.add(start, g.mul(delta, .5)), size };
}

function shapeVertices(kind, { center, size }) {
  if (kind !== "polygon" && kind !== "star") return primitivePath({
    kind: kind === "ellipse" ? "ellipse" : "rectangle",
    properties: { position: center, size, roundness: kind === "rounded" ? Math.min(...size) * .15 : 0 },
  }).vertices;
  const corners = primitivePath({ kind: "polystar", properties: {
    mode: kind, points: 5, innerRadius: .25, outerRadius: .5,
    innerRoundness: 0, outerRoundness: 0, rotation: Math.PI,
  } }).vertices;
  // A sharp polystar corner is stored as two equal points.
  return corners.filter((_, i) => i % 2 === 0).map(({ point }) => ({
    point: point.map((value, axis) => center[axis] + value * size[axis]), in: [0, 0], out: [0, 0],
  }));
}

function insertShape(s, kind, box) {
  const masks = s.read(), vertices = shapeVertices(kind, box), vertexIds = vertices.map(() => s.nextId());
  const item = {
    id: s.nextId(), kind: "path", vertexIds,
    vertexModes: kind === "ellipse" ? Object.fromEntries(vertexIds.map(id => [id, "symmetric"])) : {},
    outlineColor: nextOutlineColor(masks),
    properties: { closed: 1, path: { animated: false, keyframes: [{ frame: 0, value: g.values(vertices), tween: 1 }] } },
  };
  s.pathHost.write([...masks, item]);
  s.pathController.activate(s.sharedPathHost, item.id);
  s.preview();
  return item.id;
}

// One pointer gesture on the preview. A click without a drag adds the
// default size at the pointer.
function shapeGesture(s, event, point) {
  const api = s.canvasApi, kind = s.drawShape, matrix = s.insertionMatrix(true);
  const at = e => api.local(point(e), { matrix });
  const snap = p => api.snap(p, s.active().vertexIds);
  const pressed = point(event);
  let start = at(event), created = false;
  if (!start) return null;
  function create(box) {
    if (!s.gesture.begin()) return;
    const pathId = insertShape(s, kind, box);
    // Activation ends the controller gesture; Escape needs it to cancel the drag.
    s.pathController.beginGesture({ kind: "pointer", pathId });
    created = true;
  }
  return {
    frame: s.localFrame(),
    move(e) {
      const end = at(e);
      if (!end || !created && Math.hypot(...g.sub(point(e), pressed)) < 3) return;
      if (!created) {
        create(dragBox(start, end, e));
        if (!created) return;
        start = snap(start);
      }
      s.setPoints(shapeVertices(kind, dragBox(start, snap(end), e)));
    },
    end() {
      if (!created) create(centeredBox(kind, s.layer.properties.resolution.get(), start));
      s.drawShape = null;
      s.canvas.style.cursor = api.cursorFor(null).css;
      s.gesture.finish();
      s.refresh(true);
    },
    cancel() {
      s.gesture.finish(true);
      s.refresh(true);
    },
  };
}

module.exports = { SHAPES, centeredBox, dragBox, shapeVertices, insertShape, shapeGesture };

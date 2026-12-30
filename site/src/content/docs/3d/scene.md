---
title: 3D Scene
description: Choose how the preview displays meshes and particles.
---

## Viewport shading

The toolbar shows **Viewport shading** beside the editing camera button.

| Mode | 3D scenes |
| --- | --- |
| **Rendered** (default) | Shows the scene's materials, lights, and shadows. |
| **Solid** | Shades meshes with their base colors and a light at the camera. Hides shadows and reflections. |
| **Wireframe** | Shows the edges of mesh triangles against the same background. |

The mode applies to the free editing camera. It also applies when the preview looks through the project camera, including an animated scene camera or a shared Camera+ camera.

In **Solid** and **Wireframe**, particles appear as small points so you can see their paths.

**Solid** and **Wireframe** change only the 3D scene passes. 2D layers, masks, effects, and compositing still run as they do in **Rendered**. Camera+ depth of field and motion blur do not run in these modes.

The editor remembers the mode on this device across projects. The mode affects only the preview. Exports, thumbnails, and saved project data always use the full scene materials.

# WebGPU 3D corridor

Standalone prototype for the Harvey/draw9 3D renderer. No game logic, no
Vaultfall, no draw9 game integration.

- GPU render target (`rgba8unorm`) + private depth (`depth24plus`)
- indexed corridor mesh: floor, ceiling, walls, doorway, recess, pillars, torches
- procedural stone texture
- up to four point lights with range/falloff, ambient, distance fog
- post pass with vignette and gamma
- WASD + mouse-drag camera
- resize-safe depth/projection
- device-lost and validation error reporting

Open `http://127.0.0.1:5083/webgpu/` after publishing the static site, or serve
`OnlineResume/wwwroot` directly while iterating.

## Routes

- `/webgpu/` — standalone renderer. Camera is driven by JS (WASD/mouse).
- `/webgpu-scene` — the same renderer, driven by DisVM. The Blazor host runs
  `/dis/scene/scenedrive.dis`, which opens `/dev/draw/new` and writes scene
  records to `/dev/draw/<id>/scene`. The host forwards them to
  `window.webgpuScene.setScene`; the page has no camera controls.

## Scene record format

Text lines, integer milli-units:

```
room 0
camera x y z yaw pitch
light x y z r g b intensity
```

`Draw9.NineP.Draw9Scene` parses them. `scenedrive.b` is compiled with the
infernode 64-bit Limbo toolchain and copied to
`wwwroot/dis/scene/scenedrive.dis`.

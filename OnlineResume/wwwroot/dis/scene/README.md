# scenedrive

`scenedrive.dis` is compiled from `OnlineResume.Client/Scene/scenedrive.b`
with the infernode 64-bit Limbo toolchain. It opens `/dev/draw/new`, reads
the geometry, then writes 120 scene records to `/dev/draw/<id>/scene`:
a camera yaw sweep, a torch intensity pulse, and a room 0/1 change.

This is the DisVM → 9P → WebGPU path: the browser page does not choose the
camera or light; the Limbo program does.

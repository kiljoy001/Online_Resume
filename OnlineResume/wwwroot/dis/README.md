# drawtest.dis provenance

`drawtest.dis` and `drawtest32.dis` are copied from
`disvm-sharp/DisVM.Tests/fixtures/draw/`. Both come from the same
`drawtest.b` Limbo source: the 64-bit build uses the 64-bit Limbo toolchain,
and `drawtest32.dis` is built with
`/home/scott/Repo/purgatorio/Linux/386/bin/limbo -I /home/scott/Repo/purgatorio/module drawtest32.b`. The applet allocates a 64x48 RGBA32
image, fills it red, draws a blue ellipse, and prints `hi` with the bundled
`ascii.6x10` Inferno font. `ascii.6x10.font` and `ascii.6x10` are copied from
`disvm-sharp/DisVM.Tests/fixtures/fonts/`.

Only the Draw surface is included; Tk is not shipped.

`seq.dis` (32-bit console demo) is copied from
`disvm-sharp/DisVM.Tests/fixtures/purgatorio32/seq.dis`.

`echo.dis` (32-bit console demo) is copied from
`disvm-sharp/DisVM.Tests/fixtures/purgatorio32/echo.dis`; it prints the
argument text through Sys->print.


`domcount32.dis` is copied from `disvm-sharp/DisVM.Tests/fixtures/ninep/`.
It loops on the DOM button event and writes the incremented count to the DOM
label through the same 9P tree.

`vault/vaultfall.dis` and `lib/vault/*.dis` are copied unchanged from
`dungeon_crawler/build/root/dis/` (64-bit Limbo, built by its Makefile).
The game's `data/*.tab` tables are copied to `wwwroot/data/vaultfall/`.
Vaultfall runs against the Draw9 9P device: `/dev/draw/new` for geometry,
`/dev/draw/<id>/data` for draw9 batches, `/dev/mouse` for input, and `/data`
for the tables.

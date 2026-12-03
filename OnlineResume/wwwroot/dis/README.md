# drawtest.dis provenance

`drawtest.dis` is copied from `disvm-sharp/DisVM.Tests/fixtures/draw/drawtest.dis`.
Its Limbo source is beside it as `drawtest.b`; the fixture is compiled with the
DisVM test toolchain from that source. The applet allocates a 64x48 RGBA32
image, fills it red, draws a blue ellipse, and prints `hi` with the bundled
`ascii.6x10` Inferno font. `ascii.6x10.font` and `ascii.6x10` are copied from
`disvm-sharp/DisVM.Tests/fixtures/fonts/`.

Only the Draw surface is included; Tk is not shipped.

`seq.dis` (32-bit console demo) is copied from
`disvm-sharp/DisVM.Tests/fixtures/purgatorio32/seq.dis`.

`echo.dis` (32-bit console demo) is copied from
`disvm-sharp/DisVM.Tests/fixtures/purgatorio32/echo.dis`; it prints the
argument text through Sys->print.

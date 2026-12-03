const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  accentText,
  chromaOf,
  contrastRatio,
  fgOn,
  markColor,
  relativeLuminance
} = require("../dist-tools/tools/wada-rules.js");
const manifest = require("../../OnlineResume/wwwroot/data/wada-themes.json");
const css = require("node:fs").readFileSync(
  require("node:path").join(__dirname, "..", "..", "OnlineResume", "wwwroot", "css", "wada-themes.css"),
  "utf8"
);

function theme(overrides = {}) {
  return {
    bg: "#ffffff",
    fg: "#111111",
    accent: "#005f73",
    accentFg: "#ffffff",
    tileFg: "#ffffff",
    tile: ["#005f73", "#0a9396", "#94d2bd"],
    patch: ["#005f73", "#0a9396"],
    ...overrides
  };
}

test("fg_on falls through to the theme foreground when tile-fg and accent-fg are light", () => {
  const wada330 = theme({
    bg: "#f7f8ec",
    fg: "#353713",
    accent: "#b2b73e",
    accentFg: "#ffffff",
    tileFg: "#ffffff"
  });

  const result = fgOn(wada330.bg, wada330);

  assert.equal(result, "#353713");
  assert.ok(contrastRatio(wada330.bg, result) >= 4.5);
});

test("accent_text uses fg_on when the accent is below 3.0 against the background", () => {
  const pale = theme({
    bg: "#f7f8ec",
    fg: "#353713",
    accent: "#f8ed43",
    accentFg: "#ffffff",
    tileFg: "#ffffff"
  });

  assert.ok(contrastRatio(pale.accent, pale.bg) < 3.0);
  assert.equal(accentText(pale.bg, pale), fgOn(pale.bg, pale));
  assert.equal(accentText(pale.bg, pale), "#353713");
});

test("mark_color falls back to fg when every patch is within 45 luminance of bg", () => {
  const flat = theme({
    bg: "#808080",
    fg: "#f5f0e8",
    accent: "#7f7f7f",
    accentFg: "#111314",
    tileFg: "#ffffff",
    patch: ["#7a7a7a", "#868686"],
    tile: ["#7a7a7a", "#868686"]
  });

  assert.equal(markColor(flat), flat.fg);
});

test("generated themes paint the page and expose theme borders", () => {
  assert.match(css, /html\[data-wada="122"\]\s*{[^}]*--bg:/s);
  assert.match(css, /html\[data-wada="122"\]\s*{[^}]*--text:/s);
  assert.match(css, /--window-border-active:/);
  assert.match(css, /--term-accent:/);
});

test("every generated theme stores the C algorithm's resolved text tokens", () => {
  assert.ok(manifest.themes.length > 200);

  for (const entry of manifest.themes) {
    const raw = {
      bg: entry.bg,
      fg: entry.fg,
      accent: entry.accent,
      accentFg: entry.accentFg,
      tileFg: entry.tileFg,
      tile: entry.tile,
      patch: entry.patch
    };
    const onAccent = fgOn(entry.accent, raw);
    const tile1 = entry.tile[1] ?? entry.tile[0];
    const onTile = fgOn(tile1, raw);

    assert.equal(entry.colors.onAccent, onAccent, `Wada ${entry.id} on-accent`);
    assert.equal(entry.colors.onTile, onTile, `Wada ${entry.id} on-tile`);
    assert.equal(entry.colors.selectionBg, entry.tile[0], `Wada ${entry.id} selection is tile-1`);
    assert.equal(entry.colors.selectionFg, entry.text.onTiles[0], `Wada ${entry.id} selection text`);
    assert.equal(
      entry.playgroundEligible,
      Math.max(...[...entry.tile, ...entry.patch, entry.accent].map(chromaOf)) >= 40,
      `Wada ${entry.id} playground eligibility`
    );
    assert.equal(entry.text.onAccent, onAccent, `Wada ${entry.id} text on-accent`);
    assert.equal(entry.text.onTile, onTile, `Wada ${entry.id} text on-tile`);
    assert.equal(entry.text.accentText, accentText(entry.bg, raw), `Wada ${entry.id} accent-text`);
    assert.equal(entry.text.mark, markColor(raw), `Wada ${entry.id} mark`);

    const accentContrast = contrastRatio(entry.accent, onAccent);
    if (accentContrast < 4.5) {
      const best = Math.max(
        ...[raw.tileFg, raw.accentFg, raw.fg, "#ffffff", "#111314"]
          .map((candidate) => contrastRatio(entry.accent, candidate))
      );
      assert.ok(
        Math.abs(accentContrast - best) < 1e-9,
        `Wada ${entry.id} on-accent is not the best available choice`
      );
    }

    assert.ok(relativeLuminance(entry.bg) >= 0 && relativeLuminance(entry.bg) <= 1);
  }
});

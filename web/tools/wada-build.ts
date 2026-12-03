import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  accentText,
  chromaOf,
  contrastRatio,
  fgOn,
  isDark,
  markColor,
  mixHex,
  normalize,
  relativeLuminance,
  resolveText,
  type ThemeColors
} from "./wada-rules.js";

interface Theme extends ThemeColors {
  id: string;
}

const source = readFileSync(join(process.cwd(), "..", "data", "wada.conf"), "utf8");
const themes: Theme[] = [];
let current: Partial<Theme> | null = null;

for (const line of source.split(/\r?\n/)) {
  const themeMatch = /^theme\s+"Wada\s+(\d+)"\s*$/.exec(line);
  if (themeMatch) {
    if (current?.id) themes.push(current as Theme);
    current = { id: themeMatch[1], tile: [], patch: [] };
    continue;
  }

  if (!current) continue;
  const field = /^(\S+)\s+(.+)$/.exec(line);
  if (!field) continue;
  const [, key, value] = field;
  const color = /^#?[0-9A-Fa-f]{6}$/.test(value) ? value : null;
  switch (key) {
    case "bg": current.bg = color ?? current.bg; break;
    case "fg": current.fg = color ?? current.fg; break;
    case "accent": current.accent = color ?? current.accent; break;
    case "accent-fg": current.accentFg = color ?? current.accentFg; break;
    case "tile": current.tile = value.split(/\s+/).filter((entry) => /^[0-9A-Fa-f]{6}$/.test(entry)); break;
    case "patch": current.patch = value.split(/\s+/).filter((entry) => /^[0-9A-Fa-f]{6}$/.test(entry)); break;
    case "tile-fg": current.tileFg = color ?? current.tileFg; break;
  }
}
if (current?.id) themes.push(current as Theme);

function terminalPalette(theme: Theme) {
  const bg = "#ffffff";
  const fg = "#111314";
  const accent = accentText(bg, theme);
  return {
    bg,
    fg,
    accent,
    onAccent: fgOn(accent, theme),
    border: "#111314",
    activeBorder: contrastRatio(theme.accent, bg) >= 3 ? normalize(theme.accent) : markColor(theme),
    titleBg: "#f2f2f2",
    titleFg: fg,
    muted: "#5f6468"
  };
}

function rioPalette(theme: Theme) {
  const bg = "#ffffff";
  const ink = "#111314";
  const tiles = [...theme.tile, ...theme.patch]
    .filter(Boolean)
    .sort((left, right) => relativeLuminance(left) - relativeLuminance(right));
  const lightest = tiles[tiles.length - 1] ?? theme.accent;
  const selectionColor = theme.tile[0] ?? theme.patch[0] ?? theme.accent;
  return {
    bg,
    ink,
    surface: "#ffffff",
    muted: "#5f6468",
    rule: "#c9c9c9",
    borderIdle: "#8a8a8a",
    borderActive: contrastRatio(theme.accent, bg) >= 3 ? normalize(theme.accent) : markColor(theme),
    selectionBg: normalize(selectionColor),
    selectionFg: fgOn(selectionColor, theme),
    accentSoft: mixHex(bg, theme.accent, 0.12),
    accentText: accentText(bg, theme),
    onAccentSoft: fgOn(mixHex(bg, theme.accent, 0.12), theme)
  };
}

const passing: Theme[] = [];
const skipped: string[] = [];
for (const theme of themes) {
  if (!theme.bg || !theme.fg || !theme.accent || !theme.accentFg || !theme.tileFg
    || theme.tile.length === 0 || theme.patch.length === 0) {
    skipped.push(theme.id);
    continue;
  }
  passing.push(theme);
}

const lines: string[] = [
  "/* Generated from data/wada.conf by web/tools/wada-build.ts. Do not edit. */",
  ""
];

for (const theme of passing) {
  const bg = normalize(theme.bg);
  const fg = normalize(theme.fg);
  const accent = normalize(theme.accent);
  const accentFg = normalize(theme.accentFg);
  const text = resolveText(theme);
  const term = terminalPalette(theme);
  const rio = rioPalette(theme);
  lines.push(`html[data-wada="${theme.id}"] {`);
  lines.push(`  --w-bg: ${bg};`);
  lines.push(`  --w-fg: ${fg};`);
  lines.push(`  --w-accent: ${accent};`);
  lines.push(`  --w-accent-fg: ${accentFg};`);
  theme.tile.forEach((color, index) => lines.push(`  --w-tile-${index + 1}: ${normalize(color)};`));
  theme.patch.forEach((color, index) => lines.push(`  --w-patch-${index + 1}: ${normalize(color)};`));
  lines.push(`  --w-tile-fg: ${normalize(theme.tileFg)};`);
  lines.push(`  --w-on-accent: ${text.onAccent};`);
  lines.push(`  --w-on-tile: ${text.onTile};`);
  lines.push(`  --bg: ${bg};`);
  lines.push(`  --text: ${text.onBg};`);
  lines.push(`  --on-bg: ${text.onBg};`);
  lines.push(`  --surface: ${mixHex(theme.bg, text.onBg, isDark(theme.bg) ? 0.10 : 0.04)};`);
  lines.push(`  --muted: ${mixHex(theme.bg, text.onBg, 0.55)};`);
  lines.push(`  --rule: ${mixHex(theme.bg, text.onBg, 0.20)};`);
  lines.push(`  --selection-bg: ${rio.selectionBg};`);
  lines.push(`  --selection-fg: ${rio.selectionFg};`);
  lines.push(`  --window-border-active: ${rio.borderActive};`);
  lines.push(`  --accent: ${accent};`);
  lines.push(`  --accent-soft: ${mixHex(theme.bg, theme.accent, 0.18)};`);
  lines.push(`  --accent-text: ${text.accentText};`);
  lines.push(`  --on-accent: ${text.onAccent};`);
  lines.push(`  --on-accent-soft: ${text.onAccentSoft};`);
  lines.push(`  --on-tile: ${text.onTile};`);
  text.onTiles.forEach((value, index) => lines.push(`  --on-tile-${index + 1}: ${value};`));
  text.onPatches.forEach((value, index) => lines.push(`  --on-patch-${index + 1}: ${value};`));
  lines.push(`  --mark: ${text.mark};`);
  lines.push(`  --term-accent: ${term.accent};`);
  lines.push(`  --term-active-border: ${term.activeBorder};`);
  lines.push(`  --term-on-accent: ${term.onAccent};`);
  lines.push("}");
  lines.push("");
}

const cssPath = join(process.cwd(), "..", "OnlineResume", "wwwroot", "css", "wada-themes.css");
mkdirSync(dirname(cssPath), { recursive: true });
writeFileSync(cssPath, lines.join("\n"));

const defaultId = passing.some((theme) => theme.id === "122")
  ? "122"
  : passing[0]?.id;

if (!defaultId) {
  throw new Error("No Wada theme was parsed");
}

const manifest = {
  defaultId,
  skipped: skipped.length,
  themes: passing.map((theme) => {
    const text = resolveText(theme);
    const tile1 = normalize(theme.tile[1] ?? theme.tile[0] ?? theme.bg);
    const chroma = Math.max(...[...theme.tile, ...theme.patch, theme.accent].map(chromaOf));
    return {
      id: theme.id,
      name: `Wada ${theme.id}`,
      dark: isDark(theme.bg),
      bg: normalize(theme.bg),
      fg: normalize(theme.fg),
      accent: normalize(theme.accent),
      accentFg: normalize(theme.accentFg),
      tileFg: normalize(theme.tileFg),
      tile: theme.tile.map(normalize),
      patch: theme.patch.map(normalize),
      colors: {
        bg: normalize(theme.bg),
        fg: normalize(theme.fg),
        accent: normalize(theme.accent),
        tile1,
        onAccent: fgOn(theme.accent, theme),
        onTile: fgOn(tile1, theme),
        selectionBg: normalize(theme.tile[0] ?? theme.patch[0] ?? theme.accent),
        selectionFg: fgOn(theme.tile[0] ?? theme.patch[0] ?? theme.accent, theme),
        rail: normalize(theme.patch[0] ?? tile1)
      },
      chroma,
      playgroundEligible: chroma >= 40,
      text: {
        onBg: text.onBg,
        onAccent: text.onAccent,
        onTile: text.onTile,
        onTiles: text.onTiles,
        onPatches: text.onPatches,
        accentText: text.accentText,
        mark: text.mark,
        onAccentSoft: text.onAccentSoft
      },
      terminal: terminalPalette(theme),
      rio: rioPalette(theme)
    };
  })
};

const manifestPath = join(process.cwd(), "..", "OnlineResume", "wwwroot", "data", "wada-themes.json");
mkdirSync(dirname(manifestPath), { recursive: true });
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

const darkest = Math.min(...passing.map((theme) => relativeLuminance(theme.bg)));
const lightest = Math.max(...passing.map((theme) => relativeLuminance(theme.bg)));
console.log(`wada: ${passing.length} parsed, ${skipped.length} skipped`);
console.log(`wada: default ${defaultId}; bg luminance ${darkest.toFixed(3)}..${lightest.toFixed(3)}`);

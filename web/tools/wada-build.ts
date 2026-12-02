import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

interface Theme {
  id: string;
  bg: string;
  fg: string;
  accent: string;
  accentFg: string;
  tile: string[];
  patch: string[];
  tileFg: string;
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

function channel(hex: string): number[] {
  const value = hex.replace(/^#/, "");
  return [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16) / 255);
}

function luminance(hex: string): number {
  const [r, g, b] = channel(hex).map((value) =>
    value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4)
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const left = luminance(a);
  const right = luminance(b);
  return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
}

function mix(a: string, b: string, amount: number): string {
  const left = channel(a);
  const right = channel(b);
  const values = left.map((value, index) => Math.round((value * (1 - amount) + right[index] * amount) * 255));
  return "#" + values.map((value) => value.toString(16).padStart(2, "0")).join("");
}

function terminalPalette(theme: Theme) {
  const bg = mix(theme.bg, "000000", 0.72);
  const fgCandidate = "#" + theme.fg.toLowerCase();
  const fg = contrast(fgCandidate, bg) >= 4.5
    ? fgCandidate
    : contrast("#ffffff", bg) >= 4.5
      ? "#ffffff"
      : mix(theme.bg, theme.fg, 0.92);
  const accentCandidate = "#" + theme.accent.toLowerCase();
  return {
    bg,
    fg,
    accent: contrast(accentCandidate, bg) >= 4.5 ? accentCandidate : fg,
    border: mix(bg, theme.accent, 0.45),
    titleBg: accentCandidate,
    titleFg: "#" + theme.accentFg.toLowerCase(),
    muted: mix(bg, fg, 0.55)
  };
}

const passing: Theme[] = [];
const skipped: string[] = [];
for (const theme of themes) {
  if (!theme.bg || !theme.fg || !theme.accent || !theme.accentFg) {
    skipped.push(theme.id);
    continue;
  }
  if (contrast(theme.fg, theme.bg) < 4.5 || contrast(theme.accentFg, theme.accent) < 4.5) {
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
  const bg = "#" + theme.bg.toLowerCase();
  const fg = "#" + theme.fg.toLowerCase();
  const accent = "#" + theme.accent.toLowerCase();
  const accentFg = "#" + theme.accentFg.toLowerCase();
  const dark = luminance(theme.bg) < 0.35;
  const term = terminalPalette(theme);
  lines.push(`html[data-wada="${theme.id}"] {`);
  lines.push(`  color-scheme: ${dark ? "dark" : "light"};`);
  lines.push(`  --w-bg: ${bg};`);
  lines.push(`  --w-fg: ${fg};`);
  lines.push(`  --w-accent: ${accent};`);
  lines.push(`  --w-accent-fg: ${accentFg};`);
  theme.tile.forEach((color, index) => lines.push(`  --w-tile-${index + 1}: #${color.toLowerCase()};`));
  theme.patch.forEach((color, index) => lines.push(`  --w-patch-${index + 1}: #${color.toLowerCase()};`));
  lines.push(`  --w-tile-fg: #${theme.tileFg.toLowerCase()};`);
  lines.push(`  --bg: ${bg};`);
  lines.push(`  --text: ${fg};`);
  lines.push(`  --surface: ${mix(theme.bg, theme.fg, dark ? 0.10 : 0.04)};`);
  lines.push(`  --muted: ${mix(theme.bg, theme.fg, 0.55)};`);
  lines.push(`  --rule: ${mix(theme.bg, theme.fg, 0.20)};`);
  lines.push(`  --accent: ${accent};`);
  lines.push(`  --accent-soft: ${mix(theme.bg, theme.accent, 0.18)};`);
  lines.push(`  --term-bg: ${term.bg};`);
  lines.push(`  --term-fg: ${term.fg};`);
  lines.push(`  --term-accent: ${term.accent};`);
  lines.push(`  --term-border: ${term.border};`);
  lines.push(`  --term-title-bg: ${term.titleBg};`);
  lines.push(`  --term-title-fg: ${term.titleFg};`);
  lines.push(`  --term-muted: ${term.muted};`);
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
  throw new Error("No Wada theme passed contrast");
}

const manifest = {
  defaultId,
  skipped: skipped.length,
  themes: passing.map((theme) => ({
    id: theme.id,
    name: `Wada ${theme.id}`,
    dark: luminance(theme.bg) < 0.35,
    bg: "#" + theme.bg.toLowerCase(),
    fg: "#" + theme.fg.toLowerCase(),
    accent: "#" + theme.accent.toLowerCase(),
    accentFg: "#" + theme.accentFg.toLowerCase(),
    terminal: terminalPalette(theme)
  }))
};

const manifestPath = join(process.cwd(), "..", "OnlineResume", "wwwroot", "data", "wada-themes.json");
mkdirSync(dirname(manifestPath), { recursive: true });
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

console.log(`wada: ${passing.length} passing, ${skipped.length} skipped`);
console.log(`wada: default ${defaultId}`);

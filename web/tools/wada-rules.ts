export interface ThemeColors {
  bg: string;
  fg: string;
  accent: string;
  accentFg: string;
  tileFg: string;
  tile: string[];
  patch: string[];
}

function rgb(hex: string): [number, number, number] {
  const value = hex.replace(/^#/, "");
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16)
  ];
}

function srgbLin(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = rgb(hex);
  return 0.2126 * srgbLin(r) + 0.7152 * srgbLin(g) + 0.0722 * srgbLin(b);
}

export function contrastRatio(a: string, b: string): number {
  let la = relativeLuminance(a);
  let lb = relativeLuminance(b);
  if (la < lb) {
    const swap = la;
    la = lb;
    lb = swap;
  }
  return (la + 0.05) / (lb + 0.05);
}

// Port of hellatablet theme.c fg_on(): first theme candidate at 4.5 wins,
// otherwise keep the best candidate and compare plain white/near-black.
export function fgOn(bg: string, theme: ThemeColors): string {
  const candidates = [theme.tileFg, theme.accentFg, theme.fg].filter(Boolean);
  let bestc = -1;
  let best = "#ffffff";

  for (const candidate of candidates) {
    const score = contrastRatio(bg, candidate);
    if (score >= 4.5) {
      return normalize(candidate);
    }
    if (score > bestc) {
      bestc = score;
      best = candidate;
    }
  }

  for (const plain of ["#ffffff", "#111314"]) {
    const score = contrastRatio(bg, plain);
    if (score > bestc) {
      bestc = score;
      best = plain;
    }
  }

  return normalize(best);
}

export function accentText(bg: string, theme: ThemeColors): string {
  return contrastRatio(theme.accent, bg) >= 3.0
    ? normalize(theme.accent)
    : fgOn(bg, theme);
}

function lumv(hex: string): number {
  const [r, g, b] = rgb(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

// Port of hellatablet theme.c mark_color(): score patch colours by luminance
// distance and chroma, prefer the accent, penalise near-background colours,
// then fall back to fg when even the winner is within 45 luminance of bg.
export function markColor(theme: ThemeColors): string {
  let best = theme.accent || theme.fg;
  let bestScore = -1e9;
  const bgLum = lumv(theme.bg);

  for (const patch of theme.patch) {
    const l = lumv(patch);
    const dl = Math.abs(l - bgLum);
    const [r, g, b] = rgb(patch);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let score = dl * 2 + (max - min) * 0.8;
    if (normalize(patch) === normalize(theme.accent)) {
      score += 60;
    }
    if (dl < 55) {
      score -= 500;
    }
    if (score > bestScore) {
      bestScore = score;
      best = patch;
    }
  }

  if (Math.abs(lumv(best) - bgLum) < 45) {
    return normalize(theme.fg);
  }
  return normalize(best);
}

export function mixHex(a: string, b: string, amount: number): string {
  const left = rgb(a);
  const right = rgb(b);
  const values = left.map((value, index) =>
    Math.round(value * (1 - amount) + right[index] * amount)
  );
  return normalize(values.map((value) => value.toString(16).padStart(2, "0")).join(""));
}

export function normalize(hex: string): string {
  return "#" + hex.replace(/^#/, "").slice(0, 6).toLowerCase();
}

export function isDark(hex: string): boolean {
  return relativeLuminance(hex) < 0.35;
}

export function chromaOf(hex: string): number {
  const [r, g, b] = rgb(hex);
  return Math.max(r, g, b) - Math.min(r, g, b);
}

export interface ResolvedText {
  onBg: string;
  onAccent: string;
  onTile: string;
  onTiles: string[];
  onPatches: string[];
  accentText: string;
  mark: string;
  onAccentSoft: string;
}

export function resolveText(theme: ThemeColors): ResolvedText {
  const tile1 = theme.tile[1] ?? theme.tile[0] ?? theme.bg;
  const accentSoft = mixHex(theme.bg, theme.accent, 0.18);
  return {
    onBg: fgOn(theme.bg, theme),
    onAccent: fgOn(theme.accent, theme),
    onTile: fgOn(tile1, theme),
    onTiles: theme.tile.map((tile) => fgOn(tile, theme)),
    onPatches: theme.patch.map((patch) => fgOn(patch, theme)),
    accentText: accentText(theme.bg, theme),
    mark: markColor(theme),
    onAccentSoft: fgOn(accentSoft, theme)
  };
}

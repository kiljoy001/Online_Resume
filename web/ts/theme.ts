interface ThemeColors {
  bg: string;
  fg: string;
  accent: string;
  tile1: string;
  onAccent: string;
  onTile: string;
  rail: string;
}

interface ThemeEntry {
  id: string;
  name: string;
  dark: boolean;
  bg: string;
  colors: ThemeColors;
  playgroundEligible?: boolean;
}

interface ThemeManifest {
  defaultId: string;
  skipped: number;
  themes: ThemeEntry[];
}

const COOKIE_NAME = "wada_theme";
// One year: a locked theme should survive between visits.
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

const root = document.documentElement;
const playground = location.pathname.replace(/\/+$/, "") === "/9p";
const nameElement = document.querySelector<HTMLElement>("[data-wada-name]");
const rerollButton = document.querySelector<HTMLButtonElement>("[data-wada-reroll]");
const lockButton = document.querySelector<HTMLButtonElement>("[data-wada-lock]");
let manifest: ThemeManifest | null = null;

function readLockedTheme(): string | null {
  const match = (document.cookie ?? "").match(/(?:^|;\s*)wada_theme=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function writeLockedTheme(id: string | null): void {
  // App.razor reads this cookie for first paint, so a locked theme is
  // rendered before this script runs.
  document.cookie = id === null
    ? `${COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`
    : `${COOKIE_NAME}=${encodeURIComponent(id)}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax`;
}

function showLocked(locked: boolean): void {
  lockButton?.setAttribute("aria-pressed", locked ? "true" : "false");
  lockButton?.setAttribute("title", locked ? "unlock" : "lock");
  lockButton?.setAttribute("aria-label", locked ? "unlock" : "lock");
}

function isLocked(): boolean {
  return lockButton?.getAttribute("aria-pressed") === "true";
}

function filterThemes(themes: ThemeEntry[]): ThemeEntry[] {
  const eligible = playground ? themes.filter((theme) => theme.playgroundEligible !== false) : themes;
  const usable = eligible.filter((theme) => theme.colors?.onAccent && theme.colors?.onTile);
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const filtered = usable.filter((theme) => theme.dark === prefersDark);
  return filtered.length > 0 ? filtered : usable;
}

function applyTheme(theme: ThemeEntry): void {
  root.dataset.wada = theme.id;
  if (nameElement) {
    nameElement.textContent = theme.name;
  }
}

function randomTheme(except?: string): ThemeEntry | null {
  if (!manifest || manifest.themes.length === 0) {
    return null;
  }

  const pool = filterThemes(manifest.themes).filter((theme) => theme.id !== except);
  const choices = pool.length > 0 ? pool : filterThemes(manifest.themes);
  return choices[Math.floor(Math.random() * choices.length)] ?? null;
}

async function start(): Promise<void> {
  try {
    const response = await fetch("/data/wada-themes.json", { cache: "no-store" });
    manifest = (await response.json()) as ThemeManifest;
    // A locked theme (the wada_theme cookie) wins; otherwise the prerendered
    // Wada 122 is only for first paint/no-JS and every load is randomised.
    const lockedId = readLockedTheme();
    const locked = lockedId === null ? undefined : manifest.themes.find((theme) => theme.id === lockedId);
    if (locked) {
      applyTheme(locked);
      showLocked(true);
      return;
    }

    if (lockedId !== null) {
      // The cookie names a theme that no longer exists; forget it.
      writeLockedTheme(null);
    }

    const theme = randomTheme();
    if (theme) {
      applyTheme(theme);
    }
  } catch {
    // The prerendered Wada 122 remains the fallback.
  }
}

rerollButton?.addEventListener("click", () => {
  const current = root.dataset.wada;
  const theme = randomTheme(current);
  if (theme) {
    applyTheme(theme);
    if (isLocked()) {
      // Rerolling while locked keeps the lock on the new theme.
      writeLockedTheme(theme.id);
    }
  }
});

lockButton?.addEventListener("click", () => {
  const locked = !isLocked();
  writeLockedTheme(locked ? root.dataset.wada ?? null : null);
  showLocked(locked);
});

void start();

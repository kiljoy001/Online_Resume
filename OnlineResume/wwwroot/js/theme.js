"use strict";
const root = document.documentElement;
const playground = location.pathname.replace(/\/+$/, "") === "/9p";
const nameElement = document.querySelector("[data-wada-name]");
const rerollButton = document.querySelector("[data-wada-reroll]");
let manifest = null;
function filterThemes(themes) {
    const eligible = playground ? themes.filter((theme) => theme.playgroundEligible !== false) : themes;
    const usable = eligible.filter((theme) => theme.colors?.onAccent && theme.colors?.onTile);
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const filtered = usable.filter((theme) => theme.dark === prefersDark);
    return filtered.length > 0 ? filtered : usable;
}
function applyTheme(theme) {
    root.dataset.wada = theme.id;
    if (nameElement) {
        nameElement.textContent = theme.name;
    }
}
function randomTheme(except) {
    if (!manifest || manifest.themes.length === 0) {
        return null;
    }
    const pool = filterThemes(manifest.themes).filter((theme) => theme.id !== except);
    const choices = pool.length > 0 ? pool : filterThemes(manifest.themes);
    return choices[Math.floor(Math.random() * choices.length)] ?? null;
}
async function start() {
    try {
        const response = await fetch("/data/wada-themes.json", { cache: "no-store" });
        manifest = (await response.json());
        // The prerender ships Wada 122 for first paint/no-JS; randomise on every load.
        const theme = randomTheme();
        if (theme) {
            applyTheme(theme);
        }
    }
    catch {
        // The prerendered Wada 122 remains the fallback.
    }
}
rerollButton?.addEventListener("click", () => {
    const current = root.dataset.wada;
    const theme = randomTheme(current);
    if (theme) {
        applyTheme(theme);
    }
});
void start();

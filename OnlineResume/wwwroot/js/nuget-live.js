"use strict";
const NUGET_API = "https://azuresearch-usnc.nuget.org/query?q=owner:kiljoy001&prerelease=true&take=100";
const NUGET_CACHE_KEY = "nuget-live-v1";
const NUGET_CACHE_MS = 24 * 60 * 60 * 1000;
function readNuGetCache() {
    try {
        const cached = JSON.parse(localStorage.getItem(NUGET_CACHE_KEY) || "null");
        if (cached && typeof cached.at === "number" && Date.now() - cached.at < NUGET_CACHE_MS) {
            return cached;
        }
    }
    catch {
        // Private mode or a corrupt cache: fall through to the API.
    }
    return null;
}
async function fetchNuGetLive() {
    let skip = 0;
    let total = 0;
    const packages = [];
    for (;;) {
        const response = await fetch(`${NUGET_API}&skip=${skip}`, {
            headers: { Accept: "application/json" }
        });
        if (!response.ok) {
            throw new Error(`NuGet search returned ${response.status}`);
        }
        const body = await response.json();
        total = body.totalHits ?? 0;
        const page = body.data ?? [];
        packages.push(...page);
        skip += page.length;
        if (page.length === 0 || packages.length >= total) {
            break;
        }
    }
    return {
        at: Date.now(),
        packages: total,
        downloads: packages.reduce((sum, item) => sum + (item.totalDownloads ?? 0), 0)
    };
}
async function updateNuGetLive() {
    const packages = document.querySelector("[data-nuget-packages]");
    const downloads = document.querySelector("[data-nuget-downloads]");
    const asof = document.querySelector("[data-nuget-asof]");
    if (!packages || !downloads) {
        return;
    }
    let live = readNuGetCache();
    if (!live) {
        try {
            live = await fetchNuGetLive();
            localStorage.setItem(NUGET_CACHE_KEY, JSON.stringify(live));
        }
        catch {
            return;
        }
    }
    packages.textContent = String(live.packages);
    downloads.textContent = live.downloads.toLocaleString("en-US");
    if (asof) {
        asof.textContent = new Date(live.at).toISOString().slice(0, 10);
    }
}
void updateNuGetLive();

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

const source = readFileSync(join(__dirname, "..", "..", "OnlineResume", "wwwroot", "js", "theme.js"), "utf8");

function colors(bg) {
  return { bg, fg: "#ffffff", accent: "#fdbf68", tile1: "#cc1236", onAccent: "#111314", onTile: "#ffffff", rail: "#cc1236" };
}

const manifest = {
  defaultId: "122",
  skipped: 68,
  themes: [
    { id: "122", name: "Wada 122", dark: true, bg: "#5c0818", colors: colors("#5c0818") },
    { id: "133", name: "Wada 133", dark: true, bg: "#3a100e", colors: colors("#3a100e") },
    { id: "153", name: "Wada 153", dark: false, bg: "#f8ecf1", colors: colors("#f8ecf1") }
  ]
};

function runTheme({ prefersDark, fails = false, pathname = "/", randomValue }) {
  const root = { dataset: { wada: "122" } };
  const name = { textContent: "Wada 122" };
  let clickHandler = null;
  const button = { addEventListener: (type, handler) => { if (type === "click") clickHandler = handler; } };

  const context = {
    console,
    Math: { random: () => randomValue ?? Math.random(), floor: Math.floor },
    fetch: async () => {
      if (fails) throw new Error("offline");
      return { json: async () => manifest };
    },
    window: { matchMedia: () => ({ matches: prefersDark }) },
    location: { pathname },
    document: {
      documentElement: root,
      querySelector: (selector) => selector === "[data-wada-name]" ? name : button
    }
  };

  vm.runInNewContext(source, context, { filename: "theme.js" });
  return { root, name, click: () => clickHandler?.() };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("applies a dark theme when the system prefers dark", async () => {
  const page = runTheme({ prefersDark: true });
  await settle();
  assert.ok(["122", "133"].includes(page.root.dataset.wada));
  assert.match(page.name.textContent, /^Wada (122|133)$/);
});

test("applies a light theme when the system prefers light", async () => {
  const page = runTheme({ prefersDark: false });
  await settle();
  assert.equal(page.root.dataset.wada, "153");
  assert.equal(page.name.textContent, "Wada 153");
});

test("reroll chooses a different passing theme", async () => {
  const page = runTheme({ prefersDark: true });
  await settle();
  const first = page.root.dataset.wada;
  page.click();
  assert.notEqual(page.root.dataset.wada, first);
});

test("randomises on load on the 9P playground too", async () => {
  const page = runTheme({ prefersDark: true, pathname: "/9p/", randomValue: 0.99 });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.notEqual(page.root.dataset.wada, "122");
  assert.equal(page.name.textContent, "Wada 133");
});

test("keeps the prerendered Wada 122 when the manifest cannot load", async () => {
  const page = runTheme({ prefersDark: true, fails: true });
  await settle();
  assert.equal(page.root.dataset.wada, "122");
  assert.equal(page.name.textContent, "Wada 122");
});

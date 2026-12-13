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

function fakeButton() {
  const handlers = {};
  const attributes = { "aria-pressed": "false" };
  return {
    attributes,
    addEventListener: (type, handler) => { handlers[type] = handler; },
    setAttribute: (key, value) => { attributes[key] = String(value); },
    getAttribute: (key) => attributes[key] ?? null,
    click: () => handlers.click?.()
  };
}

function fakeDocument(root, name, reroll, lock, cookie) {
  const jar = { value: cookie };
  const document = {
    documentElement: root,
    querySelector: (selector) => {
      if (selector === "[data-wada-name]") return name;
      if (selector === "[data-wada-reroll]") return reroll;
      if (selector === "[data-wada-lock]") return lock;
      return null;
    }
  };
  // Like a browser: reading gives name=value pairs, writing sets one cookie.
  Object.defineProperty(document, "cookie", {
    get: () => jar.value,
    set: (text) => {
      jar.last = text;
      const [pair, ...attrs] = text.split(";").map((part) => part.trim());
      const expired = attrs.some((attr) => attr === "Max-Age=0");
      jar.value = expired ? "" : pair;
    }
  });
  return { document, jar };
}

function runTheme({ prefersDark, fails = false, pathname = "/", randomValue, cookie = "" }) {
  const root = { dataset: { wada: "122" } };
  const name = { textContent: "Wada 122" };
  const reroll = fakeButton();
  const lock = fakeButton();
  const { document, jar } = fakeDocument(root, name, reroll, lock, cookie);

  const context = {
    console,
    Math: { random: () => randomValue ?? Math.random(), floor: Math.floor },
    fetch: async () => {
      if (fails) throw new Error("offline");
      return { json: async () => manifest };
    },
    window: { matchMedia: () => ({ matches: prefersDark }) },
    location: { pathname },
    document
  };

  vm.runInNewContext(source, context, { filename: "theme.js" });
  return { root, name, lock, jar, click: () => reroll.click(), toggleLock: () => lock.click() };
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

test("lock saves the current theme in the wada_theme cookie", async () => {
  const page = runTheme({ prefersDark: true });
  await settle();
  const current = page.root.dataset.wada;
  page.toggleLock();
  assert.equal(page.lock.getAttribute("aria-pressed"), "true");
  assert.equal(page.jar.value, `wada_theme=${current}`);
  assert.match(page.jar.last, /Max-Age=31536000/);
});

test("a locked theme is kept on load instead of a random one", async () => {
  const page = runTheme({ prefersDark: false, cookie: "wada_theme=133" });
  await settle();
  assert.equal(page.root.dataset.wada, "133");
  assert.equal(page.name.textContent, "Wada 133");
  assert.equal(page.lock.getAttribute("aria-pressed"), "true");
});

test("unlocking clears the cookie", async () => {
  const page = runTheme({ prefersDark: true, cookie: "wada_theme=133" });
  await settle();
  page.toggleLock();
  assert.equal(page.lock.getAttribute("aria-pressed"), "false");
  assert.equal(page.jar.value, "");
});

test("reroll while locked moves the lock to the new theme", async () => {
  const page = runTheme({ prefersDark: true, cookie: "wada_theme=133" });
  await settle();
  page.click();
  assert.equal(page.root.dataset.wada, "122");
  assert.equal(page.jar.value, "wada_theme=122");
  assert.equal(page.lock.getAttribute("aria-pressed"), "true");
});

test("a cookie naming an unknown theme is cleared and a random theme is used", async () => {
  const page = runTheme({ prefersDark: false, cookie: "wada_theme=999" });
  await settle();
  assert.equal(page.root.dataset.wada, "153");
  assert.equal(page.jar.value, "");
  assert.equal(page.lock.getAttribute("aria-pressed"), "false");
});

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { directionFor, fallbackMessage, isFresh, mergeRepositories } = require("../dist-tests/github-logic.js");

test("cache is fresh only inside the one-hour TTL", () => {
  const now = 10_000_000;
  assert.equal(isFresh(now - 3_599_999, now), true);
  assert.equal(isFresh(now - 3_600_000, now), false);
  assert.equal(isFresh(0, now), false);
});

test("merge keeps public non-forks and attaches push-event commits", () => {
  const merged = mergeRepositories(
    [
      { full_name: "kiljoy001/Fog", name: "Fog", html_url: "u", stargazers_count: 1, pushed_at: "2026-12-01", private: false, fork: false },
      { full_name: "kiljoy001/fork", name: "fork", html_url: "f", stargazers_count: 0, pushed_at: "2026-12-02", private: false, fork: true },
      { full_name: "kiljoy001/private", name: "private", html_url: "p", stargazers_count: 0, pushed_at: "2026-12-03", private: true }
    ],
    [{ type: "PushEvent", repo: { name: "kiljoy001/Fog" }, payload: { commits: [{ message: "direction\nbody", sha: "abc" }] } }]
  );
  assert.deepEqual(merged.map((repo) => repo.name), ["Fog"]);
  assert.deepEqual(merged[0].commits, ["direction"]);
});

test("direction lookup is by repository", () => {
  const file = { projects: [{ repo: "kiljoy001/Fog", summary: "Direction", latest_commit: { sha: "a", direction: "Latest" } }] };
  assert.equal(directionFor(file, "kiljoy001/Fog")?.summary, "Direction");
  assert.equal(directionFor(file, "kiljoy001/NinePSharp"), null);
});

test("fallback names the snapshot date", () => {
  assert.equal(fallbackMessage("2026-12-01"), "live data unavailable — showing snapshot of 2026-12-01");
});

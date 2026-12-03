import {
  directionFor,
  fallbackMessage,
  formatDate,
  isFresh,
  mergeRepositories,
  type CachedLive,
  type DirectionFile,
  type LiveEvent,
  type LiveRepo,
  type MergedRepo
} from "./github-logic.js";

const cacheKey = "resume.github.live.v1";

export async function initGitHubLive(root: HTMLElement): Promise<void> {
  const user = root.dataset.githubUser ?? "kiljoy001";
  const asOf = root.dataset.githubAsOf ?? "";
  const status = document.querySelector<HTMLElement>("[data-github-live-status]");
  const cache = readCache();

  if (cache && isFresh(cache.fetchedAt, Date.now())) {
    render(root, mergeRepositories(cache.repos, cache.events), cache.direction, asOf);
    setStatus(status, `live data cached · updated ${new Date(cache.fetchedAt).toLocaleTimeString()}`);
    return;
  }

  if (cache) {
    render(root, mergeRepositories(cache.repos, cache.events), cache.direction, asOf);
  }

  try {
    const [repos, events, direction] = await Promise.all([
      fetchJson<LiveRepo[]>(`https://api.github.com/users/${encodeURIComponent(user)}/repos?type=public&per_page=100&sort=pushed`),
      fetchJson<LiveEvent[]>(`https://api.github.com/users/${encodeURIComponent(user)}/events/public?per_page=100`),
      fetchJson<DirectionFile>("/data/github-summary.json").catch(() => null)
    ]);

    const payload: CachedLive & { direction: DirectionFile | null } = {
      fetchedAt: Date.now(),
      repos: repos.filter((repo) => !repo.private && !repo.fork),
      events,
      direction
    };
    writeCache(payload);
    render(root, mergeRepositories(payload.repos, payload.events), direction, asOf);
    setStatus(status, `live data updated ${new Date(payload.fetchedAt).toLocaleTimeString()}`);
  } catch {
    setStatus(status, fallbackMessage(asOf));
  }
}

function readCache(): (CachedLive & { direction: DirectionFile | null }) | null {
  try {
    const raw = localStorage.getItem(cacheKey);
    if (!raw) return null;
    const value = JSON.parse(raw) as CachedLive & { direction: DirectionFile | null };
    return typeof value.fetchedAt === "number" && Array.isArray(value.repos) && Array.isArray(value.events)
      ? value
      : null;
  } catch {
    return null;
  }
}

function writeCache(value: CachedLive & { direction: DirectionFile | null }): void {
  try {
    localStorage.setItem(cacheKey, JSON.stringify(value));
  } catch {
    // Private mode or quota; live data still renders for this view.
  }
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: "application/vnd.github+json" },
    cache: "no-store"
  });
  if (!response.ok) {
    throw new Error(`${url}: ${response.status}`);
  }
  return (await response.json()) as T;
}

function setStatus(element: HTMLElement | null, text: string): void {
  if (element) {
    element.textContent = text;
  }
}

function render(
  root: HTMLElement,
  repositories: MergedRepo[],
  direction: DirectionFile | null,
  asOf: string
): void {
  root.replaceChildren();
  for (const repository of repositories) {
    const project = directionFor(direction, repository.repo);
    const article = document.createElement("article");
    article.className = "github-card";
    article.id = "repo-" + repository.repo.replaceAll("/", "-").replaceAll(".", "-");

    const header = document.createElement("header");
    const heading = document.createElement("h3");
    const link = document.createElement("a");
    link.href = repository.url;
    link.textContent = repository.name;
    heading.append(link);
    const full = document.createElement("p");
    full.className = "repo-full";
    full.textContent = repository.repo;
    header.append(heading, full);

    const description = document.createElement("p");
    description.textContent = repository.description;

    const meta = document.createElement("p");
    meta.className = "meta";
    meta.textContent = [repository.language, `${repository.stars} stars`, repository.pushedAt ? `last push ${formatDate(repository.pushedAt)}` : ""]
      .filter(Boolean)
      .join(" · ");

    article.append(header, description, meta);

    if (project) {
      const summary = document.createElement("div");
      summary.className = "generated-summary";
      const paragraph = document.createElement("p");
      paragraph.textContent = project.summary;
      const marker = document.createElement("p");
      marker.className = "generated-marker";
      marker.textContent = `direction summary generated ${formatDate(direction?.generated_at ?? "")}${direction?.model ? ` · model: ${direction.model}` : ""}`;
      summary.append(paragraph);
      if (project.latest_commit?.direction) {
        const latest = document.createElement("p");
        latest.className = "latest-commit-direction";
        latest.textContent = `Latest commit: ${project.latest_commit.direction}`;
        summary.append(latest);
      }
      summary.append(marker);
      article.append(summary);
    }

    if (repository.commits.length > 0) {
      const commits = document.createElement("h4");
      commits.textContent = "Recent commits";
      const list = document.createElement("ul");
      for (const message of repository.commits) {
        const item = document.createElement("li");
        item.textContent = message;
        list.append(item);
      }
      article.append(commits, list);
    }

    root.append(article);
  }

  if (repositories.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = fallbackMessage(asOf);
    root.append(empty);
  }
}

const root = document.querySelector<HTMLElement>("#github-live");
if (root) {
  void initGitHubLive(root);
}

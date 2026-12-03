export interface LiveRepo {
  full_name: string;
  name: string;
  html_url: string;
  description?: string | null;
  language?: string | null;
  stargazers_count: number;
  pushed_at?: string | null;
  private?: boolean;
  fork?: boolean;
}

export interface LiveCommit {
  message: string;
  sha: string;
}

export interface LiveEvent {
  type: string;
  created_at?: string;
  repo?: { name?: string };
  payload?: { commits?: LiveCommit[] };
}

export interface CachedLive {
  fetchedAt: number;
  repos: LiveRepo[];
  events: LiveEvent[];
}

export interface MergedRepo {
  repo: string;
  name: string;
  url: string;
  description: string;
  language: string;
  stars: number;
  pushedAt: string;
  commits: string[];
}

export interface ProjectDirection {
  repo: string;
  summary: string;
  latest_commit?: { sha?: string; direction?: string } | null;
}

export interface DirectionFile {
  generated_at?: string;
  model?: string;
  projects?: ProjectDirection[];
}

export const cacheTtlMs = 60 * 60 * 1000;

export function isFresh(fetchedAt: number, now: number, ttl = cacheTtlMs): boolean {
  return fetchedAt > 0 && now - fetchedAt < ttl && now >= fetchedAt;
}

export function mergeRepositories(repos: LiveRepo[], events: LiveEvent[]): MergedRepo[] {
  const commits = new Map<string, string[]>();
  for (const event of events) {
    if (event.type !== "PushEvent" || !event.repo?.name) {
      continue;
    }

    const messages = (event.payload?.commits ?? [])
      .map((commit) => (commit.message ?? "").split("\n")[0].trim())
      .filter((message) => message.length > 0);
    if (messages.length === 0) {
      continue;
    }

    const existing = commits.get(event.repo.name) ?? [];
    commits.set(event.repo.name, [...existing, ...messages]);
  }

  return repos
    .filter((repo) => !repo.private && !repo.fork)
    .sort((left, right) => String(right.pushed_at ?? "").localeCompare(String(left.pushed_at ?? "")))
    .map((repo) => ({
      repo: repo.full_name,
      name: repo.name,
      url: repo.html_url,
      description: repo.description ?? "",
      language: repo.language ?? "",
      stars: repo.stargazers_count,
      pushedAt: repo.pushed_at ?? "",
      commits: (commits.get(repo.full_name) ?? []).slice(0, 5)
    }));
}

export function fallbackMessage(asOf: string): string {
  return `live data unavailable — showing snapshot of ${asOf || "an earlier date"}`;
}

export function directionFor(file: DirectionFile | null, repo: string): ProjectDirection | null {
  return file?.projects?.find((project) => project.repo === repo) ?? null;
}

export function formatDate(value: string): string {
  return value.length >= 10 ? value.slice(0, 10) : value;
}

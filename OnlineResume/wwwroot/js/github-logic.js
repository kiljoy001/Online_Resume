export const cacheTtlMs = 60 * 60 * 1000;
export function isFresh(fetchedAt, now, ttl = cacheTtlMs) {
    return fetchedAt > 0 && now - fetchedAt < ttl && now >= fetchedAt;
}
export function mergeRepositories(repos, events) {
    const commits = new Map();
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
export function fallbackMessage(asOf) {
    return `live data unavailable — showing snapshot of ${asOf || "an earlier date"}`;
}
export function directionFor(file, repo) {
    return file?.projects?.find((project) => project.repo === repo) ?? null;
}
export function formatDate(value) {
    return value.length >= 10 ? value.slice(0, 10) : value;
}

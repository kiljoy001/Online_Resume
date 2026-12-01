using OnlineResume.Models;

namespace OnlineResume.GitHub;

public sealed class GitHubRefreshService
{
    private readonly GitHubClient _client;
    private readonly ImpactSummarizer _summarizer;
    private readonly GitHubOptions _options;

    public GitHubRefreshService(GitHubClient client, ImpactSummarizer summarizer, GitHubOptions options)
    {
        _client = client;
        _summarizer = summarizer;
        _options = options;
    }

    public async Task<GitHubData> BuildAsync(GitHubData? existing, CancellationToken cancellationToken = default)
    {
        var model = string.IsNullOrWhiteSpace(_options.Model)
            ? await ResolveModelAsync(existing, cancellationToken)
            : _options.Model;

        var facts = await _client.FetchPublicRepositoriesAsync(cancellationToken);
        var previous = existing?.Repositories.ToDictionary(repository => repository.Repo, StringComparer.Ordinal)
            ?? new Dictionary<string, GitHubRepository>(StringComparer.Ordinal);
        var repositories = new List<GitHubRepository>(facts.Count);

        foreach (var fact in facts)
        {
            ImpactSummarizer.GuardFacts(fact);
            var hash = GitHubInputHash.Compute(fact, model, _options.PromptVersion, _options.ContextWindow);

            string summary;
            if (previous.TryGetValue(fact.Repo, out var old)
                && old.Model == model
                && old.ContextWindow == _options.ContextWindow
                && old.InputHash == hash
                && !string.IsNullOrWhiteSpace(old.Summary))
            {
                summary = old.Summary;
            }
            else
            {
                var result = await _summarizer.SummarizeAsync(fact, model, cancellationToken);
                summary = result.Summary;
            }

            repositories.Add(new GitHubRepository
            {
                Repo = fact.Repo,
                Name = fact.Name,
                Url = fact.Url,
                Description = fact.Description,
                Language = fact.Language,
                Stars = fact.Stars,
                LastPush = fact.LastPush,
                Commits = fact.Commits,
                ReadmeExcerpt = fact.ReadmeExcerpt,
                Summary = summary,
                InputHash = hash,
                Model = model,
                ContextWindow = _options.ContextWindow
            });
        }

        return new GitHubData
        {
            User = _options.User,
            Model = model,
            ContextWindow = _options.ContextWindow,
            PromptVersion = _options.PromptVersion,
            Repositories = repositories
        };
    }

    private async Task<string> ResolveModelAsync(GitHubData? existing, CancellationToken cancellationToken)
    {
        try
        {
            return await _summarizer.DiscoverModelAsync(cancellationToken);
        }
        catch (GitHubRefreshException) when (!string.IsNullOrWhiteSpace(existing?.Model))
        {
            return existing!.Model;
        }
    }
}

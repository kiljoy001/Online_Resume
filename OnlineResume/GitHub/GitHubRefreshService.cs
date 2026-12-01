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

    public Task<GitHubData> BuildAsync(GitHubData? existing, CancellationToken cancellationToken = default) =>
        throw new NotImplementedException();
}

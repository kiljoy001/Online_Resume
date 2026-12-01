namespace OnlineResume.GitHub;

public sealed class ImpactSummarizer
{
    private readonly HttpClient _http;
    private readonly GitHubOptions _options;

    public ImpactSummarizer(HttpClient http, GitHubOptions options)
    {
        _http = http;
        _options = options;
    }

    public Task<string> DiscoverModelAsync(CancellationToken cancellationToken = default) =>
        throw new NotImplementedException();

    public Task<SummaryResult> SummarizeAsync(GitHubRepoFacts repository, string model, CancellationToken cancellationToken = default) =>
        throw new NotImplementedException();
}

namespace OnlineResume.GitHub;

public sealed class GitHubClient
{
    private readonly HttpClient _http;
    private readonly GitHubOptions _options;

    public GitHubClient(HttpClient http, GitHubOptions options)
    {
        _http = http;
        _options = options;
    }

    public Task<IReadOnlyList<GitHubRepoFacts>> FetchPublicRepositoriesAsync(CancellationToken cancellationToken = default) =>
        throw new NotImplementedException();
}

using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

namespace OnlineResume.GitHub;

public sealed class GitHubClient
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly HttpClient _http;
    private readonly GitHubOptions _options;

    public GitHubClient(HttpClient http, GitHubOptions options)
    {
        _http = http;
        _options = options;
    }

    public async Task<IReadOnlyList<GitHubRepoFacts>> FetchPublicRepositoriesAsync(CancellationToken cancellationToken = default)
    {
        var repositories = await ListPublicRepositoriesAsync(cancellationToken);
        var facts = new List<GitHubRepoFacts>(repositories.Count);

        foreach (var repository in repositories)
        {
            var readme = await GetReadmeAsync(repository.FullName, cancellationToken);
            var commits = await GetCommitsAsync(repository.FullName, cancellationToken);

            facts.Add(new GitHubRepoFacts
            {
                Repo = repository.FullName,
                Name = repository.Name,
                Url = repository.HtmlUrl,
                Description = repository.Description,
                Language = repository.Language,
                Stars = repository.StargazersCount,
                LastPush = repository.PushedAt,
                Commits = commits,
                ReadmeExcerpt = readme
            });
        }

        return facts;
    }

    private async Task<List<RepoDto>> ListPublicRepositoriesAsync(CancellationToken cancellationToken)
    {
        var repositories = new List<RepoDto>();

        for (var page = 1; page <= 10; page++)
        {
            var path = $"users/{Uri.EscapeDataString(_options.User)}/repos?type=public&per_page=100&page={page}";
            using var response = await SendAsync(path, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                throw ApiError(response, path);
            }

            var pageItems = await response.Content.ReadFromJsonAsync<List<RepoDto>>(JsonOptions, cancellationToken)
                ?? [];
            repositories.AddRange(pageItems.Where(repository => !repository.Private));

            if (pageItems.Count < 100)
            {
                break;
            }
        }

        var ordered = repositories.OrderByDescending(repository => repository.PushedAt, StringComparer.Ordinal);
        return _options.MaxRepos > 0
            ? ordered.Take(_options.MaxRepos).ToList()
            : ordered.ToList();
    }

    private async Task<string?> GetReadmeAsync(string fullName, CancellationToken cancellationToken)
    {
        var path = $"repos/{fullName}/readme";
        using var response = await SendAsync(path, cancellationToken);
        if (response.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }

        if (!response.IsSuccessStatusCode)
        {
            throw ApiError(response, path);
        }

        var readme = await response.Content.ReadFromJsonAsync<ReadmeDto>(JsonOptions, cancellationToken);
        if (string.IsNullOrWhiteSpace(readme?.Content))
        {
            return null;
        }

        string text;
        if (string.Equals(readme.Encoding, "base64", StringComparison.OrdinalIgnoreCase))
        {
            var bytes = Convert.FromBase64String(readme.Content.Replace("\n", "", StringComparison.Ordinal)
                .Replace("\r", "", StringComparison.Ordinal));
            text = Encoding.UTF8.GetString(bytes);
        }
        else
        {
            text = readme.Content;
        }

        // A README's mail link keeps its words, not the address: the page publishes no one's.
        text = Regex.Replace(text, @"\[([^\]]*)\]\(mailto:[^)]*\)", "$1");
        return Excerpt(text.Trim(), _options.MaxReadmeChars);
    }

    public async Task<(string Sha, string Message)?> FetchLatestCommitAsync(
        string fullName,
        CancellationToken cancellationToken = default)
    {
        var path = $"repos/{fullName}/commits?per_page=1";
        using var response = await SendAsync(path, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            return null;
        }

        var commits = await response.Content.ReadFromJsonAsync<List<CommitDto>>(JsonOptions, cancellationToken) ?? [];
        var commit = commits.FirstOrDefault();
        return commit is null
            ? null
            : (commit.Sha ?? "", FirstLine(commit.Commit?.Message) ?? "");
    }

    private async Task<List<string>> GetCommitsAsync(string fullName, CancellationToken cancellationToken)
    {
        var path = $"repos/{fullName}/commits?per_page={_options.MaxCommits}";
        using var response = await SendAsync(path, cancellationToken);
        if (response.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Conflict)
        {
            return [];
        }

        if (!response.IsSuccessStatusCode)
        {
            throw ApiError(response, path);
        }

        var commits = await response.Content.ReadFromJsonAsync<List<CommitDto>>(JsonOptions, cancellationToken) ?? [];
        return commits
            .Select(commit => FirstLine(commit.Commit?.Message))
            .Where(subject => !string.IsNullOrWhiteSpace(subject))
            .Take(_options.MaxCommits)
            .Select(subject => subject!)
            .ToList();
    }

    private async Task<HttpResponseMessage> SendAsync(string path, CancellationToken cancellationToken)
    {
        var baseUri = new Uri(_options.ApiBase.TrimEnd('/') + "/");
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(baseUri, path));
        request.Headers.UserAgent.ParseAdd("OnlineResume/1.0");
        request.Headers.Accept.ParseAdd("application/vnd.github+json");
        request.Headers.Add("X-GitHub-Api-Version", "2022-11-28");

        if (!string.IsNullOrWhiteSpace(_options.GitHubToken))
        {
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _options.GitHubToken);
        }

        return await _http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellationToken);
    }

    private static GitHubRefreshException ApiError(HttpResponseMessage response, string path) =>
        new($"GitHub API returned {(int)response.StatusCode} {response.ReasonPhrase} for {path}");

    private static string? FirstLine(string? message)
    {
        if (string.IsNullOrWhiteSpace(message))
        {
            return null;
        }

        var line = message.Replace("\r\n", "\n", StringComparison.Ordinal)
            .Split('\n')[0]
            .Trim();

        return line.Length <= 200 ? line : line[..200].TrimEnd();
    }

    private static string Excerpt(string text, int maxChars)
    {
        if (text.Length <= maxChars)
        {
            return text;
        }

        var cut = text.LastIndexOfAny([' ', '\n', '\t'], maxChars - 1);
        if (cut < maxChars / 2)
        {
            cut = maxChars;
        }

        return text[..cut].TrimEnd();
    }

    private sealed class RepoDto
    {
        [JsonPropertyName("full_name")]
        public string FullName { get; init; } = "";

        [JsonPropertyName("name")]
        public string Name { get; init; } = "";

        [JsonPropertyName("html_url")]
        public string HtmlUrl { get; init; } = "";

        [JsonPropertyName("description")]
        public string? Description { get; init; }

        [JsonPropertyName("language")]
        public string? Language { get; init; }

        [JsonPropertyName("stargazers_count")]
        public int StargazersCount { get; init; }

        [JsonPropertyName("pushed_at")]
        public string? PushedAt { get; init; }

        [JsonPropertyName("private")]
        public bool Private { get; init; }
    }

    private sealed class ReadmeDto
    {
        [JsonPropertyName("content")]
        public string? Content { get; init; }

        [JsonPropertyName("encoding")]
        public string? Encoding { get; init; }
    }

    private sealed class CommitDto
    {
        [JsonPropertyName("sha")]
        public string? Sha { get; init; }

        [JsonPropertyName("commit")]
        public CommitDetail? Commit { get; init; }
    }

    private sealed class CommitDetail
    {
        [JsonPropertyName("message")]
        public string? Message { get; init; }
    }
}

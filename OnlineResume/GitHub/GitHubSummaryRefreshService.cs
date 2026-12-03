using System.Text.Json;
using OnlineResume.Models;

namespace OnlineResume.GitHub;

public sealed class GitHubSummaryRefreshService
{
    private readonly GitHubClient client;
    private readonly ImpactSummarizer summarizer;
    private readonly GitHubOptions options;

    public GitHubSummaryRefreshService(GitHubClient client, ImpactSummarizer summarizer, GitHubOptions options)
    {
        this.client = client;
        this.summarizer = summarizer;
        this.options = options;
    }

    public async Task<GitHubSummaryData> BuildAsync(
        GitHubData snapshot,
        string model,
        CancellationToken cancellationToken = default)
    {
        var projects = new List<GitHubProjectDirection>();
        foreach (var repository in snapshot.Repositories)
        {
            var facts = new GitHubRepoFacts
            {
                Repo = repository.Repo,
                Name = repository.Name,
                Url = repository.Url,
                Description = repository.Description,
                Language = repository.Language,
                Stars = repository.Stars,
                LastPush = repository.LastPush,
                Commits = repository.Commits,
                ReadmeExcerpt = repository.ReadmeExcerpt
            };
            var latest = await client.FetchLatestCommitAsync(repository.Repo, cancellationToken);
            var direction = await summarizer.SummarizeDirectionAsync(facts, model, cancellationToken);
            projects.Add(new GitHubProjectDirection
            {
                Repo = repository.Repo,
                Summary = direction.Summary,
                LatestCommit = new GitHubLatestCommit
                {
                    Sha = latest?.Sha ?? "",
                    Direction = direction.Latest
                }
            });
        }

        return new GitHubSummaryData
        {
            GeneratedAt = DateTimeOffset.UtcNow.ToString("O"),
            Model = model,
            Projects = projects
        };
    }

    public static async Task WriteAsync(string path, GitHubSummaryData data, CancellationToken cancellationToken = default)
    {
        var json = JsonSerializer.Serialize(data, new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
            WriteIndented = true
        });
        await File.WriteAllTextAsync(path, json + "\n", cancellationToken);
    }
}

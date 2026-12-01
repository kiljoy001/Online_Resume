using OnlineResume.GitHub;
using OnlineResume.Models;

namespace OnlineResume.Tests;

public sealed class GitHubRefreshTests
{
    [Fact]
    public async Task WriterIsDeterministicAndSkipsUnchangedContent()
    {
        var path = Path.Combine(Path.GetTempPath(), "github-refresh-" + Guid.NewGuid().ToString("N") + ".tab");
        var data = new GitHubData
        {
            User = "kiljoy001",
            Model = "gpt-oss-20b",
            ContextWindow = 32768,
            PromptVersion = 1,
            Repositories =
            [
                new GitHubRepository
                {
                    Repo = "kiljoy001/Fog",
                    Name = "Fog",
                    Url = "https://github.com/kiljoy001/Fog",
                    Description = "A Plan 9-style platform.",
                    Language = "C#",
                    Stars = 12,
                    LastPush = "2026-11-30T12:00:00Z",
                    Commits = ["Add cluster membership", "Fix 9P attach handling"],
                    ReadmeExcerpt = "Fog is a distributed runtime.",
                    Summary = "Fog presents a distributed runtime.",
                    InputHash = new string('a', 64),
                    Model = "gpt-oss-20b",
                    ContextWindow = 32768
                }
            ]
        };

        try
        {
            var first = await GitHubDataWriter.WriteIfChangedAsync(path, data, TestContext.Current.CancellationToken);
            var firstText = await File.ReadAllTextAsync(path, TestContext.Current.CancellationToken);
            var second = await GitHubDataWriter.WriteIfChangedAsync(path, data, TestContext.Current.CancellationToken);
            var secondText = await File.ReadAllTextAsync(path, TestContext.Current.CancellationToken);

            Assert.True(first);
            Assert.False(second);
            Assert.Equal(firstText, secondText);
            Assert.Contains("type=github_run", firstText);
            Assert.Contains("type=github_repo", firstText);
            Assert.Contains("summary=", firstText);
        }
        finally
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }
    }

    [Fact]
    public async Task RefreshBuildsPublicDataAndNeverMentionsPrivateRepository()
    {
        var handler = new FakeHttpMessageHandler((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/repos", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.Text(Fixture.Read("repos.json"), mediaType: "application/json"));
            }

            if (path.EndsWith("/readme", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.Text(Fixture.Read("readme_fog.json"), mediaType: "application/json"));
            }

            if (path.EndsWith("/commits", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.Text(Fixture.Read("commits_fog.json"), mediaType: "application/json"));
            }

            return Task.FromResult(FakeHttpMessageHandler.NotFound());
        });

        var llmHandler = new FakeHttpMessageHandler((_, _) =>
            Task.FromResult(FakeHttpMessageHandler.Json(new
            {
                choices = new[] { new { message = new { content = "Fog is a public Plan 9-style runtime." } } }
            })));

        using var githubHttp = new HttpClient(handler);
        using var llmHttp = new HttpClient(llmHandler);
        var options = new GitHubOptions { User = "kiljoy001", Model = "gpt-oss-20b" };
        var service = new GitHubRefreshService(
            new GitHubClient(githubHttp, options),
            new ImpactSummarizer(llmHttp, options),
            options);

        var result = await service.BuildAsync(null, TestContext.Current.CancellationToken);
        var serialized = GitHubDataWriter.Serialize(result);

        Assert.Single(result.Repositories);
        Assert.Contains("kiljoy001/Fog", serialized);
        Assert.DoesNotContain("secret-repo", serialized);
        Assert.DoesNotContain("PRIVATE-SECRET-TEXT", serialized);
    }
}

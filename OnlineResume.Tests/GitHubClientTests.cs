using System.Net;
using OnlineResume.GitHub;

namespace OnlineResume.Tests;

public sealed class GitHubClientTests
{
    [Fact]
    public async Task FetchesOnlyPublicRepositoriesAndTheirReadmeAndCommits()
    {
        var handler = new FakeHttpMessageHandler((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/users/kiljoy001/repos")
            {
                return Task.FromResult(FakeHttpMessageHandler.Text(Fixture.Read("repos.json"), mediaType: "application/json"));
            }

            if (path == "/repos/kiljoy001/Fog/readme")
            {
                return Task.FromResult(FakeHttpMessageHandler.Text(Fixture.Read("readme_fog.json"), mediaType: "application/json"));
            }

            if (path == "/repos/kiljoy001/Fog/commits")
            {
                return Task.FromResult(FakeHttpMessageHandler.Text(Fixture.Read("commits_fog.json"), mediaType: "application/json"));
            }

            if (path.Contains("secret-repo", StringComparison.Ordinal))
            {
                throw new Xunit.Sdk.XunitException("private repository endpoint was requested");
            }

            return Task.FromResult(FakeHttpMessageHandler.NotFound());
        });

        using var http = new HttpClient(handler);
        var client = new GitHubClient(http, new GitHubOptions { User = "kiljoy001" });

        var repositories = await client.FetchPublicRepositoriesAsync(TestContext.Current.CancellationToken);

        var repository = Assert.Single(repositories);
        Assert.Equal("kiljoy001/Fog", repository.Repo);
        Assert.Equal("C#", repository.Language);
        Assert.Equal(12, repository.Stars);
        Assert.Equal(["Add cluster membership", "Fix 9P attach handling"], repository.Commits);
        Assert.Contains("A Plan 9 cluster", repository.ReadmeExcerpt);
        Assert.Contains("Write to the authors.", repository.ReadmeExcerpt);
        Assert.DoesNotContain("mailto:", repository.ReadmeExcerpt);
        Assert.DoesNotContain(handler.Requests, request => request.RequestUri!.AbsolutePath.Contains("secret-repo", StringComparison.Ordinal));
    }

    [Fact]
    public async Task SendsTokenOnlyWhenConfigured()
    {
        var handler = new FakeHttpMessageHandler((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path == "/users/kiljoy001/repos")
            {
                return Task.FromResult(FakeHttpMessageHandler.Text("[]", mediaType: "application/json"));
            }

            return Task.FromResult(FakeHttpMessageHandler.NotFound());
        });

        using var http = new HttpClient(handler);
        var client = new GitHubClient(http, new GitHubOptions { User = "kiljoy001", GitHubToken = "test-token" });

        _ = await client.FetchPublicRepositoriesAsync(TestContext.Current.CancellationToken);

        Assert.Contains(handler.AuthorizationHeaders, header => header == "Bearer test-token");
        Assert.DoesNotContain("test-token", string.Join("\n", handler.RequestBodies));
    }

    [Fact]
    public async Task BoundsCommitsToThirtyAndUsesFirstLineOnly()
    {
        var commits = string.Join(",", Enumerable.Range(0, 35).Select(index =>
            $"{{\"commit\":{{\"message\":\"Subject {index}\\n\\nBody\"}}}}"));
        var handler = new FakeHttpMessageHandler((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/repos", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.Text(
                    """[{"full_name":"kiljoy001/Fog","name":"Fog","html_url":"https://github.com/kiljoy001/Fog","private":false}]""",
                    mediaType: "application/json"));
            }

            if (path.EndsWith("/readme", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.NotFound());
            }

            if (path.EndsWith("/commits", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.Text("[" + commits + "]", mediaType: "application/json"));
            }

            return Task.FromResult(FakeHttpMessageHandler.NotFound());
        });

        using var http = new HttpClient(handler);
        var client = new GitHubClient(http, new GitHubOptions { User = "kiljoy001" });

        var repository = Assert.Single(await client.FetchPublicRepositoriesAsync(TestContext.Current.CancellationToken));

        Assert.Equal(30, repository.Commits.Count);
        Assert.Equal("Subject 0", repository.Commits[0]);
        Assert.DoesNotContain("Body", repository.Commits[0]);
    }

    [Fact]
    public async Task MaxReposLimitsWhichRepositoriesAreProcessed()
    {
        var handler = new FakeHttpMessageHandler((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/repos", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.Text(
                    """
                    [
                      {"full_name":"kiljoy001/A","name":"A","html_url":"https://github.com/kiljoy001/A","pushed_at":"2026-03-01T00:00:00Z","private":false},
                      {"full_name":"kiljoy001/B","name":"B","html_url":"https://github.com/kiljoy001/B","pushed_at":"2026-02-01T00:00:00Z","private":false},
                      {"full_name":"kiljoy001/C","name":"C","html_url":"https://github.com/kiljoy001/C","pushed_at":"2026-01-01T00:00:00Z","private":false}
                    ]
                    """,
                    mediaType: "application/json"));
            }

            if (path.EndsWith("/readme", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.NotFound());
            }

            if (path.EndsWith("/commits", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.Text("[]", mediaType: "application/json"));
            }

            return Task.FromResult(FakeHttpMessageHandler.NotFound());
        });

        using var http = new HttpClient(handler);
        var client = new GitHubClient(http, new GitHubOptions { User = "kiljoy001", MaxRepos = 2 });

        var repositories = await client.FetchPublicRepositoriesAsync(TestContext.Current.CancellationToken);

        Assert.Equal(["kiljoy001/A", "kiljoy001/B"], repositories.Select(repository => repository.Repo));
        Assert.DoesNotContain(handler.Requests, request =>
            request.RequestUri!.AbsolutePath.Contains("/kiljoy001/C/", StringComparison.Ordinal));
    }

    [Fact]
    public async Task RateLimitIsReported()
    {
        var handler = new FakeHttpMessageHandler((_, _) =>
            Task.FromResult(FakeHttpMessageHandler.Text("rate limited", HttpStatusCode.Forbidden)));

        using var http = new HttpClient(handler);
        var client = new GitHubClient(http, new GitHubOptions { User = "kiljoy001" });

        var error = await Assert.ThrowsAsync<GitHubRefreshException>(() =>
            client.FetchPublicRepositoriesAsync(TestContext.Current.CancellationToken));

        Assert.Contains("403", error.Message);
    }

    [Fact]
    public async Task MissingReadmeDoesNotFailTheRepository()
    {
        var handler = new FakeHttpMessageHandler((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/repos", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.Text(
                    """[{"full_name":"kiljoy001/Fog","name":"Fog","html_url":"https://github.com/kiljoy001/Fog","private":false}]""",
                    mediaType: "application/json"));
            }

            if (path.EndsWith("/readme", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.NotFound());
            }

            if (path.EndsWith("/commits", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.Text("[]", mediaType: "application/json"));
            }

            return Task.FromResult(FakeHttpMessageHandler.NotFound());
        });

        using var http = new HttpClient(handler);
        var client = new GitHubClient(http, new GitHubOptions { User = "kiljoy001" });

        var repository = Assert.Single(await client.FetchPublicRepositoriesAsync(TestContext.Current.CancellationToken));

        Assert.Null(repository.ReadmeExcerpt);
    }
}

using OnlineResume.GitHub;
using OnlineResume.Models;

namespace OnlineResume.Tests;

public sealed class GitHubCacheTests
{
    private static readonly GitHubOptions Options = new()
    {
        User = "kiljoy001",
        Model = "gpt-oss-20b",
        ContextWindow = 32768,
        PromptVersion = 1
    };

    private static readonly GitHubRepoFacts Facts = new()
    {
        Repo = "kiljoy001/Fog",
        Name = "Fog",
        Url = "https://github.com/kiljoy001/Fog",
        Description = "A Plan 9-style application platform on .NET and Orleans.",
        Language = "C#",
        Stars = 12,
        LastPush = "2026-11-30T12:00:00Z",
        Commits = ["Add cluster membership", "Fix 9P attach handling"],
        ReadmeExcerpt = "# Fog\nA Plan 9 cluster.\n\nWrite to the authors."
    };

    [Fact]
    public void HashIsStableAndSensitiveToInputs()
    {
        var baseline = GitHubInputHash.Compute(Facts, "gpt-oss-20b", 1, 32768);

        Assert.Equal(baseline, GitHubInputHash.Compute(Facts, "gpt-oss-20b", 1, 32768));
        Assert.NotEqual(baseline, GitHubInputHash.Compute(new GitHubRepoFacts
        {
            Repo = Facts.Repo,
            Name = Facts.Name,
            Url = Facts.Url,
            Description = Facts.Description,
            Language = Facts.Language,
            Stars = 13,
            LastPush = Facts.LastPush,
            Commits = Facts.Commits,
            ReadmeExcerpt = Facts.ReadmeExcerpt
        }, "gpt-oss-20b", 1, 32768));
        Assert.NotEqual(baseline, GitHubInputHash.Compute(Facts, "Ternary Bonsai", 1, 32768));
        Assert.NotEqual(baseline, GitHubInputHash.Compute(Facts, "gpt-oss-20b", 2, 32768));
        Assert.NotEqual(baseline, GitHubInputHash.Compute(Facts, "gpt-oss-20b", 1, 200000));
    }

    [Fact]
    public async Task UnchangedInputReusesSummaryWithoutCallingTheModel()
    {
        var hash = GitHubInputHash.Compute(Facts, "gpt-oss-20b", 1, 32768);
        var existing = new GitHubData
        {
            User = "kiljoy001",
            Model = "gpt-oss-20b",
            ContextWindow = 32768,
            PromptVersion = 1,
            Repositories =
            [
                new GitHubRepository
                {
                    Repo = Facts.Repo,
                    Name = Facts.Name,
                    Url = Facts.Url,
                    Description = Facts.Description,
                    Language = Facts.Language,
                    Stars = Facts.Stars,
                    LastPush = Facts.LastPush,
                    Commits = Facts.Commits,
                    ReadmeExcerpt = Facts.ReadmeExcerpt,
                    Summary = "cached summary",
                    InputHash = hash,
                    Model = "gpt-oss-20b",
                    ContextWindow = 32768
                }
            ]
        };

        var githubHandler = GitHubHandler();
        var llmCalled = false;
        var llmHandler = new FakeHttpMessageHandler((_, _) =>
        {
            llmCalled = true;
            return Task.FromResult(FakeHttpMessageHandler.Json(new
            {
                choices = new[] { new { message = new { content = "new summary" } } }
            }));
        });

        using var githubHttp = new HttpClient(githubHandler);
        using var llmHttp = new HttpClient(llmHandler);
        var service = new GitHubRefreshService(
            new GitHubClient(githubHttp, Options),
            new ImpactSummarizer(llmHttp, Options),
            Options);

        var result = await service.BuildAsync(existing, TestContext.Current.CancellationToken);

        Assert.False(llmCalled);
        Assert.Equal("cached summary", Assert.Single(result.Repositories).Summary);
    }

    [Fact]
    public async Task ChangedFactsCallTheModel()
    {
        var hash = GitHubInputHash.Compute(Facts, "gpt-oss-20b", 1, 32768);
        var existing = new GitHubData
        {
            User = "kiljoy001",
            Model = "gpt-oss-20b",
            ContextWindow = 32768,
            PromptVersion = 1,
            Repositories =
            [
                new GitHubRepository
                {
                    Repo = Facts.Repo,
                    InputHash = hash,
                    Model = "gpt-oss-20b",
                    ContextWindow = 32768,
                    Summary = "cached summary"
                }
            ]
        };

        var githubHandler = GitHubHandler(stars: 13);
        var llmHandler = new FakeHttpMessageHandler((_, _) =>
            Task.FromResult(FakeHttpMessageHandler.Json(new
            {
                choices = new[] { new { message = new { content = "updated summary" } } }
            })));

        using var githubHttp = new HttpClient(githubHandler);
        using var llmHttp = new HttpClient(llmHandler);
        var service = new GitHubRefreshService(
            new GitHubClient(githubHttp, Options),
            new ImpactSummarizer(llmHttp, Options),
            Options);

        var result = await service.BuildAsync(existing, TestContext.Current.CancellationToken);

        Assert.Equal("updated summary", Assert.Single(result.Repositories).Summary);
        Assert.Single(llmHandler.Requests);
    }

    [Fact]
    public async Task ConfiguredModelSkipsModelsEndpoint()
    {
        var githubHandler = GitHubHandler();
        var llmHandler = new FakeHttpMessageHandler((request, _) =>
        {
            Assert.EndsWith("/v1/chat/completions", request.RequestUri!.AbsolutePath);
            return Task.FromResult(FakeHttpMessageHandler.Json(new
            {
                choices = new[] { new { message = new { content = "summary" } } }
            }));
        });

        using var githubHttp = new HttpClient(githubHandler);
        using var llmHttp = new HttpClient(llmHandler);
        var service = new GitHubRefreshService(
            new GitHubClient(githubHttp, Options),
            new ImpactSummarizer(llmHttp, Options),
            Options);

        _ = await service.BuildAsync(null, TestContext.Current.CancellationToken);

        Assert.DoesNotContain(llmHandler.Requests, request =>
            request.RequestUri!.AbsolutePath.EndsWith("/v1/models", StringComparison.Ordinal));
    }

    [Fact]
    public async Task DiscoversTheServedModelWhenNoneIsConfigured()
    {
        var options = new GitHubOptions
        {
            User = "kiljoy001",
            Model = null,
            ContextWindow = 200000,
            PromptVersion = 1
        };
        var githubHandler = GitHubHandler();
        var llmHandler = new FakeHttpMessageHandler((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/v1/models", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.Text(
                    """{"data":[{"id":"Ternary Bonsai"}]}""",
                    mediaType: "application/json"));
            }

            Assert.EndsWith("/v1/chat/completions", path);
            return Task.FromResult(FakeHttpMessageHandler.Json(new
            {
                choices = new[] { new { message = new { content = "summary from the served model" } } }
            }));
        });

        using var githubHttp = new HttpClient(githubHandler);
        using var llmHttp = new HttpClient(llmHandler);
        var service = new GitHubRefreshService(
            new GitHubClient(githubHttp, options),
            new ImpactSummarizer(llmHttp, options),
            options);

        var result = await service.BuildAsync(null, TestContext.Current.CancellationToken);

        Assert.Equal("Ternary Bonsai", result.Model);
        Assert.Equal(200000, result.ContextWindow);
        Assert.Equal("Ternary Bonsai", Assert.Single(result.Repositories).Model);
        Assert.Equal("summary from the served model", Assert.Single(result.Repositories).Summary);
    }

    private static FakeHttpMessageHandler GitHubHandler(int stars = 12) =>
        new((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path.EndsWith("/repos", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.Text(
                    $$"""[{"full_name":"kiljoy001/Fog","name":"Fog","html_url":"https://github.com/kiljoy001/Fog","description":"A Plan 9-style application platform on .NET and Orleans.","language":"C#","stargazers_count":{{stars}},"pushed_at":"2026-11-30T12:00:00Z","private":false}]""",
                    mediaType: "application/json"));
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
}

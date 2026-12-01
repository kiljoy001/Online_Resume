using System.Net;
using System.Text.Json;
using OnlineResume.GitHub;

namespace OnlineResume.Tests;

public sealed class ImpactSummarizerTests
{
    private static readonly GitHubRepoFacts Repository = new()
    {
        Repo = "kiljoy001/Fog",
        Name = "Fog",
        Url = "https://github.com/kiljoy001/Fog",
        Description = "A Plan 9-style application platform.",
        Language = "C#",
        Stars = 12,
        LastPush = "2026-11-30T12:00:00Z",
        Commits = ["Add cluster membership", "Fix 9P attach handling"],
        ReadmeExcerpt = "Fog is a distributed Plan 9-style runtime."
    };

    [Fact]
    public async Task DiscoversTheFirstModelFromModelsEndpoint()
    {
        var handler = new FakeHttpMessageHandler((request, _) =>
        {
            Assert.EndsWith("/v1/models", request.RequestUri!.AbsolutePath);
            return Task.FromResult(FakeHttpMessageHandler.Text(
                """{"data":[{"id":"Ternary Bonsai"},{"id":"gpt-oss-20b"}]}""",
                mediaType: "application/json"));
        });

        using var http = new HttpClient(handler);
        var summarizer = new ImpactSummarizer(http, new GitHubOptions());

        var model = await summarizer.DiscoverModelAsync(TestContext.Current.CancellationToken);

        Assert.Equal("Ternary Bonsai", model);
    }

    [Fact]
    public async Task SendsOnlyFactsAndForbidsInvention()
    {
        string? body = null;
        var handler = new FakeHttpMessageHandler(async (request, cancellationToken) =>
        {
            body = await request.Content!.ReadAsStringAsync(cancellationToken);
            return FakeHttpMessageHandler.Json(new
            {
                model = "gpt-oss-20b",
                choices = new[]
                {
                    new { message = new { content = "Fog presents a distributed Plan 9-style runtime on .NET." } }
                }
            });
        });

        using var http = new HttpClient(handler);
        var summarizer = new ImpactSummarizer(http, new GitHubOptions { Model = "gpt-oss-20b" });

        var result = await summarizer.SummarizeAsync(Repository, "gpt-oss-20b", TestContext.Current.CancellationToken);

        Assert.Contains("Fog presents", result.Summary);
        Assert.Equal(64, result.InputHash.Length);
        Assert.Equal("gpt-oss-20b", result.Model);
        Assert.Contains("/v1/chat/completions", handler.Requests[0].RequestUri!.AbsolutePath);

        using var request = JsonDocument.Parse(body!);
        Assert.Equal("gpt-oss-20b", request.RootElement.GetProperty("model").GetString());
        Assert.Equal(0, request.RootElement.GetProperty("temperature").GetDouble());
        Assert.True(request.RootElement.GetProperty("max_tokens").GetInt32() >= 1024);
        var messages = request.RootElement.GetProperty("messages");
        var system = messages[0].GetProperty("content").GetString();
        var user = messages[1].GetProperty("content").GetString();
        Assert.Contains("do not invent", system, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("kiljoy001/Fog", user);
        Assert.Contains("Add cluster membership", user);
        Assert.DoesNotContain("Scott", user);
    }

    [Fact]
    public async Task ChunksLongInputsAndCombinesOnlySummaries()
    {
        var requests = new List<string>();
        var handler = new FakeHttpMessageHandler(async (request, cancellationToken) =>
        {
            requests.Add(await request.Content!.ReadAsStringAsync(cancellationToken));
            return FakeHttpMessageHandler.Json(new
            {
                choices = new[]
                {
                    new { message = new { content = "Chunk result." } }
                }
            });
        });

        using var http = new HttpClient(handler);
        var summarizer = new ImpactSummarizer(http, new GitHubOptions
        {
            Model = "gpt-oss-20b",
            ContextWindow = 1000
        });
        var repository = new GitHubRepoFacts
        {
            Repo = "kiljoy001/Long",
            Name = "Long",
            Url = "https://github.com/kiljoy001/Long",
            Description = "Long repository.",
            Commits = Enumerable.Range(0, 30).Select(index => $"Commit {index}").ToList(),
            ReadmeExcerpt = string.Join(" ", Enumerable.Repeat("word", 2000))
        };

        var result = await summarizer.SummarizeAsync(repository, "gpt-oss-20b", TestContext.Current.CancellationToken);

        Assert.True(requests.Count > 1);
        Assert.Contains("Chunk summaries", requests[^1]);
        Assert.DoesNotContain("word word word", requests[^1]);
        Assert.False(string.IsNullOrWhiteSpace(result.Summary));
    }

    [Fact]
    public async Task NonSuccessStatusIsReported()
    {
        var handler = new FakeHttpMessageHandler((_, _) =>
            Task.FromResult(FakeHttpMessageHandler.Text("model exploded", HttpStatusCode.InternalServerError)));

        using var http = new HttpClient(handler);
        var summarizer = new ImpactSummarizer(http, new GitHubOptions { Model = "gpt-oss-20b" });

        var error = await Assert.ThrowsAsync<GitHubRefreshException>(() =>
            summarizer.SummarizeAsync(Repository, "gpt-oss-20b", TestContext.Current.CancellationToken));

        Assert.Contains("500", error.Message);
    }

    [Fact]
    public async Task MalformedResponseIsReported()
    {
        var handler = new FakeHttpMessageHandler((_, _) =>
            Task.FromResult(FakeHttpMessageHandler.Text("{}", mediaType: "application/json")));

        using var http = new HttpClient(handler);
        var summarizer = new ImpactSummarizer(http, new GitHubOptions { Model = "gpt-oss-20b" });

        await Assert.ThrowsAsync<GitHubRefreshException>(() =>
            summarizer.SummarizeAsync(Repository, "gpt-oss-20b", TestContext.Current.CancellationToken));
    }
}

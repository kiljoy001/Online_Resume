using System.Text;
using OnlineResume.Content;
using OnlineResume.GitHub;
using OnlineResume.Models;

namespace OnlineResume.Tests;

public sealed class GitHubPrivacyTests
{
    [Fact]
    public async Task PrivateRepositoryIsNeverRequested()
    {
        var handler = new FakeHttpMessageHandler((request, _) =>
        {
            var path = request.RequestUri!.AbsolutePath;
            if (path.Contains("secret-repo", StringComparison.Ordinal))
            {
                throw new Xunit.Sdk.XunitException("private repository endpoint was requested");
            }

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

        using var http = new HttpClient(handler);
        var client = new GitHubClient(http, new GitHubOptions { User = "kiljoy001" });
        var repositories = await client.FetchPublicRepositoriesAsync(TestContext.Current.CancellationToken);

        Assert.Single(repositories);
        Assert.DoesNotContain(repositories, repository => repository.Repo.Contains("secret", StringComparison.OrdinalIgnoreCase));
        Assert.DoesNotContain(handler.Requests, request => request.RequestUri!.AbsolutePath.Contains("secret-repo", StringComparison.Ordinal));
    }

    [Fact]
    public async Task SensitiveReadmeAbortsRefreshBeforeTheModel()
    {
        var readme = Convert.ToBase64String(Encoding.UTF8.GetBytes("# Contact\n123 Example Street\n"));
        var githubHandler = new FakeHttpMessageHandler((request, _) =>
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
                return Task.FromResult(FakeHttpMessageHandler.Json(new { content = readme, encoding = "base64" }));
            }

            if (path.EndsWith("/commits", StringComparison.Ordinal))
            {
                return Task.FromResult(FakeHttpMessageHandler.Text("[]", mediaType: "application/json"));
            }

            return Task.FromResult(FakeHttpMessageHandler.NotFound());
        });

        var llmCalled = false;
        var llmHandler = new FakeHttpMessageHandler((_, _) =>
        {
            llmCalled = true;
            return Task.FromResult(FakeHttpMessageHandler.Json(new
            {
                choices = new[] { new { message = new { content = "summary" } } }
            }));
        });

        using var githubHttp = new HttpClient(githubHandler);
        using var llmHttp = new HttpClient(llmHandler);
        var options = new GitHubOptions { User = "kiljoy001", Model = "gpt-oss-20b" };
        var service = new GitHubRefreshService(
            new GitHubClient(githubHttp, options),
            new ImpactSummarizer(llmHttp, options),
            options);

        await Assert.ThrowsAsync<GitHubRefreshException>(() =>
            service.BuildAsync(null, TestContext.Current.CancellationToken));
        Assert.False(llmCalled);
    }

    [Fact]
    public async Task SensitiveSummaryAbortsRefresh()
    {
        var githubHandler = new FakeHttpMessageHandler((request, _) =>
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

        var llmHandler = new FakeHttpMessageHandler((_, _) =>
            Task.FromResult(FakeHttpMessageHandler.Json(new
            {
                choices = new[] { new { message = new { content = "Call 555-0100 for details." } } }
            })));

        using var githubHttp = new HttpClient(githubHandler);
        using var llmHttp = new HttpClient(llmHandler);
        var options = new GitHubOptions { User = "kiljoy001", Model = "gpt-oss-20b" };
        var service = new GitHubRefreshService(
            new GitHubClient(githubHttp, options),
            new ImpactSummarizer(llmHttp, options),
            options);

        await Assert.ThrowsAsync<GitHubRefreshException>(() =>
            service.BuildAsync(null, TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task SensitiveGeneratedFileIsNotWritten()
    {
        var path = Path.Combine(Path.GetTempPath(), "github-" + Guid.NewGuid().ToString("N") + ".tab");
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
                    Summary = "Call 555-0100 for details.",
                    InputHash = new string('a', 64),
                    Model = "gpt-oss-20b",
                    ContextWindow = 32768
                }
            ]
        };

        try
        {
            await Assert.ThrowsAsync<SensitiveContentException>(() =>
                GitHubDataWriter.WriteIfChangedAsync(path, data, TestContext.Current.CancellationToken));
            Assert.False(File.Exists(path));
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
    public void TokenIsNotSerialized()
    {
        var data = new GitHubData
        {
            User = "kiljoy001",
            Model = "gpt-oss-20b",
            ContextWindow = 32768,
            PromptVersion = 1
        };

        var text = GitHubDataWriter.Serialize(data);

        Assert.DoesNotContain("token", text, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Bearer", text, StringComparison.OrdinalIgnoreCase);
    }

    private static string Base64(string text) =>
        Convert.ToBase64String(Encoding.UTF8.GetBytes(text));
}

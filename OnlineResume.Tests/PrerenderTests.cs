using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using OnlineResume.Components;
using OnlineResume.Interfaces;
using OnlineResume.Prerender;

namespace OnlineResume.Tests;

public sealed class PrerenderTests
{
    [Fact]
    public async Task GeneratorWritesAllRoutesAndAssets()
    {
        var cancellationToken = TestContext.Current.CancellationToken;
        var root = RepoRoot();
        var output = Path.Combine(Path.GetTempPath(), "online-resume-prerender-" + Guid.NewGuid().ToString("N"));

        try
        {
            await using var app = BuildApp(root);
            var written = await StaticSiteGenerator.GenerateAsync(app, output, cancellationToken: cancellationToken);

            Assert.Contains("index.html", written);
            Assert.Contains("projects/index.html", written);
            Assert.Contains("projects/fog/index.html", written);
            Assert.Contains("projects/harvey-goyave/index.html", written);
            Assert.Contains("github/index.html", written);
            Assert.Contains("404.html", written);
            Assert.Contains("api/resume.json", written);
            Assert.Contains("site.css", written);

            Assert.Contains("Scott", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            Assert.Contains("Hardware bring-up", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            Assert.Contains("Not found", await File.ReadAllTextAsync(Path.Combine(output, "404.html"), cancellationToken));
            Assert.Contains("GitHub activity", await File.ReadAllTextAsync(Path.Combine(output, "github/index.html"), cancellationToken));

            var allHtml = string.Join("\n", await Task.WhenAll(
                Directory.EnumerateFiles(output, "*.html", SearchOption.AllDirectories)
                    .Select(path => File.ReadAllTextAsync(path, cancellationToken))));
            TestAssertions.AssertNoSensitiveContent(allHtml);
        }
        finally
        {
            if (Directory.Exists(output))
            {
                Directory.Delete(output, recursive: true);
            }
        }
    }

    private static WebApplication BuildApp(string root)
    {
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions
        {
            ContentRootPath = Path.Combine(root, "OnlineResume"),
            WebRootPath = Path.Combine(root, "OnlineResume", "wwwroot"),
            EnvironmentName = Environments.Production
        });

        builder.Services.AddRazorComponents();
        builder.Services.AddSingleton<IResume>(TestData.Resume());

        var app = builder.Build();
        app.UseStaticFiles();
        app.UseAntiforgery();
        app.MapRazorComponents<App>();
        app.MapGet("/api/resume.json", (IResume resume) => Results.Json(resume));
        return app;
    }

    private static string RepoRoot() =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));
}

using System.Text.RegularExpressions;
using AngleSharp.Html.Parser;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Components.WebAssembly.Server;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using OnlineResume.Components;
using OnlineResume.Content;
using OnlineResume.Interfaces;
using OnlineResume.NineP;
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
            Assert.Contains("9p/index.html", written);
            Assert.Contains("dis/index.html", written);
            Assert.Contains("euro-social/index.html", written);
            Assert.Contains("404.html", written);
            Assert.Contains("api/resume.json", written);
            Assert.Contains("site.css", written);
            Assert.Contains("css/wada-themes.css", written);
            Assert.Contains("data/wada-themes.json", written);
            Assert.Contains("data/github-summary.json", written);
            Assert.Contains("js/theme.js", written);
            Assert.Contains("favicon.png", written);
            Assert.Contains("_framework/blazor.webassembly.js", written);
            Assert.Contains("_framework/dotnet.js", written);
            Assert.Contains(written, path => path.StartsWith("_framework/dotnet.native.", StringComparison.Ordinal)
                && path.EndsWith(".wasm", StringComparison.Ordinal));
            Assert.Contains(written, path => path.StartsWith("_framework/OnlineResume.Client.", StringComparison.Ordinal)
                && path.EndsWith(".wasm", StringComparison.Ordinal));
            foreach (var project in TestData.Resume().Projects)
            {
                Assert.Contains($"projects/{project.Slug}/index.html", written);
            }

            Assert.Contains("Scott", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            Assert.Contains("Hardware bring-up", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            Assert.Contains("Published packages", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            Assert.Contains("resume-grid", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            Assert.Contains("resume-identity", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            Assert.Contains("resume-projects", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            var github = await File.ReadAllTextAsync(Path.Combine(output, "github/index.html"), cancellationToken);
            Assert.Contains("id=\"github-live\"", github, StringComparison.Ordinal);
            Assert.Contains("data-github-live-status", github, StringComparison.Ordinal);
            Assert.Contains("/js/github-live.js", github, StringComparison.Ordinal);
            Assert.Contains("data-nuget-packages>18<", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            Assert.Contains("data-nuget-downloads>16,389<", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            Assert.Contains("downloads", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            Assert.Contains("data-nuget-asof>2026-12-05<", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            Assert.Contains("https://www.nuget.org/packages/NinePSharp", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            Assert.Contains("Not found", await File.ReadAllTextAsync(Path.Combine(output, "404.html"), cancellationToken));
            Assert.Contains("GitHub activity", await File.ReadAllTextAsync(Path.Combine(output, "github/index.html"), cancellationToken));
            var nineP = await File.ReadAllTextAsync(Path.Combine(output, "9p/index.html"), cancellationToken);
            Assert.Contains("interactive tree", nineP, StringComparison.Ordinal);
            Assert.Contains("WebAssembly", nineP, StringComparison.Ordinal);
            Assert.DoesNotContain("ninep-static-tree", nineP, StringComparison.Ordinal);
            Assert.DoesNotContain("/resume/certifications/1/date", nineP, StringComparison.Ordinal);
            Assert.Contains("blazor.web.js", nineP, StringComparison.Ordinal);
            var dis = await File.ReadAllTextAsync(Path.Combine(output, "dis/index.html"), cancellationToken);
            Assert.Contains("DisVM canvas needs WebAssembly", dis, StringComparison.Ordinal);
            Assert.Contains("blazor.web.js", dis, StringComparison.Ordinal);
            Assert.DoesNotContain("blazor.web.js", await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken));
            var siteCss = await File.ReadAllTextAsync(Path.Combine(output, "site.css"), cancellationToken);
            Assert.Contains("wada-lock-open", siteCss, StringComparison.Ordinal);
            var themeJs = await File.ReadAllTextAsync(Path.Combine(output, "js", "theme.js"), cancellationToken);
            Assert.Contains("wada_theme", themeJs, StringComparison.Ordinal);
            Assert.Contains("data-wada-lock", themeJs, StringComparison.Ordinal);
            var home = await File.ReadAllTextAsync(Path.Combine(output, "index.html"), cancellationToken);
            Assert.Contains("data-wada=\"122\"", home, StringComparison.Ordinal);
            Assert.Contains("Wada 122", home, StringComparison.Ordinal);
            Assert.Contains("data-wada-reroll", home, StringComparison.Ordinal);
            Assert.Contains("data-wada-lock", home, StringComparison.Ordinal);
            Assert.Contains("wada-lock-closed", home, StringComparison.Ordinal);
            Assert.Contains("wada-lock-open", home, StringComparison.Ordinal);
            Assert.Contains("data-nuget-packages", home, StringComparison.Ordinal);
            Assert.Contains("nuget-live.js", home, StringComparison.Ordinal);
            Assert.Contains(
                "summary generated by a local model from public repository data",
                await File.ReadAllTextAsync(Path.Combine(output, "github/index.html"), cancellationToken));

            var allHtml = string.Join("\n", await Task.WhenAll(
                Directory.EnumerateFiles(output, "*.html", SearchOption.AllDirectories)
                    .Select(path => File.ReadAllTextAsync(path, cancellationToken))));
            TestAssertions.AssertNoSensitiveContent(allHtml);

            var textExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
            {
                ".html", ".json", ".tab", ".txt", ".xml"
            };
            var allText = string.Join("\n", await Task.WhenAll(
                Directory.EnumerateFiles(output, "*", SearchOption.AllDirectories)
                    .Where(path => textExtensions.Contains(Path.GetExtension(path)))
                    .Select(path => File.ReadAllTextAsync(path, cancellationToken))));
            TestAssertions.AssertNoSensitiveContent(allText);

            foreach (var file in Directory.EnumerateFiles(output, "*.html", SearchOption.AllDirectories))
            {
                var relative = Path.GetRelativePath(output, file).Replace('\\', '/');
                // The standalone /webgpu/ prototype is a full-viewport canvas,
                // not a site page with the shared header/footer shell.
                if (relative == "webgpu/index.html") continue;
                var html = await File.ReadAllTextAsync(file, cancellationToken);
                AssertAccessible(relative, html);
            }

            var writtenSet = written.ToHashSet(StringComparer.Ordinal);
            var internalLinks = Regex.Matches(allHtml, "href=\"(/[^\"#]*)\"")
                .Select(match => match.Groups[1].Value)
                .Distinct(StringComparer.Ordinal);

            foreach (var href in internalLinks)
            {
                var pathOnly = href.Split('?', 2)[0].Split('#', 2)[0];
                var relative = pathOnly.Trim('/').Replace('\\', '/');
                if (relative.Length == 0)
                {
                    relative = "index.html";
                }
                else if (pathOnly.EndsWith('/'))
                {
                    relative += "/index.html";
                }

                Assert.True(writtenSet.Contains(relative), $"Broken internal link: {href}");
            }
        }
        finally
        {
            if (Directory.Exists(output))
            {
                Directory.Delete(output, recursive: true);
            }
        }
    }

    private static void AssertAccessible(string relativePath, string html)
    {
        var document = new HtmlParser().ParseDocument(html);

        Assert.True(document.DocumentElement.GetAttribute("lang") == "en", $"{relativePath}: missing lang=en");
        Assert.False(string.IsNullOrWhiteSpace(document.Title), $"{relativePath}: missing title");
        var headings = document.QuerySelectorAll("h1");
        Assert.True(headings.Length == 1, $"{relativePath}: expected one h1, got {headings.Length}");
        Assert.NotNull(document.QuerySelector("a.skip-link[href='#main']"));
        Assert.NotNull(document.QuerySelector("main#main"));
        Assert.NotNull(document.QuerySelector("meta[name='viewport']"));
        Assert.NotNull(document.QuerySelector("nav[aria-label='Primary']"));
        var normalized = relativePath.Replace('\\', '/');
        if (!normalized.EndsWith("9p/index.html", StringComparison.Ordinal)
            && !normalized.EndsWith("dis/index.html", StringComparison.Ordinal)
            && !normalized.EndsWith("vault/index.html", StringComparison.Ordinal)
            && !normalized.EndsWith("euro-social/index.html", StringComparison.Ordinal)
            && !normalized.EndsWith("webgpu-scene/index.html", StringComparison.Ordinal))
        {
            Assert.DoesNotContain("blazor.web.js", html, StringComparison.Ordinal);
        }

        foreach (var anchor in document.QuerySelectorAll("a"))
        {
            var hasText = !string.IsNullOrWhiteSpace(anchor.TextContent);
            var hasLabel = !string.IsNullOrWhiteSpace(anchor.GetAttribute("aria-label"));
            Assert.True(hasText || hasLabel, $"{relativePath}: link without accessible text");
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

        builder.Services.AddRazorComponents().AddInteractiveWebAssemblyComponents();
        builder.Services.AddHttpContextAccessor();
        builder.Services.AddSingleton<IResume>(TestData.Resume());
        builder.Services.AddSingleton(TestData.GitHub());
        builder.Services.AddSingleton(NuGetDataLoader.Load(Path.Combine(root, "data", "nuget.tab")));
        builder.Services.AddSingleton(NinePSnapshot.LoadFromFiles(Path.Combine(root, "data")));

        var app = builder.Build();
        app.UseStaticFiles();
        app.UseAntiforgery();
        app.MapRazorComponents<App>()
            .AddInteractiveWebAssemblyRenderMode()
            .AddAdditionalAssemblies(typeof(OnlineResume.Client._Imports).Assembly);
        app.MapGet("/api/resume.json", (IResume resume) => Results.Json(resume));
        return app;
    }

    private static string RepoRoot() =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));
}

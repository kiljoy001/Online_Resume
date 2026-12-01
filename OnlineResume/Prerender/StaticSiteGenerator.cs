using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using OnlineResume.Interfaces;

namespace OnlineResume.Prerender;

public static class StaticSiteGenerator
{
    public static async Task<IReadOnlyList<string>> GenerateAsync(
        WebApplication app,
        string outputDirectory,
        string? baseUrl = null,
        CancellationToken cancellationToken = default)
    {
        var resume = app.Services.GetRequiredService<IResume>();
        var routes = BuildRoutes(resume);
        var written = new List<string>();
        var fullOutput = Path.GetFullPath(outputDirectory);
        var contentRoot = Path.GetFullPath(app.Environment.ContentRootPath);

        if (fullOutput == contentRoot
            || fullOutput == Path.GetPathRoot(fullOutput)
            || contentRoot.StartsWith(fullOutput + Path.DirectorySeparatorChar, StringComparison.Ordinal))
        {
            throw new InvalidOperationException(
                $"Refusing to prerender into {fullOutput}; choose a dedicated output directory such as dist.");
        }

        if (Directory.Exists(outputDirectory))
        {
            Directory.Delete(outputDirectory, recursive: true);
        }

        Directory.CreateDirectory(outputDirectory);

        app.Urls.Add("http://127.0.0.1:0");
        var started = false;

        try
        {
            await app.StartAsync(cancellationToken);
            started = true;

            var server = app.Services.GetRequiredService<IServer>();
            var address = server.Features.Get<IServerAddressesFeature>()?.Addresses.FirstOrDefault()
                ?? throw new InvalidOperationException("The web server did not publish an address.");

            using var client = new HttpClient
            {
                BaseAddress = new Uri(address.TrimEnd('/') + "/")
            };

            foreach (var (route, relativePath) in routes)
            {
                using var response = await client.GetAsync(route, cancellationToken);
                response.EnsureSuccessStatusCode();

                var target = Path.Combine(outputDirectory, relativePath.Replace('/', Path.DirectorySeparatorChar));
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                await File.WriteAllBytesAsync(target, await response.Content.ReadAsByteArrayAsync(cancellationToken), cancellationToken);
                written.Add(relativePath);
            }

            var webRoot = new[]
            {
                app.Environment.WebRootPath,
                Path.Combine(app.Environment.ContentRootPath, "wwwroot"),
                Path.Combine(AppContext.BaseDirectory, "wwwroot")
            }.FirstOrDefault(candidate =>
                !string.IsNullOrWhiteSpace(candidate)
                && Directory.Exists(candidate)
                && File.Exists(Path.Combine(candidate, "site.css")));

            if (!string.IsNullOrWhiteSpace(webRoot) && Directory.Exists(webRoot))
            {
                foreach (var source in Directory.EnumerateFiles(webRoot, "*", SearchOption.AllDirectories))
                {
                    var relative = Path.GetRelativePath(webRoot, source).Replace(Path.DirectorySeparatorChar, '/');
                    if (relative.StartsWith("_framework/", StringComparison.Ordinal)
                        || relative.EndsWith(".gz", StringComparison.OrdinalIgnoreCase)
                        || relative.EndsWith(".br", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }

                    var target = Path.Combine(outputDirectory, relative.Replace('/', Path.DirectorySeparatorChar));
                    Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                    File.Copy(source, target, overwrite: true);
                    written.Add(relative);
                }
            }

            await File.WriteAllTextAsync(
                Path.Combine(outputDirectory, "robots.txt"),
                baseUrl is null
                    ? "User-agent: *\nAllow: /\n"
                    : $"User-agent: *\nAllow: /\nSitemap: {baseUrl.TrimEnd('/')}/sitemap.xml\n",
                cancellationToken);
            written.Add("robots.txt");

            if (!string.IsNullOrWhiteSpace(baseUrl))
            {
                var sitemap = BuildSitemap(baseUrl, routes);
                await File.WriteAllTextAsync(Path.Combine(outputDirectory, "sitemap.xml"), sitemap, cancellationToken);
                written.Add("sitemap.xml");
            }

            return written;
        }
        finally
        {
            if (started)
            {
                await app.StopAsync(cancellationToken);
            }
        }
    }

    private static List<(string Route, string Path)> BuildRoutes(IResume resume)
    {
        var routes = new List<(string Route, string Path)>
        {
            ("/", "index.html"),
            ("/projects", "projects/index.html"),
            ("/github", "github/index.html"),
            ("/not-found", "404.html"),
            ("/api/resume.json", "api/resume.json")
        };

        routes.AddRange(resume.Projects.Select(project =>
            ($"/projects/{project.Slug}", $"projects/{project.Slug}/index.html")));

        return routes;
    }

    private static string BuildSitemap(string baseUrl, IEnumerable<(string Route, string Path)> routes)
    {
        var root = baseUrl.TrimEnd('/');
        var entries = routes
            .Where(route => !route.Route.StartsWith("/api/", StringComparison.Ordinal) && route.Route != "/not-found")
            .Select(route => $"  <url><loc>{root}{route.Route}</loc></url>");

        return $"""
            <?xml version="1.0" encoding="utf-8"?>
            <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
            {string.Join('\n', entries)}
            </urlset>
            """;
    }
}

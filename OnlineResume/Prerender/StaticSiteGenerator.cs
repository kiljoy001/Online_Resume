using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using Microsoft.Extensions.DependencyInjection;
using OnlineResume.Content;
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

            var resourceCollections = new HashSet<string>(StringComparer.Ordinal);
            foreach (var (route, relativePath) in routes)
            {
                using var response = await client.GetAsync(route, cancellationToken);
                response.EnsureSuccessStatusCode();

                var payload = await response.Content.ReadAsByteArrayAsync(cancellationToken);
                var target = Path.Combine(outputDirectory, relativePath.Replace('/', Path.DirectorySeparatorChar));
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                await File.WriteAllBytesAsync(target, payload, cancellationToken);
                written.Add(relativePath);

                if (relativePath.EndsWith(".html", StringComparison.OrdinalIgnoreCase))
                {
                    foreach (var path in FindResourceCollectionPaths(Encoding.UTF8.GetString(payload)))
                    {
                        resourceCollections.Add(path);
                    }
                }
            }

            await CaptureResourceCollectionsAsync(
                client,
                outputDirectory,
                resourceCollections,
                written,
                cancellationToken);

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

            foreach (var assetRoot in CandidateAssetRoots())
            {
                if (!Directory.Exists(assetRoot))
                {
                    continue;
                }

                foreach (var source in Directory.EnumerateFiles(assetRoot, "*", SearchOption.AllDirectories))
                {
                    var relative = Path.GetRelativePath(assetRoot, source).Replace(Path.DirectorySeparatorChar, '/');
                    // The project's wwwroot is authoritative.  Older build/publish
                    // trees are fallbacks for assets it does not contain; they must
                    // not overwrite the files just copied from wwwroot.
                    if (written.Contains(relative))
                    {
                        continue;
                    }
                    var target = Path.Combine(outputDirectory, relative.Replace('/', Path.DirectorySeparatorChar));
                    Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                    File.Copy(source, target, overwrite: true);
                    written.Add(relative);
                }
            }

            var dataFile = ResumeDataPath.Resolve(app.Environment.ContentRootPath);
            var dataDirectory = Path.GetDirectoryName(dataFile);
            if (dataDirectory is not null)
            {
                foreach (var file in Directory.EnumerateFiles(dataDirectory, "*.tab").Concat(
                    Directory.Exists(Path.Combine(dataDirectory, "github-summary.json"))
                        ? [Path.Combine(dataDirectory, "github-summary.json")]
                        : Array.Empty<string>()))
                {
                    var target = Path.Combine(outputDirectory, "data", Path.GetFileName(file));
                    Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                    File.Copy(file, target, overwrite: true);
                    written.Add("data/" + Path.GetFileName(file));
                }
            }

            if (dataDirectory is not null)
            {
                var summary = Path.Combine(dataDirectory, "github-summary.json");
                if (File.Exists(summary))
                {
                    var target = Path.Combine(outputDirectory, "data", "github-summary.json");
                    Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                    File.Copy(summary, target, overwrite: true);
                    written.Add("data/github-summary.json");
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

    internal static async Task CaptureResourceCollectionsAsync(
        HttpClient client,
        string outputDirectory,
        IReadOnlyCollection<string> discovered,
        List<string> written,
        CancellationToken cancellationToken)
    {
        byte[]? fallback = null;
        if (await TryGetAsync(client, "_framework/resource-collection.js", cancellationToken) is { } generic)
        {
            fallback = generic;
            await WriteAssetAsync(outputDirectory, "_framework/resource-collection.js", generic, written);
        }

        foreach (var relative in discovered)
        {
            var payload = await TryGetAsync(client, relative, cancellationToken) ?? fallback;
            if (payload is not null)
            {
                await WriteAssetAsync(outputDirectory, relative, payload, written);
            }
        }
    }

    private static async Task<byte[]?> TryGetAsync(
        HttpClient client,
        string relative,
        CancellationToken cancellationToken)
    {
        using var response = await client.GetAsync(relative.TrimStart('/'), cancellationToken);
        return response.IsSuccessStatusCode
            ? await response.Content.ReadAsByteArrayAsync(cancellationToken)
            : null;
    }

    private static async Task WriteAssetAsync(
        string outputDirectory,
        string relative,
        byte[] payload,
        List<string> written)
    {
        var target = Path.Combine(outputDirectory, relative.Replace('/', Path.DirectorySeparatorChar));
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        await File.WriteAllBytesAsync(target, payload, CancellationToken.None);
        if (!written.Contains(relative))
        {
            written.Add(relative);
        }
    }

    internal static IEnumerable<string> FindResourceCollectionPaths(string html)
    {
        var found = new HashSet<string>(StringComparer.Ordinal);
        var scanned = new HashSet<string>(StringComparer.Ordinal);
        Scan(html, depth: 3);
        return found;

        void Scan(string text, int depth)
        {
            if (depth < 0 || !scanned.Add(text))
            {
                return;
            }

            foreach (Match match in Regex.Matches(text, @"_framework/resource-collection\.[A-Za-z0-9_-]+\.js"))
            {
                found.Add(match.Value);
            }

            foreach (Match match in Regex.Matches(text, @"[A-Za-z0-9+/]{16,}={0,2}"))
            {
                try
                {
                    var decoded = Encoding.UTF8.GetString(Convert.FromBase64String(match.Value));
                    Scan(decoded, depth - 1);
                }
                catch (FormatException)
                {
                    // Not base64; keep scanning the next candidate.
                }
            }
        }
    }

    private static IEnumerable<string> CandidateAssetRoots()
    {
        yield return Path.Combine(AppContext.BaseDirectory, "wwwroot");
        yield return Path.Combine(AppContext.BaseDirectory, "publish", "wwwroot");

        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "OnlineResume.sln")))
        {
            directory = directory.Parent;
        }

        if (directory is not null)
        {
            yield return Path.Combine(directory.FullName, "OnlineResume", "bin", "Release", "net10.0", "publish", "wwwroot");
            var client = Path.Combine(directory.FullName, "OnlineResume.Client", "bin", "Release", "net10.0");
            yield return Path.Combine(client, "wwwroot");
            yield return Path.Combine(client, "browser-wasm", "publish", "wwwroot");
            yield return Path.Combine(client, "publish", "wwwroot");
        }
    }

    private static List<(string Route, string Path)> BuildRoutes(IResume resume)
    {
        var routes = new List<(string Route, string Path)>
        {
            ("/", "index.html"),
            ("/projects", "projects/index.html"),
            ("/github", "github/index.html"),
            ("/9p", "9p/index.html"),
            ("/dis", "dis/index.html"),
            ("/vault", "vault/index.html"),
            ("/vault/c", "vault/c/index.html"),
            ("/webgpu-scene", "webgpu-scene/index.html"),
            ("/euro-social", "euro-social/index.html"),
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

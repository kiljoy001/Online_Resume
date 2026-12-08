using Microsoft.AspNetCore.Components.WebAssembly.Server;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using OnlineResume.Components;
using OnlineResume.Content;
using OnlineResume.GitHub;
using OnlineResume.Interfaces;
using OnlineResume.Models;
using OnlineResume.NineP;
using OnlineResume.NuGet;
using OnlineResume.Prerender;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddRazorComponents().AddInteractiveWebAssemblyComponents();
builder.Services.AddHttpContextAccessor();
var startupDataPath = ResumeDataPath.Resolve(builder.Environment.ContentRootPath);
var startupDataDirectory = Path.GetDirectoryName(startupDataPath)
    ?? throw new InvalidOperationException($"No data directory for {startupDataPath}.");
var startupSnapshot = await NinePSnapshot.LoadAsync(NinePTreeBuilder.BuildFromFiles(startupDataDirectory));
builder.Services.AddSingleton(startupSnapshot);
builder.Services.AddSingleton<IResume>(startupSnapshot.Resume);
builder.Services.AddSingleton(startupSnapshot.GitHub);
builder.Services.AddSingleton(startupSnapshot.NuGet);

var app = builder.Build();

app.UseStaticFiles();
app.MapStaticAssets();
app.UseAntiforgery();
app.MapRazorComponents<App>()
    .AddInteractiveWebAssemblyRenderMode()
    .AddAdditionalAssemblies(typeof(OnlineResume.Client._Imports).Assembly);
app.MapGet("/api/resume.json", (IResume resume) => Results.Json(resume));
app.MapGet("/api/vault/llm-manifest", async (CancellationToken ct) =>
{
    var rpcBase = (Environment.GetEnvironmentVariable("VAULT_9MINT_RPC")
        ?? "http://127.0.0.1:26657").TrimEnd('/');
    var defaultManifest = new
    {
        source = "default",
        height = 0L,
        modelId = "HuggingFaceTB/SmolLM2-135M-Instruct",
        dtypeWebGpu = "q4f16",
        dtypeWasm = "q4",
        transformersUrl = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1",
        webTorrentUrl = "https://esm.sh/webtorrent@2.5.10/dist/webtorrent.min.js",
        magnetUri = Environment.GetEnvironmentVariable("VAULT_LLM_MAGNET") ?? "",
        trackers = new[]
        {
            "wss://tracker.openwebtorrent.com",
            "wss://tracker.webtorrent.dev",
            "wss://tracker.btorrent.xyz"
        },
        webSeeds = new[]
        {
            "https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct/resolve/main/"
        },
        sha256 = new Dictionary<string, string>()
    };

    try
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromMilliseconds(500) };
        var url = $"{rpcBase}/abci_query?path=%22/vault/llm-manifest%22";
        using var resp = await http.GetAsync(url, ct);
        if (resp.IsSuccessStatusCode)
        {
            var body = await resp.Content.ReadAsStringAsync(ct);
            using var doc = System.Text.Json.JsonDocument.Parse(body);
            if (doc.RootElement.TryGetProperty("result", out var res)
                && res.TryGetProperty("response", out var abci)
                && abci.TryGetProperty("value", out var valEl)
                && valEl.ValueKind == System.Text.Json.JsonValueKind.String)
            {
                var b64 = valEl.GetString();
                if (!string.IsNullOrWhiteSpace(b64))
                {
                    var raw = System.Text.Encoding.UTF8.GetString(Convert.FromBase64String(b64));
                    var parsed = System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, object>>(raw);
                    if (parsed is not null)
                    {
                        parsed["source"] = "9mint";
                        if (abci.TryGetProperty("height", out var hEl)
                            && long.TryParse(hEl.GetString(), out var h))
                        {
                            parsed["height"] = h;
                        }
                        return Results.Json(parsed);
                    }
                }
            }
        }
    }
    catch
    {
        // 9mint node not reachable locally; fall back to default manifest.
    }

    return Results.Json(defaultManifest);
});

if (args.Contains("--refresh-github", StringComparer.Ordinal))
{
    var resume = app.Services.GetRequiredService<IResume>();
    var user = GetOption(args, "--github-user")
        ?? builder.Configuration["GitHub:User"]
        ?? resume.GitHubUser
        ?? "kiljoy001";
    var llmBase = GetOption(args, "--llm-base")
        ?? builder.Configuration["GitHub:LlmBase"]
        ?? "http://localhost:8080";
    var model = GetOption(args, "--model") ?? builder.Configuration["GitHub:Model"];
    var apiBase = GetOption(args, "--api-base")
        ?? builder.Configuration["GitHub:ApiBase"]
        ?? "https://api.github.com";
    var contextWindow = GetIntOption(
        args,
        "--context-window",
        builder.Configuration.GetValue<int?>("GitHub:ContextWindow") ?? 32768);
    var maxRepos = GetIntOption(
        args,
        "--max-repos",
        builder.Configuration.GetValue<int?>("GitHub:MaxRepos") ?? 0);
    var dataPath = GitHubDataPath.Resolve(builder.Environment.ContentRootPath);
    var existing = GitHubDataLoader.LoadIfExists(dataPath);
    var options = new GitHubOptions
    {
        User = user,
        ApiBase = apiBase,
        LlmBase = llmBase,
        Model = model,
        ContextWindow = contextWindow,
        MaxRepos = maxRepos,
        GitHubToken = Environment.GetEnvironmentVariable("GITHUB_TOKEN")
    };

    using var githubHttp = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
    using var llmHttp = new HttpClient { Timeout = TimeSpan.FromSeconds(180) };
    var service = new GitHubRefreshService(
        new GitHubClient(githubHttp, options),
        new ImpactSummarizer(llmHttp, options),
        options);

    try
    {
        var data = await service.BuildAsync(existing);
        var changed = await GitHubDataWriter.WriteIfChangedAsync(dataPath, data);
        Console.WriteLine(changed
            ? $"Updated {dataPath} with {data.Repositories.Count} public repositories."
            : $"No changes for {dataPath}.");
        Console.WriteLine("Review: git diff -- data/github.tab");
        return;
    }
    catch (Exception error) when (error is GitHubRefreshException or SensitiveContentException or HttpRequestException)
    {
        Console.Error.WriteLine(error.Message);
        Environment.Exit(1);
    }
}

if (args.Contains("--refresh-nuget", StringComparer.Ordinal))
{
    var dataPath = NuGetDataPath.Resolve(builder.Environment.ContentRootPath);
    var existing = NuGetDataLoader.LoadIfExists(dataPath);

    using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
    var service = new NuGetRefreshService(new NuGetClient(http));

    try
    {
        var data = await service.BuildAsync(existing, DateOnly.FromDateTime(DateTime.UtcNow));
        var changed = await NuGetDataWriter.WriteIfChangedAsync(dataPath, data);
        Console.WriteLine(changed
            ? $"Updated {dataPath} with {data.SearchPackages} search-listed packages."
            : $"No changes for {dataPath}.");
        Console.WriteLine("Review: git diff -- data/nuget.tab");
        return;
    }
    catch (Exception error) when (error is NuGetRefreshException or HttpRequestException)
    {
        Console.Error.WriteLine(error.Message);
        Environment.Exit(1);
    }
}

if (args.Contains("--refresh-github-summary", StringComparer.Ordinal))
{
    var dataPath = GitHubDataPath.Resolve(builder.Environment.ContentRootPath);
    var existing = GitHubDataLoader.LoadIfExists(dataPath)
        ?? throw new InvalidOperationException($"No GitHub snapshot at {dataPath}.");
    var options = new GitHubOptions
    {
        User = builder.Configuration["GitHub:User"] ?? existing.User,
        ApiBase = builder.Configuration["GitHub:ApiBase"] ?? "https://api.github.com",
        LlmBase = builder.Configuration["GitHub:LlmBase"] ?? "http://localhost:8080",
        Model = builder.Configuration["GitHub:Model"],
        ContextWindow = builder.Configuration.GetValue<int?>("GitHub:ContextWindow") ?? existing.ContextWindow,
        GitHubToken = Environment.GetEnvironmentVariable("GITHUB_TOKEN")
    };
    using var githubHttp = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
    using var llmHttp = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
    var summarizer = new ImpactSummarizer(llmHttp, options);
    var model = string.IsNullOrWhiteSpace(options.Model)
        ? await summarizer.DiscoverModelAsync()
        : options.Model;
    var service = new GitHubSummaryRefreshService(new GitHubClient(githubHttp, options), summarizer, options);
    var summary = await service.BuildAsync(existing, model);
    var summaryPath = Path.Combine(Path.GetDirectoryName(dataPath)!, "github-summary.json");
    await GitHubSummaryRefreshService.WriteAsync(summaryPath, summary);
    Console.WriteLine($"Wrote {summaryPath} with {summary.Projects.Count} project directions.");
    return;
}

var prerenderIndex = Array.IndexOf(args, "--prerender");
if (prerenderIndex >= 0)
{
    if (prerenderIndex + 1 >= args.Length || string.IsNullOrWhiteSpace(args[prerenderIndex + 1]))
    {
        Console.Error.WriteLine("usage: OnlineResume --prerender <output-directory>");
        Environment.Exit(2);
    }

    var outputDirectory = ResolveOutputDirectory(args[prerenderIndex + 1], builder.Environment.ContentRootPath);
    var baseUrl = Environment.GetEnvironmentVariable("SITE_BASE_URL")
        ?? builder.Configuration["Site:BaseUrl"];
    var written = await StaticSiteGenerator.GenerateAsync(app, outputDirectory, baseUrl);
    Console.WriteLine($"Wrote {written.Count} files to {Path.GetFullPath(outputDirectory)}");
    return;
}

app.Run();

static string ResolveOutputDirectory(string path, string contentRoot)
{
    if (Path.IsPathRooted(path))
    {
        return Path.GetFullPath(path);
    }

    var directory = new DirectoryInfo(contentRoot);
    while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "OnlineResume.sln")))
    {
        directory = directory.Parent;
    }

    return Path.GetFullPath(Path.Combine(directory?.FullName ?? contentRoot, path));
}

static string? GetOption(string[] arguments, string name)
{
    var index = Array.IndexOf(arguments, name);
    return index >= 0 && index + 1 < arguments.Length ? arguments[index + 1] : null;
}

static int GetIntOption(string[] arguments, string name, int fallback)
{
    var value = GetOption(arguments, name);
    if (string.IsNullOrWhiteSpace(value))
    {
        return fallback;
    }

    if (!int.TryParse(value, System.Globalization.NumberStyles.Integer, System.Globalization.CultureInfo.InvariantCulture, out var parsed))
    {
        Console.Error.WriteLine($"{name} must be an integer.");
        Environment.Exit(2);
    }

    return parsed;
}

public partial class Program
{
}

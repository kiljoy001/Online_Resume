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
builder.Services.AddSingleton(_ =>
{
    var dataPath = ResumeDataPath.Resolve(builder.Environment.ContentRootPath);
    var dataDirectory = Path.GetDirectoryName(dataPath)
        ?? throw new InvalidOperationException($"No data directory for {dataPath}.");
    return NinePSnapshot.LoadFromFiles(dataDirectory);
});
builder.Services.AddSingleton<IResume>(services => services.GetRequiredService<NinePSnapshot>().Resume);
builder.Services.AddSingleton(services => services.GetRequiredService<NinePSnapshot>().GitHub);
builder.Services.AddSingleton(services => services.GetRequiredService<NinePSnapshot>().NuGet);

var app = builder.Build();

app.UseStaticFiles();
app.MapStaticAssets();
app.UseAntiforgery();
app.MapRazorComponents<App>()
    .AddInteractiveWebAssemblyRenderMode()
    .AddAdditionalAssemblies(typeof(OnlineResume.Client._Imports).Assembly);
app.MapGet("/api/resume.json", (IResume resume) => Results.Json(resume));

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

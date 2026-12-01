using OnlineResume.Components;
using OnlineResume.Content;
using OnlineResume.Interfaces;
using OnlineResume.Prerender;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddRazorComponents();
builder.Services.AddSingleton<IResume>(_ =>
    ResumeDataLoader.Load(ResumeDataPath.Resolve(builder.Environment.ContentRootPath)));

var app = builder.Build();

app.UseStaticFiles();
app.UseAntiforgery();
app.MapRazorComponents<App>();
app.MapGet("/api/resume.json", (IResume resume) => Results.Json(resume));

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

public partial class Program
{
}

using OnlineResume.Models;

namespace OnlineResume.Content;

public static class GitHubDataLoader
{
    public static GitHubData LoadIfExists(string path) => throw new NotImplementedException();

    public static GitHubData LoadFromText(string text, string sourceName = "<memory>") =>
        throw new NotImplementedException();
}

public static class GitHubDataPath
{
    public static string Resolve(string contentRoot)
    {
        var overridePath = Environment.GetEnvironmentVariable("GITHUB_DATA");
        if (!string.IsNullOrWhiteSpace(overridePath))
        {
            return overridePath;
        }

        var candidates = new[]
        {
            Path.Combine(contentRoot, "data", "github.tab"),
            Path.Combine(AppContext.BaseDirectory, "data", "github.tab"),
            Path.Combine(Directory.GetCurrentDirectory(), "data", "github.tab")
        };

        return candidates.FirstOrDefault(File.Exists) ?? candidates[0];
    }
}

namespace OnlineResume.Content;

public static class GitHubDataPath
{
    public static string Resolve(string contentRoot)
    {
        var overridePath = Environment.GetEnvironmentVariable("GITHUB_DATA");
        if (!string.IsNullOrWhiteSpace(overridePath))
        {
            return overridePath;
        }

        return ResumeDataPath.ResolveFromRoot(contentRoot, "github.tab");
    }
}

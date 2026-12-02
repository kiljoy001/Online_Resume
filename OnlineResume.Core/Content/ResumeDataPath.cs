namespace OnlineResume.Content;

public static class ResumeDataPath
{
    public static string Resolve(string contentRoot)
    {
        var overridePath = Environment.GetEnvironmentVariable("RESUME_DATA");
        if (!string.IsNullOrWhiteSpace(overridePath))
        {
            return overridePath;
        }

        return ResolveFromRoot(contentRoot, "resume.tab");
    }

    internal static string ResolveFromRoot(string contentRoot, string fileName)
    {
        var directory = new DirectoryInfo(contentRoot);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName, "OnlineResume.sln")))
        {
            directory = directory.Parent;
        }

        var root = directory?.FullName ?? contentRoot;
        var candidates = new[]
        {
            Path.Combine(root, "data", fileName),
            Path.Combine(contentRoot, "data", fileName),
            Path.Combine(AppContext.BaseDirectory, "data", fileName),
            Path.Combine(Directory.GetCurrentDirectory(), "data", fileName)
        };

        return candidates.FirstOrDefault(File.Exists) ?? candidates[0];
    }
}

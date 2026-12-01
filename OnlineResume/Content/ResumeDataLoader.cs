using OnlineResume.Interfaces;

namespace OnlineResume.Content;

public static class ResumeDataLoader
{
    public static IResume Load(string path) => throw new NotImplementedException();

    public static IResume LoadFromText(string text, string sourceName = "<memory>") =>
        throw new NotImplementedException();
}

public static class ResumeDataPath
{
    public static string Resolve(string contentRoot)
    {
        var overridePath = Environment.GetEnvironmentVariable("RESUME_DATA");
        if (!string.IsNullOrWhiteSpace(overridePath))
        {
            return overridePath;
        }

        var candidates = new[]
        {
            Path.Combine(contentRoot, "data", "resume.tab"),
            Path.Combine(AppContext.BaseDirectory, "data", "resume.tab"),
            Path.Combine(Directory.GetCurrentDirectory(), "data", "resume.tab")
        };

        return candidates.FirstOrDefault(File.Exists) ?? candidates[0];
    }
}

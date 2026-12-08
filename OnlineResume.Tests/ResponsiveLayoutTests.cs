namespace OnlineResume.Tests;

public sealed class ResponsiveLayoutTests
{
    private static string RepoRoot =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));

    [Fact]
    public void ResumeAndPlaygroundHaveDesktopGridsWithMobileFallbacks()
    {
        var css = File.ReadAllText(Path.Combine(RepoRoot, "OnlineResume", "wwwroot", "site.css"));

        Assert.Contains(".resume-page {", css, StringComparison.Ordinal);
        Assert.Contains("grid-template-areas:", css, StringComparison.Ordinal);
        Assert.Contains("\"identity summary\"", css, StringComparison.Ordinal);
        Assert.Contains("\"projects projects\"", css, StringComparison.Ordinal);
        Assert.Contains("max-width: 767px", css, StringComparison.Ordinal);
        Assert.Contains("grid-template-columns: minmax(0, 1fr) minmax(0, 1.8fr);", css, StringComparison.Ordinal);
        Assert.Contains("main:has(.resume-page)", css, StringComparison.Ordinal);
        Assert.Contains("width: 100%;", css, StringComparison.Ordinal);
    }
}

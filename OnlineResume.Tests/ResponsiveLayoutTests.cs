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
        Assert.Contains("grid-template-columns: minmax(0, 55fr) minmax(0, 45fr);", css, StringComparison.Ordinal);
        Assert.Contains("width: min(1400px, calc(100vw - 3rem));", css, StringComparison.Ordinal);
    }
}

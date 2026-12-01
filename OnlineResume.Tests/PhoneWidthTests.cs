namespace OnlineResume.Tests;

public sealed class PhoneWidthTests
{
    private static string RepoRoot =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));

    [Fact]
    public void AppDeclaresAMobileViewport()
    {
        var app = File.ReadAllText(Path.Combine(RepoRoot, "OnlineResume", "Components", "App.razor"));

        Assert.Contains("name=\"viewport\"", app);
        Assert.Contains("width=device-width", app);
        Assert.Contains("initial-scale=1.0", app);
    }

    [Fact]
    public void CssHasAPhoneWidthBreakpointAndWrapping()
    {
        var css = File.ReadAllText(Path.Combine(RepoRoot, "OnlineResume", "wwwroot", "site.css"));

        Assert.Contains("@media (max-width: 40rem)", css);
        Assert.Contains("width: min(100% - 1.25rem, 72rem)", css);
        Assert.Contains("overflow-wrap: anywhere", css);
    }
}

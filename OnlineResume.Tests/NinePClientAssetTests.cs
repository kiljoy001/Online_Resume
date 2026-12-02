namespace OnlineResume.Tests;

public sealed class NinePClientAssetTests
{
    private static string RepoRoot =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));

    [Fact]
    public void CompiledInteropModuleExposesTheTypedEntryPoints()
    {
        var path = Path.Combine(RepoRoot, "OnlineResume", "wwwroot", "js", "interop.js");
        Assert.True(File.Exists(path), "Run (cd web && npm run build:ts) before testing.");

        var text = File.ReadAllText(path);
        Assert.Contains("createInspector", text);
        Assert.Contains("pushMessage", text);
        Assert.Contains("createGraph", text);
        Assert.Contains("createTerminal", text);
        Assert.Contains("animateRead", text);
    }
}

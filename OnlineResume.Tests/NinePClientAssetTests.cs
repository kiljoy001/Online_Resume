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
        Assert.Contains("setCurrentPath", text);

        var graph = File.ReadAllText(Path.Combine(RepoRoot, "OnlineResume", "wwwroot", "js", "graph.js"));
        Assert.Contains("aria-expanded", graph, StringComparison.Ordinal);
        Assert.Contains("data-graph-row", graph, StringComparison.Ordinal);
        Assert.Contains("scrollIntoView", graph, StringComparison.Ordinal);

        var playground = File.ReadAllText(Path.Combine(
            RepoRoot, "OnlineResume.Client", "Components", "NinePPlayground.razor"));
        Assert.Contains("NinePBreadcrumb", playground, StringComparison.Ordinal);
        Assert.Contains("<span class=\"prompt\">% </span>", playground, StringComparison.Ordinal);
        Assert.Contains("terminal-live", playground, StringComparison.Ordinal);
        Assert.Contains("terminal-input", playground, StringComparison.Ordinal);
        Assert.DoesNotContain("case \"ls\":", playground, StringComparison.Ordinal);
        Assert.DoesNotContain("case \"cat\":", playground, StringComparison.Ordinal);
        Assert.DoesNotContain("case \"walk\":", playground, StringComparison.Ordinal);
        Assert.DoesNotContain("case \"stat\":", playground, StringComparison.Ordinal);
        Assert.DoesNotContain("unknown command:", playground, StringComparison.Ordinal);
        Assert.DoesNotContain("rc-titlebar", playground, StringComparison.Ordinal);
        Assert.DoesNotContain("read-only-badge", playground, StringComparison.Ordinal);

        var page = File.ReadAllText(Path.Combine(RepoRoot, "OnlineResume", "Components", "Pages", "NinePPage.razor"));
        Assert.Contains("any Twrite returns", page, StringComparison.Ordinal);
        Assert.Contains("Rerror", page, StringComparison.Ordinal);

        var css = File.ReadAllText(Path.Combine(RepoRoot, "OnlineResume", "wwwroot", "site.css"));
        Assert.Contains(".tree-panel", css, StringComparison.Ordinal);
        Assert.Contains(".terminal-pane", css, StringComparison.Ordinal);
        Assert.Contains(".tree-scroll", css, StringComparison.Ordinal);
        Assert.Contains(".block-cursor", css, StringComparison.Ordinal);
        Assert.Contains("--term-bg: #ffffff", css, StringComparison.Ordinal);

        var wada = File.ReadAllText(Path.Combine(RepoRoot, "OnlineResume", "wwwroot", "css", "wada-themes.css"));
        Assert.Contains("--window-border-active:", wada, StringComparison.Ordinal);
        Assert.Contains("--on-accent:", wada, StringComparison.Ordinal);
        Assert.Contains("--on-tile:", wada, StringComparison.Ordinal);
        Assert.Contains("--accent-text:", wada, StringComparison.Ordinal);
        Assert.Contains("--mark:", wada, StringComparison.Ordinal);
    }
}

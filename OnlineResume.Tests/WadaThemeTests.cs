using System.Globalization;
using System.Text.Json;

namespace OnlineResume.Tests;

public sealed class WadaThemeTests
{
    private static string RepoRoot =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));

    [Fact]
    public void Wada122PassesAaAndIsTheDefault()
    {
        var config = File.ReadAllText(Path.Combine(RepoRoot, "data", "wada.conf"));
        var start = config.IndexOf("theme \"Wada 122\"", StringComparison.Ordinal);
        Assert.True(start >= 0);
        var block = config[start..Math.Min(config.Length, start + 220)];

        Assert.Contains("bg        5C0818", block);
        Assert.Contains("fg        FFFFFF", block);
        Assert.True(Contrast("FFFFFF", "5C0818") >= 4.5);

        var manifest = JsonDocument.Parse(File.ReadAllText(
            Path.Combine(RepoRoot, "OnlineResume", "wwwroot", "data", "wada-themes.json")));
        Assert.Equal("122", manifest.RootElement.GetProperty("defaultId").GetString());
        Assert.Contains(
            manifest.RootElement.GetProperty("themes").EnumerateArray(),
            theme => theme.GetProperty("id").GetString() == "122");

        var css = File.ReadAllText(Path.Combine(RepoRoot, "OnlineResume", "wwwroot", "css", "wada-themes.css"));
        Assert.Contains("html[data-wada=\"122\"]", css, StringComparison.Ordinal);
        Assert.Contains("--w-bg: #5c0818", css, StringComparison.Ordinal);
        Assert.Contains("--window-border-active:", css, StringComparison.Ordinal);

        var app = File.ReadAllText(Path.Combine(RepoRoot, "OnlineResume", "Components", "App.razor"));
        Assert.Contains("data-wada=\"@wadaTheme\"", app, StringComparison.Ordinal);
        Assert.Contains("Request.Cookies[\"wada_theme\"]", app, StringComparison.Ordinal);
        Assert.Contains("/css/wada-themes.css", app, StringComparison.Ordinal);
        Assert.Contains("/js/theme.js", app, StringComparison.Ordinal);
    }

    [Fact]
    public void GeneratedThemesExposeResolvedTextTokens()
    {
        var manifest = JsonDocument.Parse(File.ReadAllText(
            Path.Combine(RepoRoot, "OnlineResume", "wwwroot", "data", "wada-themes.json")));
        var themes = manifest.RootElement.GetProperty("themes").EnumerateArray().ToArray();

        Assert.True(themes.Length > 200);

        foreach (var theme in themes)
        {
            var id = theme.GetProperty("id").GetString();
            var colors = theme.GetProperty("colors");
            var text = theme.GetProperty("text");

            Assert.Equal(colors.GetProperty("onAccent").GetString(), text.GetProperty("onAccent").GetString());
            Assert.Equal(colors.GetProperty("onTile").GetString(), text.GetProperty("onTile").GetString());
            Assert.False(string.IsNullOrWhiteSpace(text.GetProperty("accentText").GetString()));
            Assert.False(string.IsNullOrWhiteSpace(text.GetProperty("mark").GetString()));

            var terminal = theme.GetProperty("terminal");
            Assert.True(
                Contrast(terminal.GetProperty("fg").GetString()!, terminal.GetProperty("bg").GetString()!) >= 4.5,
                $"Wada {id} terminal text contrast is below AA");
        }

        var css = File.ReadAllText(Path.Combine(RepoRoot, "OnlineResume", "wwwroot", "css", "wada-themes.css"));
        Assert.Contains("--on-accent:", css, StringComparison.Ordinal);
        Assert.Contains("--on-tile:", css, StringComparison.Ordinal);
        Assert.Contains("--accent-text:", css, StringComparison.Ordinal);
        Assert.Contains("--mark:", css, StringComparison.Ordinal);
    }

    [Fact]
    public void RuntimeHonoursColourSchemeAndReroll()
    {
        var runtime = File.ReadAllText(Path.Combine(RepoRoot, "OnlineResume", "wwwroot", "js", "theme.js"));
        Assert.Contains("prefers-color-scheme", runtime, StringComparison.Ordinal);
        Assert.Contains("data-wada-reroll", runtime, StringComparison.Ordinal);
        Assert.Contains("data-wada-lock", runtime, StringComparison.Ordinal);
        Assert.Contains("wada_theme", runtime, StringComparison.Ordinal);
        Assert.Contains("Max-Age=${COOKIE_MAX_AGE}", runtime, StringComparison.Ordinal);
        Assert.Contains("/data/wada-themes.json", runtime, StringComparison.Ordinal);
        Assert.Contains("data-wada", runtime, StringComparison.Ordinal);
    }

    private static double Contrast(string a, string b)
    {
        var left = Luminance(a);
        var right = Luminance(b);
        return (Math.Max(left, right) + 0.05) / (Math.Min(left, right) + 0.05);
    }

    private static double Luminance(string hex)
    {
        hex = hex.TrimStart('#');
        var values = new[] { 0, 2, 4 }
            .Select(index => int.Parse(hex.AsSpan(index, 2), NumberStyles.HexNumber, CultureInfo.InvariantCulture) / 255.0)
            .Select(value => value <= 0.04045 ? value / 12.92 : Math.Pow((value + 0.055) / 1.055, 2.4))
            .ToArray();
        return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2];
    }
}

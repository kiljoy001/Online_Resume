using System.Text.RegularExpressions;
using Bunit;
using Microsoft.Extensions.DependencyInjection;
using OnlineResume.Components.Pages;
using OnlineResume.Content;
using OnlineResume.Interfaces;
using OnlineResume.Models;

namespace OnlineResume.Tests;

public sealed class NuGetPageTests : BunitContext
{
    private static string DataPath =>
        Path.GetFullPath(Path.Combine(
            AppContext.BaseDirectory,
            "..", "..", "..", "..",
            "data",
            "nuget.tab"));

    private static string PackagePrefix = "https://www.nuget.org/packages/";

    [Fact]
    public void RendersHeadlineGroupsDatesAndEveryPackageLink()
    {
        Services.AddSingleton<IResume>(TestData.Resume());
        Services.AddSingleton(GitHubData.Empty);
        Services.AddSingleton(NuGetDataLoader.Load(DataPath));

        var cut = Render<ResumePage>();
        var text = string.Join(" ", cut.FindAll("p").Select(paragraph => paragraph.TextContent));
        text = Regex.Replace(text, @"\s+", " ").Trim();

        Assert.Contains("Published packages", cut.Markup);
        Assert.Contains("18 NuGet packages", text);
        Assert.Contains("16,389 downloads", text);
        Assert.Contains("as of 2026-12-05", text);
        Assert.Contains("NuGet profile lists 27 packages with 17,547 downloads", text);
        Assert.Contains("data-nuget-packages", cut.Markup);
        Assert.Contains("data-nuget-downloads", cut.Markup);
        Assert.Contains("NinePSharp family", cut.Markup);
        Assert.Contains("Dp9ik", cut.Markup);
        Assert.Contains("Plan9.Utf", cut.Markup);
        Assert.Contains("LibTab", cut.Markup);
        Assert.Contains("simple_sia_library", cut.Markup);

        var links = cut.FindAll("a")
            .Select(anchor => anchor.GetAttribute("href"))
            .Where(href => href is not null && href.StartsWith(PackagePrefix, StringComparison.Ordinal))
            .ToArray();

        Assert.Equal(20, links.Length);
        Assert.Contains(PackagePrefix + "NinePSharp", links);
        Assert.Contains(PackagePrefix + "Dp9ik", links);
        Assert.Contains(PackagePrefix + "Plan9.Utf", links);
        Assert.Contains(PackagePrefix + "LibTab", links);
        Assert.Contains(PackagePrefix + "simple_sia_library", links);
        TestAssertions.AssertNoSensitiveContent(cut.Markup);
    }

    [Fact]
    public void EmptySnapshotOmitsTheSection()
    {
        Services.AddSingleton<IResume>(TestData.Resume());
        Services.AddSingleton(GitHubData.Empty);
        Services.AddSingleton(NuGetData.Empty);

        var cut = Render<ResumePage>();

        Assert.DoesNotContain("Published packages", cut.Markup);
    }
}

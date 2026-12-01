using Bunit;
using Microsoft.Extensions.DependencyInjection;
using OnlineResume.Components.Pages;
using OnlineResume.Content;
using OnlineResume.Interfaces;
using OnlineResume.Models;

namespace OnlineResume.Tests;

public sealed class HarveyDevicePageTests : BunitContext
{
    private static string DataPath =>
        Path.GetFullPath(Path.Combine(
            AppContext.BaseDirectory,
            "..", "..", "..", "..",
            "data",
            "resume.tab"));

    public HarveyDevicePageTests()
    {
        Services.AddSingleton<IResume>(ResumeDataLoader.Load(DataPath));
        Services.AddSingleton(GitHubData.Empty);
        Services.AddSingleton(NuGetData.Empty);
    }

    [Fact]
    public void GoyavePageUsesTheMainHarveyLinkAndCorrectSoc()
    {
        var cut = Render<Project>(parameters => parameters
            .Add(component => component.Slug, "harvey-goyave"));

        Assert.Contains("Spreadtrum SC7730 (SC8830 family)", cut.Markup);
        Assert.Contains("https://github.com/kiljoy001/harvey-danger", cut.Markup);
        Assert.DoesNotContain("tree/arm32-port", cut.Markup);
    }

    [Fact]
    public void BorneoPageUsesTheMainHarveyLink()
    {
        var cut = Render<Project>(parameters => parameters
            .Add(component => component.Slug, "harvey-borneo"));

        Assert.Contains("https://github.com/kiljoy001/harvey-danger", cut.Markup);
        Assert.DoesNotContain("tree/arm32-port", cut.Markup);
    }

    [Fact]
    public void Opi3bPageRendersTheArm64HarveyFacts()
    {
        var cut = Render<Project>(parameters => parameters
            .Add(component => component.Slug, "harvey-opi3b"));

        Assert.Contains("Harvey on Orange Pi 3B (RK3566)", cut.Find("h1").TextContent);
        Assert.Contains("https://github.com/kiljoy001/harvey-danger", cut.Markup);
        Assert.Contains("Mali GPU", cut.Markup);
        Assert.Contains("shaded, blended and textured quads", cut.Markup);
        Assert.Contains("off-screen surface", cut.Markup);
        Assert.Contains("VOP2 display controller", cut.Markup);
        Assert.Contains("IOMMU mapping", cut.Markup);
        Assert.Contains("GPU submit ring with fences", cut.Markup);
        Assert.Contains("2026-12-01", cut.Markup);
        Assert.Contains("RK809 PMIC", cut.Markup);
        Assert.Contains("pmicfs", cut.Markup);
        Assert.Contains("vendor source and reverse-engineered firmware", cut.Markup);
        TestAssertions.AssertNoSensitiveContent(cut.Markup);
    }

    [Fact]
    public void ProjectsPageListsAllThreeHarveyDevices()
    {
        var cut = Render<Projects>();

        Assert.Contains("Harvey on Samsung Galaxy Tab E Lite / Tab 3 Lite", cut.Markup);
        Assert.Contains("Harvey on Motorola Moto G Power (2021)", cut.Markup);
        Assert.Contains("Harvey on Orange Pi 3B (RK3566)", cut.Markup);
    }
}

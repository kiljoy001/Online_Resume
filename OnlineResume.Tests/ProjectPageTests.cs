using Bunit;
using Microsoft.Extensions.DependencyInjection;
using OnlineResume.Components.Pages;
using OnlineResume.Interfaces;

namespace OnlineResume.Tests;

public sealed class ProjectPageTests : BunitContext
{
    public ProjectPageTests()
    {
        Services.AddSingleton<IResume>(TestData.Resume());
    }

    [Fact]
    public void RendersTheProjectAndItsRepositoryLink()
    {
        var cut = Render<Project>(parameters => parameters
            .Add(component => component.Slug, "fog"));

        Assert.Contains("Fog", cut.Find("h1").TextContent);
        Assert.Contains("Plan 9 on a resilient cluster", cut.Markup);
        Assert.Contains("https://github.com/kiljoy001/Fog", cut.Markup);
        Assert.Contains("href=\"/projects/\"", cut.Markup);
    }

    [Fact]
    public void HardwareProjectRendersCurrentLimits()
    {
        var cut = Render<Project>(parameters => parameters
            .Add(component => component.Slug, "harvey-goyave"));

        Assert.Contains("Current limits", cut.Markup);
        Assert.Contains("not a complete port", cut.Markup);
    }

    [Fact]
    public void UnknownSlugRendersNotFound()
    {
        var cut = Render<Project>(parameters => parameters
            .Add(component => component.Slug, "does-not-exist"));

        Assert.Contains("Not found", cut.Markup);
    }

    [Fact]
    public void ContainsNoPhoneNumberOrStreetAddress()
    {
        var cut = Render<Project>(parameters => parameters
            .Add(component => component.Slug, "harvey-borneo"));

        TestAssertions.AssertNoSensitiveContent(cut.Markup);
    }
}

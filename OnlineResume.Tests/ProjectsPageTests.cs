using Bunit;
using Microsoft.Extensions.DependencyInjection;
using OnlineResume.Components.Pages;
using OnlineResume.Interfaces;

namespace OnlineResume.Tests;

public sealed class ProjectsPageTests : BunitContext
{
    public ProjectsPageTests()
    {
        Services.AddSingleton<IResume>(TestData.Resume());
    }

    [Fact]
    public void RendersBothProjectGroups()
    {
        var cut = Render<Projects>();

        Assert.Contains("Software", cut.Markup);
        Assert.Contains("Hardware bring-up", cut.Markup);
    }

    [Fact]
    public void RendersEveryProjectAndRepositoryLink()
    {
        var cut = Render<Projects>();

        Assert.Contains("Fog", cut.Markup);
        Assert.Contains("Harvey on Samsung Galaxy Tab E Lite / Tab 3 Lite", cut.Markup);
        Assert.Contains("Harvey on Motorola Moto G Power (2021)", cut.Markup);
        Assert.Contains("https://github.com/kiljoy001/Fog", cut.Markup);
    }

    [Fact]
    public void SaysHowTheProjectsWereBuiltAndChecked()
    {
        var cut = Render<Projects>();

        Assert.Contains("built with AI coding agents", cut.Markup);
        Assert.Contains("those are what checked the agents", cut.Markup);
    }

    [Fact]
    public void LinksToTheGitHubActivityPage()
    {
        var cut = Render<Projects>();

        Assert.Contains("href=\"/github/\"", cut.Markup);
    }

    [Fact]
    public void ContainsNoPhoneNumberOrStreetAddress()
    {
        var cut = Render<Projects>();

        TestAssertions.AssertNoSensitiveContent(cut.Markup);
    }
}

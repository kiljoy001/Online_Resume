using Bunit;
using Microsoft.Extensions.DependencyInjection;
using OnlineResume.Components.Pages;
using OnlineResume.Interfaces;

namespace OnlineResume.Tests;

public sealed class ResumePageTests : BunitContext
{
    public ResumePageTests()
    {
        Services.AddSingleton<IResume>(TestData.Resume());
    }

    [Fact]
    public void RendersNameHeadlineAndSummary()
    {
        var cut = Render<ResumePage>();

        Assert.Contains("Scott", cut.Find("h1").TextContent);
        Assert.Contains("Guyton", cut.Find("h1").TextContent);
        Assert.Contains("AI-augmented systems architect", cut.Markup);
        Assert.Contains("Experienced technology professional", cut.Markup);
    }

    [Fact]
    public void RendersEveryResumeSection()
    {
        var cut = Render<ResumePage>();

        Assert.Contains("Skills", cut.Markup);
        Assert.Contains("Experience", cut.Markup);
        Assert.Contains("Education", cut.Markup);
        Assert.Contains("Certifications", cut.Markup);
        Assert.Contains("Public GitHub activity", cut.Markup);
    }

    [Fact]
    public void RendersHardwareBringUpProjects()
    {
        var cut = Render<ResumePage>();

        Assert.Contains("Hardware bring-up", cut.Markup);
        Assert.Contains("Harvey on Samsung Galaxy Tab E Lite / Tab 3 Lite", cut.Markup);
        Assert.Contains("Harvey on Motorola Moto G Power (2021)", cut.Markup);
        Assert.Contains("/projects/harvey-goyave/", cut.Markup);
        Assert.Contains("/projects/harvey-borneo/", cut.Markup);
    }

    [Fact]
    public void RendersContactLinksButNoEmailWhenUnset()
    {
        var cut = Render<ResumePage>();

        Assert.Contains("https://github.com/kiljoy001", cut.Markup);
        Assert.Contains("https://www.linkedin.com/in/scottjguyton/", cut.Markup);
        Assert.DoesNotContain("mailto:", cut.Markup);
    }

    [Fact]
    public void ContainsNoPhoneNumberOrStreetAddress()
    {
        var cut = Render<ResumePage>();

        TestAssertions.AssertNoSensitiveContent(cut.Markup);
    }
}

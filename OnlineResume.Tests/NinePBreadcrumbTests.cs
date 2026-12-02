using Bunit;
using Microsoft.AspNetCore.Components;
using OnlineResume.Client.Components;

namespace OnlineResume.Tests;

public sealed class NinePBreadcrumbTests : BunitContext
{
    [Fact]
    public void RendersClickableSegmentsWithTheCurrentPathMarked()
    {
        var selected = new List<string>();
        var cut = Render<NinePBreadcrumb>(parameters => parameters
            .Add(component => component.CurrentPath, "/resume/projects/fog")
            .Add(component => component.Navigate, EventCallback.Factory.Create<string>(this, selected.Add)));

        var crumbs = cut.FindAll(".crumb");
        Assert.Equal(["resume", "projects", "fog"], crumbs.Select(crumb => crumb.TextContent.Trim()));
        Assert.Equal("page", cut.Find(".crumb.current").GetAttribute("aria-current"));

        crumbs[1].Click();
        Assert.Equal("/resume/projects", selected[^1]);
    }

    [Fact]
    public void UpMovesToTheParentAndStopsAtTheTreeRoot()
    {
        var selected = new List<string>();
        var cut = Render<NinePBreadcrumb>(parameters => parameters
            .Add(component => component.CurrentPath, "/resume/projects/fog")
            .Add(component => component.Navigate, EventCallback.Factory.Create<string>(this, selected.Add)));

        cut.Find(".crumb-up").Click();
        Assert.Equal("/resume/projects", selected[^1]);

        var root = Render<NinePBreadcrumb>(parameters => parameters
            .Add(component => component.CurrentPath, "/resume")
            .Add(component => component.Navigate, EventCallback.Factory.Create<string>(this, selected.Add)));
        root.Find(".crumb-up").Click();
        Assert.Equal("/resume", selected[^1]);
    }
}

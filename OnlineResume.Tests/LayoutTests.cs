using Bunit;
using Microsoft.AspNetCore.Components;
using OnlineResume.Components.Layout;

namespace OnlineResume.Tests;

public sealed class LayoutTests : BunitContext
{
    [Fact]
    public void MainLayoutHasSkipLinkHeaderMainAndFooter()
    {
        var cut = Render<MainLayout>(parameters => parameters
            .Add(layout => layout.Body, (RenderFragment)(builder =>
            {
                builder.OpenElement(0, "p");
                builder.AddContent(1, "Body");
                builder.CloseElement();
            })));

        Assert.Contains("Skip to content", cut.Markup);
        Assert.Contains("id=\"main\"", cut.Markup);
        Assert.Contains("body", cut.Markup.ToLowerInvariant());
        Assert.NotNull(cut.Find("header"));
        Assert.NotNull(cut.Find("footer"));
    }

    [Fact]
    public void PrimaryNavigationHasResumeProjectsGitHubAndNineP()
    {
        var cut = Render<SiteHeader>();

        Assert.Contains("href=\"/\"", cut.Markup);
        Assert.Contains("href=\"/projects/\"", cut.Markup);
        Assert.Contains("href=\"/github/\"", cut.Markup);
        Assert.Contains("href=\"/9p/\"", cut.Markup);
        Assert.Contains("href=\"/dis/\"", cut.Markup);
    }
}

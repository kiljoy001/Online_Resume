using Bunit;
using Microsoft.Extensions.DependencyInjection;
using OnlineResume.Components.Pages;
using OnlineResume.Interfaces;
using OnlineResume.Models;

namespace OnlineResume.Tests;

public sealed class SnapshotTests : BunitContext
{
    public SnapshotTests()
    {
        Services.AddSingleton<IResume>(TestData.Resume());
        Services.AddSingleton(TestData.GitHub());
        Services.AddSingleton(NuGetData.Empty);
    }

    [Fact]
    public void ResumePageSnapshot() =>
        AssertSnapshot("resume-page.html", Render<ResumePage>());

    [Fact]
    public void ProjectsPageSnapshot() =>
        AssertSnapshot("projects-page.html", Render<Projects>());

    [Fact]
    public void ProjectPageSnapshot() =>
        AssertSnapshot("project-fog.html", Render<Project>(parameters => parameters
            .Add(component => component.Slug, "fog")));

    [Fact]
    public void GitHubPageSnapshot() =>
        AssertSnapshot("github-page.html", Render<GitHubActivity>());

    private static void AssertSnapshot<TComponent>(string name, IRenderedComponent<TComponent> cut)
        where TComponent : Microsoft.AspNetCore.Components.IComponent
    {
        var path = SnapshotPath(name);

        if (Environment.GetEnvironmentVariable("UPDATE_SNAPSHOTS") == "1")
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, cut.Markup);
            return;
        }

        Assert.True(File.Exists(path), $"Snapshot not found: {path}. Run with UPDATE_SNAPSHOTS=1.");
        cut.MarkupMatches(File.ReadAllText(path));
    }

    private static string SnapshotPath(string name) =>
        Path.GetFullPath(Path.Combine(
            AppContext.BaseDirectory,
            "..", "..", "..", "..",
            "OnlineResume.Tests",
            "Snapshots",
            name));
}

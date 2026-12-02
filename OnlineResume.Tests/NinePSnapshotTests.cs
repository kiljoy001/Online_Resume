using System.Text.Json;
using Bunit;
using Microsoft.Extensions.DependencyInjection;
using OnlineResume.Components.Pages;
using OnlineResume.Content;
using OnlineResume.Interfaces;
using OnlineResume.Models;
using OnlineResume.NineP;

namespace OnlineResume.Tests;

public sealed class NinePSnapshotTests
{
    private static string DataDirectory =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "data"));

    [Fact]
    public void ReadingTheTreeBackProducesTheSameModels()
    {
        var resume = ResumeDataLoader.Load(Path.Combine(DataDirectory, "resume.tab"));
        var github = GitHubDataLoader.LoadIfExists(Path.Combine(DataDirectory, "github.tab"));
        var nuget = NuGetDataLoader.LoadIfExists(Path.Combine(DataDirectory, "nuget.tab"));
        var snapshot = NinePSnapshot.LoadFromFiles(DataDirectory);

        Assert.Equal(JsonSerializer.Serialize(resume), JsonSerializer.Serialize(snapshot.Resume));
        Assert.Equal(JsonSerializer.Serialize(github), JsonSerializer.Serialize(snapshot.GitHub));
        Assert.Equal(JsonSerializer.Serialize(nuget), JsonSerializer.Serialize(snapshot.NuGet));
    }

    [Fact]
    public void ResumePageMarkupIsIdenticalFromTabAnd9P()
    {
        var resume = ResumeDataLoader.Load(Path.Combine(DataDirectory, "resume.tab"));
        var github = GitHubDataLoader.LoadIfExists(Path.Combine(DataDirectory, "github.tab"));
        var nuget = NuGetDataLoader.LoadIfExists(Path.Combine(DataDirectory, "nuget.tab"));
        var snapshot = NinePSnapshot.LoadFromFiles(DataDirectory);

        Assert.Equal(RenderResume(resume, github, nuget), RenderResume(snapshot.Resume, snapshot.GitHub, snapshot.NuGet));
        Assert.Equal(RenderProjects(resume), RenderProjects(snapshot.Resume));
        Assert.Equal(RenderGitHub(github), RenderGitHub(snapshot.GitHub));
    }

    private static string RenderResume(IResume resume, GitHubData github, NuGetData nuget)
    {
        using var context = new BunitContext();
        context.Services.AddSingleton(resume);
        context.Services.AddSingleton(github);
        context.Services.AddSingleton(nuget);
        return context.Render<ResumePage>().Markup;
    }

    private static string RenderProjects(IResume resume)
    {
        using var context = new BunitContext();
        context.Services.AddSingleton(resume);
        return context.Render<Projects>().Markup;
    }

    private static string RenderGitHub(GitHubData github)
    {
        using var context = new BunitContext();
        context.Services.AddSingleton<IResume>(TestData.Resume());
        context.Services.AddSingleton(github);
        return context.Render<GitHubActivity>().Markup;
    }
}

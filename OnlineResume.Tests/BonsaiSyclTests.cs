using Bunit;
using Microsoft.Extensions.DependencyInjection;
using OnlineResume.Components.Pages;
using OnlineResume.Content;
using OnlineResume.Interfaces;

namespace OnlineResume.Tests;

public sealed class BonsaiSyclTests : BunitContext
{
    private static readonly string[] PullRequests = ["#326", "#265", "#294", "#248", "#235", "#327", "#328"];

    private static string DataPath =>
        Path.GetFullPath(Path.Combine(
            AppContext.BaseDirectory,
            "..", "..", "..", "..",
            "data",
            "resume.tab"));

    [Fact]
    public void DataRecordsAllMergedAndOpenPrs()
    {
        var project = ResumeDataLoader.Load(DataPath).Projects.Single(item => item.Slug == "bonsai-sycl");

        Assert.Equal("https://github.com/PrismML-Eng/llama.cpp", project.RepositoryUrl);
        Assert.Equal(PullRequests, project.Links.Select(link => link.Label.Split(' ')[0]).ToArray());
        Assert.Equal(7, project.Links.Count);
        Assert.All(project.Links, link =>
            Assert.StartsWith("https://github.com/PrismML-Eng/llama.cpp/pull/", link.Url, StringComparison.Ordinal));
        Assert.Contains(project.Links, link => link.Label.Contains("#326 merged 2026-11-24", StringComparison.Ordinal));
        Assert.Contains(project.Links, link => link.Label.Contains("#265 merged 2026-10-05", StringComparison.Ordinal));
        Assert.Contains(project.Links, link => link.Label.Contains("#294 merged 2026-10-02", StringComparison.Ordinal));
        Assert.Contains(project.Links, link => link.Label.Contains("#248 merged 2026-09-25", StringComparison.Ordinal));
        Assert.Contains(project.Links, link => link.Label.Contains("#235 merged 2026-09-24", StringComparison.Ordinal));
        Assert.Contains(project.Links, link => link.Label.Contains("#327 open, in review", StringComparison.Ordinal));
        Assert.Contains(project.Links, link => link.Label.Contains("#328 open, in review", StringComparison.Ordinal));

        var text = string.Join(" ", project.Paragraphs.Concat(project.Highlights));
        Assert.Contains("5 merged PRs", text, StringComparison.Ordinal);
        Assert.Contains("Ternary Bonsai 2.5 27B on 2026-11-24", text, StringComparison.Ordinal);
        Assert.Contains("#235 is the original SYCL support", text, StringComparison.Ordinal);
        Assert.Contains("not merged upstream", text, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Intel Arc Pro B50 (16 GB)", text, StringComparison.Ordinal);
        Assert.Contains("200k-token context", text, StringComparison.Ordinal);
        Assert.Contains("420 tokens/s", text, StringComparison.Ordinal);
        Assert.Contains("oneAPI 2026.2", text, StringComparison.Ordinal);
    }

    [Fact]
    public void ProjectPageRendersEveryPrLinkAndDate()
    {
        Services.AddSingleton<IResume>(ResumeDataLoader.Load(DataPath));

        var cut = Render<Project>(parameters => parameters
            .Add(component => component.Slug, "bonsai-sycl"));

        foreach (var number in PullRequests)
        {
            var id = number.TrimStart('#');
            Assert.Contains(number, cut.Markup);
            Assert.Contains($"https://github.com/PrismML-Eng/llama.cpp/pull/{id}", cut.Markup);
        }

        Assert.Contains("2026-11-24", cut.Markup);
        Assert.Contains("2026-10-05", cut.Markup);
        Assert.Contains("2026-10-02", cut.Markup);
        Assert.Contains("2026-09-25", cut.Markup);
        Assert.Contains("2026-09-24", cut.Markup);
        Assert.Contains("open, in review", cut.Markup);
        Assert.Contains("not merged upstream", cut.Markup);
        Assert.Contains("Current limits", cut.Markup);
        TestAssertions.AssertNoSensitiveContent(cut.Markup);
    }

    [Fact]
    public void ProjectsPageListsTheContribution()
    {
        Services.AddSingleton<IResume>(ResumeDataLoader.Load(DataPath));

        var cut = Render<Projects>();

        Assert.Contains("SYCL work on Ternary Bonsai", cut.Markup);
        Assert.Contains("https://github.com/PrismML-Eng/llama.cpp", cut.Markup);
    }
}

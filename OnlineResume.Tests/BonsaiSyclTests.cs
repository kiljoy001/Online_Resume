using Bunit;
using Microsoft.Extensions.DependencyInjection;
using OnlineResume.Components.Pages;
using OnlineResume.Content;
using OnlineResume.Interfaces;

namespace OnlineResume.Tests;

public sealed class BonsaiSyclTests : BunitContext
{
    private static string DataPath =>
        Path.GetFullPath(Path.Combine(
            AppContext.BaseDirectory,
            "..", "..", "..", "..",
            "data",
            "resume.tab"));

    [Fact]
    public void DataRecordsTheUpstreamContributionAndForkOnlyWork()
    {
        var resume = ResumeDataLoader.Load(DataPath);
        var project = resume.Projects.Single(item => item.Slug == "bonsai-sycl");
        var text = string.Join(" ", project.Paragraphs.Concat(project.Highlights));

        Assert.Equal("SYCL work on Ternary Bonsai", project.Name);
        Assert.Equal("https://github.com/PrismML-Eng/llama.cpp/pull/326", project.RepositoryUrl);
        Assert.Contains("PR #326", text, StringComparison.Ordinal);
        Assert.Contains("merged on 2026-11-24", text, StringComparison.Ordinal);
        Assert.Contains("+82/-30", text, StringComparison.Ordinal);
        Assert.Contains("not merged upstream", text, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("PQ2_0/PTQ1_0", text, StringComparison.Ordinal);
        Assert.Contains("Intel Arc Pro B50 (16 GB)", text, StringComparison.Ordinal);
        Assert.Contains("200k-token context", text, StringComparison.Ordinal);
        Assert.Contains("420 tokens/s", text, StringComparison.Ordinal);
        Assert.Contains("oneAPI 2026.2", text, StringComparison.Ordinal);
        Assert.DoesNotContain("made SYCL support", text, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void ProjectPageRendersThePrLinkAndMergeDate()
    {
        Services.AddSingleton<IResume>(ResumeDataLoader.Load(DataPath));

        var cut = Render<Project>(parameters => parameters
            .Add(component => component.Slug, "bonsai-sycl"));

        Assert.Contains("https://github.com/PrismML-Eng/llama.cpp/pull/326", cut.Markup);
        Assert.Contains("2026-11-24", cut.Markup);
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
        Assert.Contains("https://github.com/PrismML-Eng/llama.cpp/pull/326", cut.Markup);
    }
}

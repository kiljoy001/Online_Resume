using OnlineResume.NineP;

namespace OnlineResume.Tests;

public sealed class ResumePathTests
{
    [Theory]
    [InlineData("/resume", "name", "/resume/name")]
    [InlineData("/resume/projects", "fog", "/resume/projects/fog")]
    [InlineData("/resume/projects", "/resume/name", "/resume/name")]
    [InlineData("/resume", "/projects", "/resume/projects")]
    [InlineData("/resume/projects/fog", "../9mint", "/resume/projects/9mint")]
    [InlineData("/resume/projects", "..", "/resume")]
    [InlineData("/resume", "..", "/resume")]
    [InlineData("/resume/projects", "./fog/", "/resume/projects/fog")]
    public void ResolvesAbsoluteRelativeAndParentPaths(string current, string argument, string expected)
    {
        Assert.Equal(expected, ResumePath.Resolve(current, argument));
    }

    [Theory]
    [InlineData("/resume", "/resume")]
    [InlineData("/resume/projects", "/resume")]
    [InlineData("/resume/projects/fog", "/resume/projects")]
    public void ParentStopsAtTheTreeRoot(string path, string expected)
    {
        Assert.Equal(expected, ResumePath.Parent(path));
    }

    [Fact]
    public void SegmentsBuildAClickableBreadcrumb()
    {
        var segments = ResumePath.Segments("/resume/projects/fog");

        Assert.Equal(
            [("resume", "/resume"), ("projects", "/resume/projects"), ("fog", "/resume/projects/fog")],
            segments);
    }
}

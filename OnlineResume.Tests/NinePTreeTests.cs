using OnlineResume.Content;
using OnlineResume.NineP;

namespace OnlineResume.Tests;

public sealed class NinePTreeTests
{
    private static string DataDirectory =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "data"));

    [Fact]
    public void BuildsTheResumeProfileTreeFromTabFiles()
    {
        var tree = NinePTreeBuilder.BuildFromFiles(DataDirectory);
        var resume = ResumeDataLoader.Load(Path.Combine(DataDirectory, "resume.tab"));

        Assert.Equal("Scott J. Guyton", Text(tree, "/resume/name"));
        Assert.Equal("Scott", Text(tree, "/resume/profile/first_name"));
        Assert.Equal(string.Join("\n\n", resume.Paragraphs), Text(tree, "/resume/summary"));
        Assert.Contains("Renton, Washington", Text(tree, "/resume/contact"));
        Assert.Contains("scott@rentonsoftworks.com", Text(tree, "/resume/contact"));
        Assert.Contains("https://github.com/kiljoy001", Text(tree, "/resume/contact"));
        Assert.Contains("https://www.linkedin.com/in/scottjguyton/", Text(tree, "/resume/contact"));
        TestAssertions.AssertNoSensitiveContent(Text(tree, "/resume/contact"));
    }

    [Theory]
    [InlineData(8181)]
    [InlineData(8182)]
    [InlineData(100_000)]
    public async Task ReadsAFileLargerThanOneMessage(int length)
    {
        var data = Enumerable.Range(0, length).Select(i => (byte)(i % 251)).ToArray();
        NinePNode Node(string path, string name, bool directory, byte[] bytes) => new()
        {
            Path = path,
            Name = name,
            IsDirectory = directory,
            Mode = directory ? 0x8000016Du : 0x124u,
            QidPath = NinePNode.PathHash(path),
            QidType = (byte)(directory ? 0x80 : 0),
            MTime = DateTimeOffset.UnixEpoch,
            Data = bytes
        };
        var root = Node("/resume", "resume", true, []);
        var file = Node("/resume/big", "big", false, data);
        root.Children.Add(file);
        var tree = new NinePTree(root, new() { ["/resume"] = root, ["/resume/big"] = file });

        await using var session = await NinePClientSession.StartAsync(tree, TestContext.Current.CancellationToken);

        Assert.Equal(data, await session.ReadBytesAsync("/resume/big", TestContext.Current.CancellationToken));
    }

    [Fact]
    public void MapsSkillsExperienceEducationAndCertifications()
    {
        var tree = NinePTreeBuilder.BuildFromFiles(DataDirectory);
        var resume = ResumeDataLoader.Load(Path.Combine(DataDirectory, "resume.tab"));

        for (var index = 0; index < resume.Skills.Count; index++)
        {
            var path = $"/resume/skills/{index + 1}";
            Assert.Equal(resume.Skills[index].SkillName, Text(tree, path + "/name"));
            Assert.Equal(resume.Skills[index].SkillName, tree.Find(path)?.Label);
            Assert.Equal(string.Join("\n", resume.Skills[index].Details), Text(tree, path + "/items"));
        }

        for (var index = 0; index < resume.Experience.Count; index++)
        {
            var block = resume.Experience[index];
            var path = $"/resume/experience/{index + 1}";
            Assert.Equal(block.Title, Text(tree, path + "/title"));
            Assert.Equal(block.Subtitle, Text(tree, path + "/org"));
            Assert.Equal(string.IsNullOrWhiteSpace(block.Subtitle) ? block.Title : block.Subtitle, tree.Find(path)?.Label);
            Assert.Contains(block.StartDate, Text(tree, path + "/dates"));
            Assert.Contains(block.EndDate, Text(tree, path + "/dates"));
            foreach (var highlight in block.Highlights)
            {
                Assert.Contains(highlight, Text(tree, path + "/text"));
            }
        }

        for (var index = 0; index < resume.Education.Count; index++)
        {
            var block = resume.Education[index];
            var path = $"/resume/education/{index + 1}";
            Assert.Equal(block.Title, Text(tree, path + "/institution"));
            Assert.Equal(block.Subtitle, Text(tree, path + "/credential"));
            Assert.Equal(block.Title, tree.Find(path)?.Label);
        }

        for (var index = 0; index < resume.Certifications.Count; index++)
        {
            var cert = resume.Certifications[index];
            var path = $"/resume/certifications/{index + 1}";
            Assert.Equal(cert.Name, Text(tree, path + "/name"));
            Assert.Equal(cert.Name, tree.Find(path)?.Label);
            Assert.Equal(cert.CredentialId, Text(tree, path + "/id"));
        }
    }

    [Fact]
    public void MapsProjectsLinksCalloutsAndLimitations()
    {
        var tree = NinePTreeBuilder.BuildFromFiles(DataDirectory);
        var resume = ResumeDataLoader.Load(Path.Combine(DataDirectory, "resume.tab"));

        foreach (var project in resume.Projects)
        {
            var path = $"/resume/projects/{project.Slug}";
            Assert.Equal(project.Name, Text(tree, path + "/name"));
            Assert.Equal(project.Name, tree.Find(path)?.Label);
            Assert.Equal(project.Tagline, Text(tree, path + "/tagline"));
            Assert.Equal(project.RepositoryUrl, Text(tree, path + "/repo"));
            Assert.Equal(string.Join("\n\n", project.Paragraphs), Text(tree, path + "/paragraph"));
            Assert.Equal(string.Join("\n", project.Highlights), Text(tree, path + "/highlight"));
            for (var index = 0; index < project.Links.Count; index++)
            {
                var link = project.Links[index];
                Assert.Equal($"{link.Label}|{link.Url}", Text(tree, path + $"/link/{index + 1}"));
            }
        }

        Assert.Equal("C++ / SYCL", Text(tree, "/resume/projects/bonsai-sycl/language"));
        Assert.Contains("x86 CPU path", Text(tree, "/resume/projects/bonsai-sycl/callout_title"));
    }

    [Fact]
    public void MapsPackagesAndGitHubSnapshots()
    {
        var tree = NinePTreeBuilder.BuildFromFiles(DataDirectory);
        var nuget = NuGetDataLoader.Load(Path.Combine(DataDirectory, "nuget.tab"));
        var github = GitHubDataLoader.LoadIfExists(Path.Combine(DataDirectory, "github.tab"));

        Assert.Equal(
            $"{nuget.ProfilePackages} NuGet packages, {nuget.HeadlineDownloads} downloads",
            Text(tree, "/resume/packages/headline"));
        Assert.Equal(nuget.AsOf, Text(tree, "/resume/packages/as_of"));

        foreach (var group in nuget.Groups)
        {
            foreach (var package in group.Packages)
            {
                var path = $"/resume/packages/{package.Id}";
                Assert.Equal(package.Id, Text(tree, path + "/package"));
                Assert.Equal(package.Version, Text(tree, path + "/version"));
                Assert.Equal(package.Url, Text(tree, path + "/url"));
                Assert.Equal(package.Group, Text(tree, path + "/group"));
            }
        }

        Assert.Equal(github.Model, Text(tree, "/resume/github/model"));
        foreach (var repository in github.Repositories)
        {
            var parts = repository.Repo.Split('/', 2);
            var path = $"/resume/github/{parts[0]}/{parts[1]}";
            Assert.Equal(repository.Summary, Text(tree, path + "/summary"));
            Assert.Equal(repository.Stars.ToString(), Text(tree, path + "/stars"));
            Assert.Equal(repository.LastPush ?? "", Text(tree, path + "/updated"));
            for (var index = 0; index < repository.Commits.Count; index++)
            {
                Assert.Equal(repository.Commits[index], Text(tree, path + $"/commit/{index + 1}"));
            }
        }
    }

    [Fact]
    public void TreeIsUniqueDeterministicAndReadOnly()
    {
        var first = NinePTreeBuilder.BuildFromFiles(DataDirectory);
        var second = NinePTreeBuilder.BuildFromFiles(DataDirectory);

        Assert.Equal(first.Nodes.Count, second.Nodes.Count);
        Assert.Equal(first.Nodes.Keys.Order(StringComparer.Ordinal), second.Nodes.Keys.Order(StringComparer.Ordinal));

        foreach (var (path, node) in first.Nodes)
        {
            var other = second.Find(path);
            Assert.NotNull(other);
            Assert.Equal(node.QidPath, other.QidPath);
            Assert.Equal(node.Mode, other.Mode);
            Assert.Equal(node.IsDirectory, other.IsDirectory);
            if (!node.IsDirectory)
            {
                Assert.Equal(0x124u, node.Mode);
            }
            else
            {
                Assert.Equal(0x800001EDu, node.Mode);
            }

            if (path != "/resume")
            {
                var parentPath = path[..path.LastIndexOf('/')];
                var parent = first.Find(parentPath);
                Assert.NotNull(parent);
                Assert.Contains(node, parent.Children);
            }
        }

        Assert.NotNull(first.Find("/resume"));
        Assert.Null(first.Find("/resume/nope"));
        Assert.Throws<ArgumentException>(() => first.Find("/resume/../etc/passwd"));
    }

    [Fact]
    public void EveryFilePassesTheSensitiveContentGuard()
    {
        var tree = NinePTreeBuilder.BuildFromFiles(DataDirectory);

        foreach (var node in tree.Nodes.Values.Where(node => !node.IsDirectory))
        {
            TestAssertions.AssertNoSensitiveContent(node.ReadText());
        }
    }

    private static string Text(NinePTree tree, string path)
    {
        var node = tree.Find(path);
        Assert.NotNull(node);
        Assert.False(node.IsDirectory);
        return node.ReadText();
    }
}

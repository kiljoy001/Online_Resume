using OnlineResume.Content;
using OnlineResume.GitHub;

namespace OnlineResume.Tests;

public sealed class GitHubDataLoaderTests
{
    [Fact]
    public void MissingFileReturnsEmptyData()
    {
        var data = GitHubDataLoader.LoadIfExists(Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N") + ".tab"));

        Assert.Empty(data.Repositories);
    }

    [Fact]
    public void SerializedDataRoundTrips()
    {
        var original = TestData.GitHub();
        var text = GitHubDataWriter.Serialize(original);

        var loaded = GitHubDataLoader.LoadFromText(text, "github.tab");

        Assert.Equal(original.User, loaded.User);
        Assert.Equal(original.Model, loaded.Model);
        Assert.Equal(original.ContextWindow, loaded.ContextWindow);
        Assert.Equal(original.PromptVersion, loaded.PromptVersion);
        var repository = Assert.Single(loaded.Repositories);
        Assert.Equal("kiljoy001/Fog", repository.Repo);
        Assert.Equal(12, repository.Stars);
        Assert.Equal(["Add cluster membership", "Fix 9P attach handling"], repository.Commits);
        Assert.Equal(original.Repositories[0].Summary, repository.Summary);
        Assert.Equal(original.Repositories[0].InputHash, repository.InputHash);
    }

    [Fact]
    public void UnknownKeysAreRejected()
    {
        var text = GitHubDataWriter.Serialize(TestData.GitHub())
            .Replace("\tstars=12", "\tstars=12\n\ttypo=value", StringComparison.Ordinal);

        var error = Assert.Throws<TabFormatException>(() => GitHubDataLoader.LoadFromText(text, "github.tab"));

        Assert.Contains("typo", error.Message);
    }

    [Fact]
    public void SensitiveValuesAreRejected()
    {
        var text = GitHubDataWriter.Serialize(TestData.GitHub())
            .Replace("Fog presents a distributed Plan 9-style runtime.", "Call 555-0100.", StringComparison.Ordinal);

        var error = Assert.Throws<TabFormatException>(() => GitHubDataLoader.LoadFromText(text, "github.tab"));

        Assert.Contains("summary", error.Message);
    }
}

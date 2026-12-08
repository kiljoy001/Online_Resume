using OnlineResume.Content;
using OnlineResume.NuGet;

namespace OnlineResume.Tests;

public sealed class NuGetRefreshTests
{
    private static string DataPath =>
        Path.GetFullPath(Path.Combine(
            AppContext.BaseDirectory,
            "..", "..", "..", "..",
            "data",
            "nuget.tab"));

    [Fact]
    public async Task RefreshUpdatesSearchNumbersAndPreservesPackages()
    {
        var existing = NuGetDataLoader.Load(DataPath);
        var handler = new FakeHttpMessageHandler((_, _) =>
            Task.FromResult(FakeHttpMessageHandler.Text(Fixture.Read("nuget-search.json"), mediaType: "application/json")));

        using var http = new HttpClient(handler);
        var result = await new NuGetRefreshService(new NuGetClient(http))
            .BuildAsync(existing, new DateOnly(2026, 12, 1), TestContext.Current.CancellationToken);

        Assert.Equal(18, result.SearchPackages);
        Assert.Equal(16347, result.SearchDownloads);
        Assert.Equal("2026-12-01", result.AsOf);
        Assert.Equal(27, result.ProfilePackages);
        Assert.Equal(17547, result.ProfileDownloads);
        Assert.Equal(20, result.Groups.Sum(group => group.Packages.Count));
    }

    [Fact]
    public async Task WriterIsDeterministicAndSkipsUnchangedContent()
    {
        var path = Path.Combine(Path.GetTempPath(), "nuget-" + Guid.NewGuid().ToString("N") + ".tab");
        var data = NuGetDataLoader.Load(DataPath);

        try
        {
            var first = await NuGetDataWriter.WriteIfChangedAsync(path, data, TestContext.Current.CancellationToken);
            var firstText = await File.ReadAllTextAsync(path, TestContext.Current.CancellationToken);
            var second = await NuGetDataWriter.WriteIfChangedAsync(path, data, TestContext.Current.CancellationToken);
            var secondText = await File.ReadAllTextAsync(path, TestContext.Current.CancellationToken);

            Assert.True(first);
            Assert.False(second);
            Assert.Equal(firstText, secondText);
        }
        finally
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }
    }
}

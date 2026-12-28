using OnlineResume.Content;
using OnlineResume.NuGet;

namespace OnlineResume.Tests;

public sealed class NuGetDataLoaderTests
{
    private static string DataPath =>
        Path.GetFullPath(Path.Combine(
            AppContext.BaseDirectory,
            "..", "..", "..", "..",
            "data",
            "nuget.tab"));

    [Fact]
    public void CheckedInFallbackLoadsOffline()
    {
        var data = NuGetDataLoader.Load(DataPath);

        Assert.Equal("kiljoy001", data.User);
        Assert.Equal(30, data.ProfilePackages);
        Assert.Equal(23822, data.ProfileDownloads);
        Assert.Equal(21, data.SearchPackages);
        Assert.Equal(22661, data.SearchDownloads);
        Assert.Equal("2026-12-27", data.AsOf);
        Assert.Equal(6, data.Groups.Count);
        Assert.Equal(23, data.Groups.Sum(group => group.Packages.Count));

        var packages = data.Groups.SelectMany(group => group.Packages).ToArray();
        Assert.Contains(packages, package => package.Id == "NinePSharp.Backends.Grpc" && package.Version == "prerelease");
        Assert.Contains(packages, package => package.Id == "simple_sia_library" && package.Downloads == 2200);
        Assert.All(packages, package =>
            Assert.StartsWith("https://www.nuget.org/packages/", package.Url, StringComparison.Ordinal));
    }

    [Fact]
    public void MissingFallbackFileReturnsEmptyData()
    {
        var data = NuGetDataLoader.LoadIfExists(
            Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N") + ".tab"));

        Assert.Empty(data.Groups);
    }

    [Fact]
    public void WriterRoundTrips()
    {
        var original = NuGetDataLoader.Load(DataPath);
        var text = NuGetDataWriter.Serialize(original);

        var loaded = NuGetDataLoader.LoadFromText(text, "nuget.tab");

        Assert.Equal(original.ProfilePackages, loaded.ProfilePackages);
        Assert.Equal(original.ProfileDownloads, loaded.ProfileDownloads);
        Assert.Equal(original.SearchPackages, loaded.SearchPackages);
        Assert.Equal(original.SearchDownloads, loaded.SearchDownloads);
        Assert.Equal(original.AsOf, loaded.AsOf);
        Assert.Equal(
            original.Groups.SelectMany(group => group.Packages).Select(package => package.Id),
            loaded.Groups.SelectMany(group => group.Packages).Select(package => package.Id));
    }

    [Fact]
    public void InvalidPackageIdIsRejected()
    {
        var text = NuGetDataWriter.Serialize(NuGetDataLoader.Load(DataPath))
            .Replace("id=LibTab", "id=<script>", StringComparison.Ordinal);

        var error = Assert.Throws<TabFormatException>(() => NuGetDataLoader.LoadFromText(text, "nuget.tab"));

        Assert.Contains("invalid NuGet package id", error.Message);
    }
}

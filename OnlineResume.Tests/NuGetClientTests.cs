using System.Net;
using OnlineResume.NuGet;

namespace OnlineResume.Tests;

public sealed class NuGetClientTests
{
    [Fact]
    public async Task ReadsTotalsFromTheSearchApi()
    {
        var handler = new FakeHttpMessageHandler((request, _) =>
        {
            Assert.Contains("azuresearch-usnc.nuget.org/query", request.RequestUri!.AbsoluteUri);
            Assert.Contains("owner:kiljoy001", request.RequestUri!.Query);
            Assert.Contains("prerelease=true", request.RequestUri!.Query);
            return Task.FromResult(FakeHttpMessageHandler.Text(Fixture.Read("nuget-search.json"), mediaType: "application/json"));
        });

        using var http = new HttpClient(handler);
        var result = await new NuGetClient(http).FetchAsync(TestContext.Current.CancellationToken);

        Assert.Equal(18, result.TotalHits);
        Assert.Equal(16347, result.TotalDownloads);
    }

    [Fact]
    public async Task NonSuccessStatusIsReported()
    {
        var handler = new FakeHttpMessageHandler((_, _) =>
            Task.FromResult(FakeHttpMessageHandler.Text("unavailable", HttpStatusCode.ServiceUnavailable)));

        using var http = new HttpClient(handler);

        var error = await Assert.ThrowsAsync<NuGetRefreshException>(() =>
            new NuGetClient(http).FetchAsync(TestContext.Current.CancellationToken));

        Assert.Contains("503", error.Message);
    }
}

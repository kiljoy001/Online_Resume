using System.Globalization;
using OnlineResume.Models;

namespace OnlineResume.NuGet;

public sealed class NuGetRefreshService
{
    private readonly NuGetClient _client;

    public NuGetRefreshService(NuGetClient client)
    {
        _client = client;
    }

    public async Task<NuGetData> BuildAsync(
        NuGetData existing,
        DateOnly asOf,
        CancellationToken cancellationToken = default)
    {
        var result = await _client.FetchAsync(cancellationToken);
        existing.SearchPackages = result.TotalHits;
        existing.SearchDownloads = result.TotalDownloads;
        existing.AsOf = asOf.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        return existing;
    }
}

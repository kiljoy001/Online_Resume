using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace OnlineResume.NuGet;

public sealed class NuGetClient
{
    public const string SearchUrl =
        "https://azuresearch-usnc.nuget.org/query?q=owner:kiljoy001&take=100&prerelease=true";

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly HttpClient _http;

    public NuGetClient(HttpClient http)
    {
        _http = http;
    }

    public async Task<NuGetSearchResult> FetchAsync(CancellationToken cancellationToken = default)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, SearchUrl);
        request.Headers.UserAgent.ParseAdd("OnlineResume/1.0");
        request.Headers.Accept.ParseAdd("application/json");

        using var response = await _http.SendAsync(request, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            throw new NuGetRefreshException(
                $"NuGet search API returned {(int)response.StatusCode} {response.ReasonPhrase}.");
        }

        var body = await response.Content.ReadFromJsonAsync<SearchResponse>(JsonOptions, cancellationToken)
            ?? throw new NuGetRefreshException("NuGet search API returned an empty response.");

        return new NuGetSearchResult
        {
            TotalHits = body.TotalHits,
            TotalDownloads = body.Data?.Sum(package => package.TotalDownloads) ?? 0
        };
    }

    private sealed class SearchResponse
    {
        [JsonPropertyName("totalHits")]
        public int TotalHits { get; init; }

        [JsonPropertyName("data")]
        public List<SearchPackage>? Data { get; init; }
    }

    private sealed class SearchPackage
    {
        [JsonPropertyName("totalDownloads")]
        public long TotalDownloads { get; init; }
    }
}

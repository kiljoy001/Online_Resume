namespace OnlineResume.NuGet;

public sealed class NuGetRefreshException : Exception
{
    public NuGetRefreshException(string message) : base(message)
    {
    }

    public NuGetRefreshException(string message, Exception innerException) : base(message, innerException)
    {
    }
}

public sealed class NuGetSearchResult
{
    public int TotalHits { get; init; }
    public long TotalDownloads { get; init; }
}

namespace OnlineResume.GitHub;

public sealed class GitHubRepoFacts
{
    public required string Repo { get; init; }
    public required string Name { get; init; }
    public required string Url { get; init; }
    public string? Description { get; init; }
    public string? Language { get; init; }
    public int Stars { get; init; }
    public string? LastPush { get; init; }
    public List<string> Commits { get; init; } = [];
    public string? ReadmeExcerpt { get; init; }
}

public sealed class LlmModelInfo
{
    public required string Id { get; init; }
}

public sealed class SummaryResult
{
    public required string Summary { get; init; }
    public required string InputHash { get; init; }
    public required string Model { get; init; }
    public int ContextWindow { get; init; }
}

public sealed class GitHubRefreshException : Exception
{
    public GitHubRefreshException(string message) : base(message)
    {
    }

    public GitHubRefreshException(string message, Exception innerException) : base(message, innerException)
    {
    }
}

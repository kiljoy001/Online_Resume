namespace OnlineResume.Models;

public sealed class GitHubSummaryData
{
    public string GeneratedAt { get; set; } = "";
    public string Model { get; set; } = "";
    public List<GitHubProjectDirection> Projects { get; set; } = [];
}

public sealed class GitHubProjectDirection
{
    public string Repo { get; set; } = "";
    public string Summary { get; set; } = "";
    public GitHubLatestCommit? LatestCommit { get; set; }
}

public sealed class GitHubLatestCommit
{
    public string Sha { get; set; } = "";
    public string Direction { get; set; } = "";
}

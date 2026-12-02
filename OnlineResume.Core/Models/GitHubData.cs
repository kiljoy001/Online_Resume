namespace OnlineResume.Models;

public sealed class GitHubData
{
    public string User { get; set; } = "";
    public string Model { get; set; } = "";
    public int ContextWindow { get; set; }
    public int PromptVersion { get; set; }
    public List<GitHubRepository> Repositories { get; set; } = [];

    public static GitHubData Empty => new();
}

public sealed class GitHubRepository
{
    public string Repo { get; set; } = "";
    public string Name { get; set; } = "";
    public string Url { get; set; } = "";
    public string? Description { get; set; }
    public string? Language { get; set; }
    public int Stars { get; set; }
    public string? LastPush { get; set; }
    public List<string> Commits { get; set; } = [];
    public string? ReadmeExcerpt { get; set; }
    public string Summary { get; set; } = "";
    public string InputHash { get; set; } = "";
    public string Model { get; set; } = "";
    public int ContextWindow { get; set; }
}

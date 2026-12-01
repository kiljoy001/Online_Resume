namespace OnlineResume.GitHub;

public sealed class GitHubOptions
{
    public string User { get; init; } = "kiljoy001";
    public string ApiBase { get; init; } = "https://api.github.com";
    public string LlmBase { get; init; } = "http://localhost:8080";
    public string? Model { get; init; }
    public int ContextWindow { get; init; } = 32768;
    public int MaxCommits { get; init; } = 30;
    public int MaxReadmeChars { get; init; } = 4000;
    public int PromptVersion { get; init; } = 1;
    public int MaxRepos { get; init; }
    public string? GitHubToken { get; init; }
}

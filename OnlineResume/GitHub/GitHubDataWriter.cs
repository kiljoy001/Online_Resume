using OnlineResume.Models;

namespace OnlineResume.GitHub;

public static class GitHubDataWriter
{
    public static string Serialize(GitHubData data) => throw new NotImplementedException();

    public static Task WriteAsync(string path, GitHubData data, CancellationToken cancellationToken = default) =>
        throw new NotImplementedException();

    public static Task<bool> WriteIfChangedAsync(string path, GitHubData data, CancellationToken cancellationToken = default) =>
        throw new NotImplementedException();
}

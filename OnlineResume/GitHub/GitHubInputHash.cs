using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace OnlineResume.GitHub;

public static class GitHubInputHash
{
    public static string Compute(GitHubRepoFacts repository, string model, int promptVersion, int contextWindow)
    {
        var payload = new
        {
            repository.Repo,
            repository.Name,
            repository.Url,
            repository.Description,
            repository.Language,
            repository.Stars,
            repository.LastPush,
            repository.Commits,
            repository.ReadmeExcerpt,
            model,
            promptVersion,
            contextWindow
        };

        var json = JsonSerializer.Serialize(payload);
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(json));
        return Convert.ToHexString(hash).ToLowerInvariant();
    }
}

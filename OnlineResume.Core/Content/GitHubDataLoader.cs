using System.Globalization;
using OnlineResume.Content;
using OnlineResume.Models;

namespace OnlineResume.Content;

public static class GitHubDataLoader
{
    private static readonly HashSet<string> RunKeys = ["user", "model", "context_window", "prompt_version"];
    private static readonly HashSet<string> RepoKeys =
    [
        "repo", "name", "url", "description", "language", "stars", "last_push",
        "commit", "readme_excerpt", "summary", "input_hash", "model", "context_window"
    ];

    public static GitHubData LoadIfExists(string path) =>
        File.Exists(path) ? LoadFromText(File.ReadAllText(path), path) : GitHubData.Empty;

    public static GitHubData LoadFromText(string text, string sourceName = "<memory>")
    {
        var records = TabTable.Parse(text, sourceName);
        var runs = records.Where(record => record.Type.Equals("github_run", StringComparison.OrdinalIgnoreCase)).ToArray();
        if (runs.Length != 1)
        {
            throw new TabFormatException(sourceName, 1, "exactly one type=github_run record is required");
        }

        ValidateKeys(runs[0], RunKeys, sourceName);
        var data = new GitHubData
        {
            User = Required(runs[0], "user", sourceName),
            Model = Required(runs[0], "model", sourceName),
            ContextWindow = ParseInt(runs[0], "context_window", 32768, sourceName),
            PromptVersion = ParseInt(runs[0], "prompt_version", 1, sourceName)
        };

        foreach (var record in records.Where(record => record.Type.Equals("github_repo", StringComparison.OrdinalIgnoreCase)))
        {
            ValidateKeys(record, RepoKeys, sourceName);
            var repository = new GitHubRepository
            {
                Repo = Required(record, "repo", sourceName),
                Name = Required(record, "name", sourceName),
                Url = Required(record, "url", sourceName),
                Description = Optional(record, "description"),
                Language = Optional(record, "language"),
                Stars = ParseInt(record, "stars", 0, sourceName),
                LastPush = Optional(record, "last_push"),
                Commits = record.Values("commit").Select(value => value.Trim()).Where(value => value.Length > 0).ToList(),
                ReadmeExcerpt = Optional(record, "readme_excerpt"),
                Summary = Required(record, "summary", sourceName),
                InputHash = Required(record, "input_hash", sourceName),
                Model = Required(record, "model", sourceName),
                ContextWindow = ParseInt(record, "context_window", data.ContextWindow, sourceName)
            };

            if (repository.InputHash.Length != 64)
            {
                throw new TabFormatException(sourceName, record.LineNumber, $"input_hash must be 64 hex characters: {repository.Repo}");
            }

            data.Repositories.Add(repository);
        }

        return data;
    }

    private static void ValidateKeys(TabRecord record, HashSet<string> allowed, string sourceName)
    {
        foreach (var field in record.Fields)
        {
            if (!allowed.Contains(field.Key.ToLowerInvariant()))
            {
                throw new TabFormatException(sourceName, field.LineNumber, $"unknown key for {record.Type}: {field.Key}");
            }

            try
            {
                SensitiveContentGuard.ThrowIfSensitive(field.Value, field.Key, sourceName);
            }
            catch (SensitiveContentException error)
            {
                throw new TabFormatException(sourceName, field.LineNumber, error.Message);
            }
        }
    }

    private static string Required(TabRecord record, string key, string sourceName)
    {
        var value = record.Value(key);
        if (string.IsNullOrWhiteSpace(value))
        {
            throw new TabFormatException(sourceName, record.LineNumber, $"required key is missing or empty: {key}");
        }

        return value.Trim();
    }

    private static string? Optional(TabRecord record, string key)
    {
        var value = record.Value(key);
        return string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    }

    private static int ParseInt(TabRecord record, string key, int fallback, string sourceName)
    {
        var value = record.Value(key);
        if (string.IsNullOrWhiteSpace(value))
        {
            return fallback;
        }

        if (!int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed))
        {
            throw new TabFormatException(sourceName, record.LineNumber, $"{key} must be an integer: {value}");
        }

        return parsed;
    }
}

using System.Globalization;
using System.Text.RegularExpressions;
using OnlineResume.Models;

namespace OnlineResume.Content;

public static partial class NuGetDataLoader
{
    private static readonly HashSet<string> ProfileKeys =
    [
        "user", "profile_packages", "profile_downloads", "search_packages",
        "search_downloads", "as_of"
    ];

    private static readonly HashSet<string> GroupKeys = ["name", "version", "meta", "description"];
    private static readonly HashSet<string> PackageKeys = ["group", "id", "version", "downloads", "note"];

    public static NuGetData Load(string path)
    {
        if (!File.Exists(path))
        {
            throw new FileNotFoundException($"NuGet snapshot not found: {path}", path);
        }

        return LoadFromText(File.ReadAllText(path), path);
    }

    public static NuGetData LoadIfExists(string path) =>
        File.Exists(path) ? Load(path) : NuGetData.Empty;

    public static NuGetData LoadFromText(string text, string sourceName = "<memory>")
    {
        var records = TabTable.Parse(text, sourceName);
        var profile = records.Where(record => record.Type.Equals("nuget_profile", StringComparison.OrdinalIgnoreCase)).ToArray();
        if (profile.Length != 1)
        {
            throw new TabFormatException(sourceName, 1, "exactly one type=nuget_profile record is required");
        }

        ValidateKeys(profile[0], ProfileKeys, sourceName);
        var data = new NuGetData
        {
            User = Required(profile[0], "user", sourceName),
            ProfilePackages = ParseInt(profile[0], "profile_packages", 0, sourceName),
            ProfileDownloads = ParseLong(profile[0], "profile_downloads", 0, sourceName),
            SearchPackages = ParseInt(profile[0], "search_packages", 0, sourceName),
            SearchDownloads = ParseLong(profile[0], "search_downloads", 0, sourceName),
            AsOf = Required(profile[0], "as_of", sourceName)
        };

        foreach (var record in records.Where(record => record.Type.Equals("nuget_group", StringComparison.OrdinalIgnoreCase)))
        {
            ValidateKeys(record, GroupKeys, sourceName);
            data.Groups.Add(new NuGetGroup
            {
                Name = Required(record, "name", sourceName),
                Version = Required(record, "version", sourceName),
                Meta = EmptyToNull(record.Value("meta")),
                Description = Required(record, "description", sourceName)
            });
        }

        var groups = data.Groups.ToDictionary(group => group.Name, StringComparer.Ordinal);
        foreach (var record in records.Where(record => record.Type.Equals("nuget_package", StringComparison.OrdinalIgnoreCase)))
        {
            ValidateKeys(record, PackageKeys, sourceName);
            var groupName = Required(record, "group", sourceName);
            if (!groups.TryGetValue(groupName, out var group))
            {
                throw new TabFormatException(sourceName, record.LineNumber, $"unknown NuGet group: {groupName}");
            }

            var id = Required(record, "id", sourceName);
            if (!PackageIdPattern().IsMatch(id))
            {
                throw new TabFormatException(sourceName, record.LineNumber, $"invalid NuGet package id: {id}");
            }

            group.Packages.Add(new NuGetPackage
            {
                Group = groupName,
                Id = id,
                Version = Required(record, "version", sourceName),
                Downloads = ParseOptionalLong(record, "downloads", sourceName),
                Note = EmptyToNull(record.Value("note"))
            });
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

    private static string? EmptyToNull(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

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

    private static long ParseLong(TabRecord record, string key, long fallback, string sourceName)
    {
        var value = record.Value(key);
        if (string.IsNullOrWhiteSpace(value))
        {
            return fallback;
        }

        if (!long.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed))
        {
            throw new TabFormatException(sourceName, record.LineNumber, $"{key} must be an integer: {value}");
        }

        return parsed;
    }

    private static long? ParseOptionalLong(TabRecord record, string key, string sourceName)
    {
        var value = record.Value(key);
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        if (!long.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed))
        {
            throw new TabFormatException(sourceName, record.LineNumber, $"{key} must be an integer: {value}");
        }

        return parsed;
    }

    [GeneratedRegex("^[A-Za-z0-9._-]+$", RegexOptions.CultureInvariant)]
    private static partial Regex PackageIdPattern();
}

public static class NuGetDataPath
{
    public static string Resolve(string contentRoot) =>
        ResumeDataPath.ResolveFromRoot(contentRoot, "nuget.tab");
}

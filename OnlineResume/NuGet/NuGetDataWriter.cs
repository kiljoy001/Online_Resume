using System.Globalization;
using System.Text;
using OnlineResume.Models;

namespace OnlineResume.NuGet;

public static class NuGetDataWriter
{
    public static string Serialize(NuGetData data)
    {
        var builder = new StringBuilder();
        builder.AppendLine("# Checked-in fallback snapshot; refresh with --refresh-nuget.");
        builder.AppendLine("# Review git diff -- data/nuget.tab before deploying.");
        builder.AppendLine();
        builder.AppendLine("type=nuget_profile");
        Append(builder, "user", data.User);
        Append(builder, "profile_packages", data.ProfilePackages);
        Append(builder, "profile_downloads", data.ProfileDownloads);
        Append(builder, "search_packages", data.SearchPackages);
        Append(builder, "search_downloads", data.SearchDownloads);
        Append(builder, "as_of", data.AsOf);

        foreach (var group in data.Groups)
        {
            builder.AppendLine();
            builder.AppendLine("type=nuget_group");
            Append(builder, "name", group.Name);
            Append(builder, "version", group.Version);
            Append(builder, "meta", group.Meta);
            Append(builder, "description", group.Description);

            foreach (var package in group.Packages)
            {
                builder.AppendLine("type=nuget_package");
                Append(builder, "group", group.Name);
                Append(builder, "id", package.Id);
                Append(builder, "version", package.Version);
                if (package.Downloads is not null)
                {
                    Append(builder, "downloads", package.Downloads.Value);
                }
                Append(builder, "note", package.Note);
            }
        }

        return builder.ToString();
    }

    public static async Task WriteAsync(string path, NuGetData data, CancellationToken cancellationToken = default)
    {
        var text = Serialize(data);
        var directory = Path.GetDirectoryName(Path.GetFullPath(path))!;
        Directory.CreateDirectory(directory);

        var temporary = Path.Combine(directory, "." + Path.GetFileName(path) + "." + Guid.NewGuid().ToString("N") + ".tmp");
        await File.WriteAllTextAsync(temporary, text, cancellationToken);

        try
        {
            File.Move(temporary, path, overwrite: true);
        }
        finally
        {
            if (File.Exists(temporary))
            {
                File.Delete(temporary);
            }
        }
    }

    public static async Task<bool> WriteIfChangedAsync(string path, NuGetData data, CancellationToken cancellationToken = default)
    {
        var text = Serialize(data);
        if (File.Exists(path))
        {
            var existing = await File.ReadAllTextAsync(path, cancellationToken);
            if (string.Equals(existing, text, StringComparison.Ordinal))
            {
                return false;
            }
        }

        await WriteAsync(path, data, cancellationToken);
        return true;
    }

    private static void Append(StringBuilder builder, string key, string? value)
    {
        var normalized = Normalize(value);
        if (normalized is not null)
        {
            builder.Append('\t').Append(key).Append('=').AppendLine(normalized);
        }
    }

    private static void Append(StringBuilder builder, string key, long value) =>
        builder.Append('\t').Append(key).Append('=').Append(value.ToString(CultureInfo.InvariantCulture)).AppendLine();

    private static string? Normalize(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        return value.Replace('\r', ' ')
            .Replace('\n', ' ')
            .Replace('\t', ' ')
            .Trim();
    }
}

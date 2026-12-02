namespace OnlineResume.NineP;

public static class ResumePath
{
    public const string Root = "/resume";

    public static string Resolve(string current, string argument)
    {
        argument = argument.Trim();
        if (argument.Length == 0)
        {
            return Normalize(current);
        }

        if (argument.StartsWith('/'))
        {
            if (argument == Root || argument.StartsWith(Root + "/", StringComparison.Ordinal))
            {
                return Normalize(argument);
            }

            return Normalize(Root + "/" + argument.TrimStart('/'));
        }

        return Normalize(current.TrimEnd('/') + "/" + argument);
    }

    public static string Parent(string path)
    {
        var normalized = Normalize(path);
        if (normalized == Root)
        {
            return Root;
        }

        var separator = normalized.LastIndexOf('/');
        return separator <= 0 ? Root : normalized[..separator];
    }

    public static IReadOnlyList<(string Name, string Path)> Segments(string path)
    {
        var normalized = Normalize(path);
        var segments = new List<(string Name, string Path)>();
        var current = string.Empty;

        foreach (var part in normalized.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            current += "/" + part;
            segments.Add((part, current));
        }

        return segments;
    }

    private static string Normalize(string path)
    {
        var parts = new List<string>();
        foreach (var part in path.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            if (part == ".")
            {
                continue;
            }

            if (part == "..")
            {
                if (parts.Count > 0)
                {
                    parts.RemoveAt(parts.Count - 1);
                }

                continue;
            }

            parts.Add(part);
        }

        var normalized = "/" + string.Join('/', parts);
        return normalized == "/" ? Root : normalized;
    }
}

namespace OnlineResume.Content;

public sealed class TabField
{
    public required string Key { get; init; }
    public required string Value { get; init; }
    public required int LineNumber { get; init; }
}

public sealed class TabRecord
{
    public required string Type { get; init; }
    public required int LineNumber { get; init; }
    public List<TabField> Fields { get; } = [];

    public TabField? Field(string key) =>
        Fields.FirstOrDefault(f => string.Equals(f.Key, key, StringComparison.OrdinalIgnoreCase));

    public string? Value(string key) => Field(key)?.Value;

    public IReadOnlyList<string> Values(string key) =>
        Fields.Where(f => string.Equals(f.Key, key, StringComparison.OrdinalIgnoreCase))
            .Select(f => f.Value)
            .ToArray();
}

public sealed class TabFormatException : Exception
{
    public string SourceName { get; }
    public int LineNumber { get; }

    public TabFormatException(string sourceName, int lineNumber, string message)
        : base($"{sourceName}:{lineNumber}: {message}")
    {
        SourceName = sourceName;
        LineNumber = lineNumber;
    }
}

public static class TabTable
{
    public static IReadOnlyList<TabRecord> ParseFile(string path)
    {
        if (!File.Exists(path))
        {
            throw new FileNotFoundException($"Resume data file not found: {path}", path);
        }

        return Parse(File.ReadAllText(path), path);
    }

    public static IReadOnlyList<TabRecord> Parse(string text, string sourceName = "<memory>")
    {
        var records = new List<TabRecord>();
        TabRecord? current = null;
        var lines = text.Replace("\r\n", "\n", StringComparison.Ordinal)
            .Replace('\r', '\n')
            .Split('\n');

        for (var index = 0; index < lines.Length; index++)
        {
            var line = lines[index];
            var lineNumber = index + 1;

            if (string.IsNullOrWhiteSpace(line))
            {
                continue;
            }

            var trimmedStart = line.TrimStart();
            if (trimmedStart.StartsWith('#'))
            {
                continue;
            }

            if (char.IsWhiteSpace(line[0]))
            {
                if (current is null)
                {
                    throw new TabFormatException(sourceName, lineNumber, "field appears before any type= record");
                }

                var trimmed = line.Trim();
                var equals = trimmed.IndexOf('=');
                if (equals <= 0)
                {
                    throw new TabFormatException(sourceName, lineNumber, "expected key=value in an indented field");
                }

                var key = trimmed[..equals].Trim();
                var value = trimmed[(equals + 1)..].Trim();
                if (key.Length == 0)
                {
                    throw new TabFormatException(sourceName, lineNumber, "field key is empty");
                }

                current.Fields.Add(new TabField
                {
                    Key = key,
                    Value = value,
                    LineNumber = lineNumber
                });
                continue;
            }

            if (!trimmedStart.StartsWith("type=", StringComparison.OrdinalIgnoreCase))
            {
                throw new TabFormatException(sourceName, lineNumber, "top-level lines must start with type=");
            }

            var type = trimmedStart[5..].Trim();
            if (type.Length == 0)
            {
                throw new TabFormatException(sourceName, lineNumber, "type= must have a value");
            }

            current = new TabRecord
            {
                Type = type,
                LineNumber = lineNumber
            };
            records.Add(current);
        }

        return records;
    }
}

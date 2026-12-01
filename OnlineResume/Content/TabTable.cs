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

    public string? Value(string key) =>
        Fields.FirstOrDefault(f => string.Equals(f.Key, key, StringComparison.OrdinalIgnoreCase))?.Value;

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
    public static IReadOnlyList<TabRecord> ParseFile(string path) =>
        throw new NotImplementedException();

    public static IReadOnlyList<TabRecord> Parse(string text, string sourceName = "<memory>") =>
        throw new NotImplementedException();
}

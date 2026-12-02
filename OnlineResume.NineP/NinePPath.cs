namespace OnlineResume.NineP;

public static class NinePPath
{
    public static string Normalize(string path)
    {
        if (string.IsNullOrWhiteSpace(path))
        {
            return "/";
        }

        var normalized = "/" + string.Join(
            "/",
            path.Split('/', StringSplitOptions.RemoveEmptyEntries)
                .Where(segment => segment != "."));

        var segments = normalized.Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Any(segment => segment == ".."))
        {
            throw new ArgumentException("9P paths cannot contain '..'.", nameof(path));
        }

        return normalized.Length == 0 ? "/" : normalized;
    }

    public static string Join(string parent, string name) =>
        Normalize(parent.TrimEnd('/') + "/" + name);
}

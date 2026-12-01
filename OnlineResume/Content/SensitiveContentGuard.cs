namespace OnlineResume.Content;

public static class SensitiveContentGuard
{
    public static void ThrowIfSensitive(string? text, string field, string sourceName = "<memory>") =>
        throw new NotImplementedException();
}

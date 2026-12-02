using System.Text.RegularExpressions;

namespace OnlineResume.Content;

public sealed class SensitiveContentException : Exception
{
    public string Field { get; }

    public SensitiveContentException(string field, string kind)
        : base($"sensitive content ({kind}) in {field}")
    {
        Field = field;
    }
}

public static partial class SensitiveContentGuard
{
    public static void ThrowIfSensitive(string? text, string field, string sourceName = "<memory>")
    {
        if (string.IsNullOrEmpty(text))
        {
            return;
        }

        if (PhonePattern().IsMatch(text)
            || SeparatedPhonePattern().IsMatch(text)
            || ShortPhonePattern().IsMatch(text))
        {
            throw new SensitiveContentException(field, "phone number");
        }

        if (StreetPattern().IsMatch(text))
        {
            throw new SensitiveContentException(field, "street address");
        }
    }

    [GeneratedRegex(@"(?<!\d)(?:\+?1[\s.-]?)?\(\d{3}\)[\s.-]?\d{3}[\s.-]?\d{4}(?!\d)", RegexOptions.CultureInvariant)]
    private static partial Regex PhonePattern();

    [GeneratedRegex(@"(?<!\d)(?:\+?1[\s.-]?)?\d{3}[\s.-]\d{3}[\s.-]\d{4}(?!\d)", RegexOptions.CultureInvariant)]
    private static partial Regex SeparatedPhonePattern();

    [GeneratedRegex(@"(?<!\d)\d{3}[-.]\d{4}(?!\d)", RegexOptions.CultureInvariant)]
    private static partial Regex ShortPhonePattern();

    [GeneratedRegex(@"\b\d{1,6}\s+[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,3}\s+(Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way|Place|Pl)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex StreetPattern();
}

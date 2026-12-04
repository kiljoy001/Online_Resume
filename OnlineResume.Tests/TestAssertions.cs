using System.Text.RegularExpressions;

namespace OnlineResume.Tests;

public static partial class TestAssertions
{
    public static void AssertNoSensitiveContent(string text)
    {
        Assert.DoesNotMatch(PhonePattern(), text);
        Assert.DoesNotMatch(SeparatedPhonePattern(), text);
        Assert.DoesNotMatch(ShortPhonePattern(), text);
        Assert.DoesNotMatch(StreetPattern(), text);
        var withoutAllowedEmail = text.Replace(
            "mailto:scott@rentonsoftworks.com",
            "",
            StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("mailto:", withoutAllowedEmail, StringComparison.OrdinalIgnoreCase);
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

using OnlineResume.Content;

namespace OnlineResume.Tests;

public sealed class SensitiveContentGuardTests
{
    [Theory]
    [InlineData("sleep 1234567890")]
    [InlineData("issuecomment-1234567890")]
    [InlineData("seed = 1234567890")]
    [InlineData("version 1.2.3.4.5")]
    public void LongNumericIdentifiersAreNotPhoneNumbers(string text)
    {
        SensitiveContentGuard.ThrowIfSensitive(text, "field");
    }

    [Theory]
    [InlineData("(555) 010-0100")]
    [InlineData("555-010-0100")]
    [InlineData("555.010.0100")]
    [InlineData("555-0100")]
    public void FormattedPhoneNumbersAreRejected(string text)
    {
        Assert.Throws<SensitiveContentException>(() =>
            SensitiveContentGuard.ThrowIfSensitive(text, "field"));
    }

    [Fact]
    public void StreetAddressesAreRejected()
    {
        Assert.Throws<SensitiveContentException>(() =>
            SensitiveContentGuard.ThrowIfSensitive("123 Example Street", "field"));
    }
}

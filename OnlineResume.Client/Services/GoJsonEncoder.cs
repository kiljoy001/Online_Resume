using System.Text.Encodings.Web;

namespace OnlineResume.Client.Services;

/// <summary>
/// JSON string escaping compatible with Go's <c>encoding/json</c>.
/// <para>
/// Go's <c>json.Marshal</c> escapes <c>&lt;</c>, <c>&gt;</c>, <c>&amp;</c> and
/// U+2028/U+2029 as <c>\u</c> escapes by default. .NET's
/// <see cref="JavaScriptEncoder.UnsafeRelaxedJsonEscaping"/> leaves them as
/// literal characters, which changes the bytes of a DID document and therefore
/// the SHA-384 digest the <c>did_put</c> signature covers. This encoder matches
/// Go: it escapes only the JSON-required characters plus those five, and leaves
/// other Unicode alone.
/// </para>
/// </summary>
internal sealed class GoJsonEncoder : JavaScriptEncoder
{
    public static readonly GoJsonEncoder Instance = new();

    private const string HexDigits = "0123456789abcdef";

    private GoJsonEncoder()
    {
    }

    public override int MaxOutputCharactersPerInputCharacter => 6;

    public override unsafe int FindFirstCharacterToEncode(char* text, int textLength)
    {
        for (var i = 0; i < textLength; i++)
        {
            if (NeedsEscape(text[i]))
            {
                return i;
            }
        }

        return -1;
    }

    public override bool WillEncode(int unicodeScalar) =>
        unicodeScalar >= 0 && unicodeScalar <= char.MaxValue && NeedsEscape((char)unicodeScalar);

    public override unsafe bool TryEncodeUnicodeScalar(
        int unicodeScalar,
        char* buffer,
        int bufferLength,
        out int numberOfCharactersWritten)
    {
        numberOfCharactersWritten = 0;
        if (unicodeScalar < 0 || unicodeScalar > char.MaxValue)
        {
            return false;
        }

        var value = (char)unicodeScalar;

        switch (value)
        {
            case '"':
                return Write(buffer, bufferLength, "\\\"", out numberOfCharactersWritten);
            case '\\':
                return Write(buffer, bufferLength, "\\\\", out numberOfCharactersWritten);
            case '\n':
                return Write(buffer, bufferLength, "\\n", out numberOfCharactersWritten);
            case '\r':
                return Write(buffer, bufferLength, "\\r", out numberOfCharactersWritten);
            case '\t':
                return Write(buffer, bufferLength, "\\t", out numberOfCharactersWritten);
        }

        if (value < 0x20 || value == '<' || value == '>' || value == '&'
            || value == '\u2028' || value == '\u2029')
        {
            return WriteUnicode(value, buffer, bufferLength, out numberOfCharactersWritten);
        }

        return false;
    }

    private static bool NeedsEscape(char value) =>
        value == '"' || value == '\\' || value < 0x20
        || value == '<' || value == '>' || value == '&'
        || value == '\u2028' || value == '\u2029';

    private static unsafe bool Write(
        char* buffer,
        int bufferLength,
        string text,
        out int written)
    {
        written = 0;
        if (bufferLength < text.Length)
        {
            return false;
        }

        for (var i = 0; i < text.Length; i++)
        {
            buffer[i] = text[i];
        }

        written = text.Length;
        return true;
    }

    private static unsafe bool WriteUnicode(
        char value,
        char* buffer,
        int bufferLength,
        out int written)
    {
        written = 0;
        const int length = 6;
        if (bufferLength < length)
        {
            return false;
        }

        buffer[0] = '\\';
        buffer[1] = 'u';
        buffer[2] = HexDigits[(value >> 12) & 0xF];
        buffer[3] = HexDigits[(value >> 8) & 0xF];
        buffer[4] = HexDigits[(value >> 4) & 0xF];
        buffer[5] = HexDigits[value & 0xF];
        written = length;
        return true;
    }
}

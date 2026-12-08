using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using EuroFactotum.Core.Crypto;
using Org.BouncyCastle.Crypto.Engines;
using Org.BouncyCastle.Crypto.Modes;
using Org.BouncyCastle.Crypto.Parameters;

namespace OnlineResume.Client.Services;

/// <summary>
/// Passphrase-encrypted hybrid keyfile (<c>euro-factotum-key-v1</c>) using
/// PBKDF2-SHA256 (200,000 iterations) + AES-256-GCM (pure managed BouncyCastle
/// for WebAssembly compatibility). Byte-for-byte interoperable with <c>didctl</c>.
/// </summary>
public static class EncryptedKeyfile
{
    public const string FormatName = "euro-factotum-key-v1";
    private const int DefaultIterations = 200_000;
    private const int TagBits = 128;

    private static readonly JsonSerializerOptions Pretty = new() { WriteIndented = true };

    public static string Encrypt(HybridIdentity identity, string passphrase)
    {
        ArgumentNullException.ThrowIfNull(identity);
        if (string.IsNullOrEmpty(passphrase))
        {
            throw new ArgumentException("Passphrase cannot be empty.", nameof(passphrase));
        }

        var plaintext = Encoding.UTF8.GetBytes(identity.ExportPrivateKeysJson());
        var salt = RandomNumberGenerator.GetBytes(16);
        var nonce = RandomNumberGenerator.GetBytes(12);
        var key = Rfc2898DeriveBytes.Pbkdf2(
            Encoding.UTF8.GetBytes(passphrase),
            salt,
            DefaultIterations,
            HashAlgorithmName.SHA256,
            32);

        var cipher = new GcmBlockCipher(new AesEngine());
        cipher.Init(true, new AeadParameters(new KeyParameter(key), TagBits, nonce));
        var output = new byte[cipher.GetOutputSize(plaintext.Length)];
        var len = cipher.ProcessBytes(plaintext, 0, plaintext.Length, output, 0);
        len += cipher.DoFinal(output, len);

        var ciphertext = len == output.Length ? output : output[..len];

        var envelope = new Dictionary<string, object>
        {
            ["format"] = FormatName,
            ["did"] = "did:9mint:" + identity.PublicKey.Fingerprint,
            ["kdf"] = "pbkdf2-sha256",
            ["iterations"] = DefaultIterations,
            ["salt"] = Convert.ToBase64String(salt),
            ["nonce"] = Convert.ToBase64String(nonce),
            ["ciphertext"] = Convert.ToBase64String(ciphertext),
        };
        return JsonSerializer.Serialize(envelope, Pretty);
    }

    public static HybridIdentity Decrypt(string keyfileJson, string passphrase)
    {
        ArgumentNullException.ThrowIfNull(keyfileJson);
        if (string.IsNullOrEmpty(passphrase))
        {
            throw new ArgumentException("Enter the keyfile passphrase first.", nameof(passphrase));
        }

        using var doc = JsonDocument.Parse(keyfileJson);
        var root = doc.RootElement;
        var format = root.TryGetProperty("format", out var f) ? f.GetString() : null;
        var kdf = root.TryGetProperty("kdf", out var k) ? k.GetString() : null;
        if (!string.Equals(format, FormatName, StringComparison.Ordinal) ||
            !string.Equals(kdf, "pbkdf2-sha256", StringComparison.Ordinal))
        {
            throw new FormatException($"Unsupported keyfile format '{format}'.");
        }

        var iterations = root.GetProperty("iterations").GetInt32();
        if (iterations < 10_000 || iterations > 5_000_000)
        {
            throw new FormatException("Invalid PBKDF2 iteration count.");
        }

        var salt = Convert.FromBase64String(root.GetProperty("salt").GetString()!);
        var nonce = Convert.FromBase64String(root.GetProperty("nonce").GetString()!);
        var ciphertext = Convert.FromBase64String(root.GetProperty("ciphertext").GetString()!);

        var key = Rfc2898DeriveBytes.Pbkdf2(
            Encoding.UTF8.GetBytes(passphrase),
            salt,
            iterations,
            HashAlgorithmName.SHA256,
            32);

        var cipher = new GcmBlockCipher(new AesEngine());
        cipher.Init(false, new AeadParameters(new KeyParameter(key), TagBits, nonce));
        var plain = new byte[cipher.GetOutputSize(ciphertext.Length)];
        int len;
        try
        {
            len = cipher.ProcessBytes(ciphertext, 0, ciphertext.Length, plain, 0);
            len += cipher.DoFinal(plain, len);
        }
        catch (Exception)
        {
            throw new CryptographicException("Decryption failed (wrong passphrase or corrupted keyfile).");
        }

        var innerJson = Encoding.UTF8.GetString(plain, 0, len);
        return HybridIdentity.ImportPrivateKeysJson(innerJson);
    }
}

using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using EuroFactotum.Core.Crypto;
using OnlineResume.Client.Services;

namespace OnlineResume.Tests;

/// <summary>
/// The did_put signature covers SHA-384 of the document exactly as Go's
/// <c>secstorechain/app.DIDDocument</c> marshals it. Go's encoding/json also
/// escapes &lt;, &gt; and &amp; (and U+2028/U+2029), so the C# encoder must
/// match or the chain rejects the transaction.
/// </summary>
public sealed class NineMintDidDigestTests
{
    // Seed 1..32, the same reference identity used by the halatha tests.
    private const string Fingerprint = "o3dAGmIPMpTrPfqCLOvvepZFRIsB9XL25TgP_L6kJXU";

    // SHA-384 values printed by a Go program importing secstorechain/app and
    // calling json.Marshal on the same document, then sha512.Sum384.
    private const string PlainDigest =
        "c3028baee121330d41593b1d6c0053ffdd66080d46754eba8b59db20ff7ec327c22b654b8d5dae90c6978049dc485e07";
    private const string AmpersandDigest =
        "49d23f2836da0d005dcb884135a206eaca9b36c0a307afa70674549c103bd12ba4d9d12d2c1064311ba0224e5a3b62f0";
    private const string LineSeparatorDigest =
        "60e5f34e0f07899dd010b103bcd10a6376eb73f93e1e3240545693a0a169775dba27a145a975191b76e128c504a6b299";

    [Fact]
    public async Task Document_digest_matches_go_for_the_plain_document()
    {
        var digest = await PostedDocumentDigestAsync(
            ["acct:alice@example.social"],
            "https://agent.example/agent",
            "http://[200::1]/agent");

        Assert.Equal(PlainDigest, digest);
    }

    [Fact]
    public async Task Document_digest_matches_go_when_json_needs_html_escaping()
    {
        var digest = await PostedDocumentDigestAsync(
            ["acct:a&b@example.social"],
            "https://agent.example/agent?a=1&b=2",
            "http://[200::1]/agent");

        Assert.Equal(AmpersandDigest, digest);
    }

    [Fact]
    public async Task Document_digest_matches_go_for_angle_brackets_and_line_separators()
    {
        var digest = await PostedDocumentDigestAsync(
            ["acct:a<b>c\u2028d\u2029e@example.social"],
            "https://agent.example/agent",
            "http://[200::1]/agent");

        Assert.Equal(LineSeparatorDigest, digest);
    }

    private static async Task<string> PostedDocumentDigestAsync(
        string[] alsoKnownAs,
        string httpsEndpoint,
        string yggdrasilEndpoint)
    {
        var identity = HybridIdentity.FromSeed(
            Enumerable.Range(1, 32).Select(i => (byte)i).ToArray());
        Assert.Equal(Fingerprint, identity.PublicKey.Fingerprint);

        var handler = new FakeHttpMessageHandler((_, _) => Task.FromResult(
            FakeHttpMessageHandler.Json(new
            {
                ok = true,
                did = "did:9mint:" + Fingerprint,
                op = "did_put",
                height = "42",
                hash = "AABBCCDD",
            })));
        using var http = new HttpClient(handler)
        {
            BaseAddress = new Uri("https://fake.invalid/"),
        };
        var client = new NineMintClient(http);

        var result = await client.SettleDidAsync(
            identity,
            alsoKnownAs,
            httpsEndpoint,
            yggdrasilEndpoint,
            epoch: 1,
            revision: 1);

        Assert.True(result.Ok, result.Error);
        var body = Assert.Single(handler.RequestBodies);
        using var transaction = JsonDocument.Parse(body);
        var document = transaction.RootElement.GetProperty("document").GetRawText();
        return Convert.ToHexStringLower(
            SHA384.HashData(Encoding.UTF8.GetBytes(document)));
    }
}

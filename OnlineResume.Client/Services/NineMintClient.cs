using System.Globalization;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using EuroFactotum.Core.Crypto;

namespace OnlineResume.Client.Services;

public sealed record NineMintStatus(
    string ChainId,
    string Moniker,
    string Height,
    string Peers,
    string Validators,
    string AppHash);

public sealed record NineMintSettleResult(
    bool Ok,
    string? Did,
    string? Height,
    string? Hash,
    string? Error);

public sealed record NineMintResolveResult(
    bool Found,
    string? Height,
    string? DocumentJson,
    string? Error);

/// <summary>
/// Browser client for the live 9mint BFT <c>didgateway</c> endpoints
/// (<c>/9mint/status</c> and <c>/did/9mint</c>). Builds and signs canonical
/// <c>secstorechain-tx-v2</c> <c>did_put</c> transactions using Ed25519 + ML-DSA-65.
/// </summary>
public sealed class NineMintClient(HttpClient http)
{
    private const string SignDomainV2 = "secstorechain-tx-v2";
    private const string DidContext = "https://www.w3.org/ns/did/v1";
    private const string HybridVmType = "HybridEd25519MLDSA65_2026";
    private static readonly string EmptyBlobSha384 = Convert.ToHexStringLower(SHA384.HashData([]));

    private static readonly JsonWriterOptions CompactWriter = new()
    {
        Indented = false,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    public async Task<NineMintStatus?> GetStatusAsync(CancellationToken ct = default)
    {
        try
        {
            using var resp = await http.GetAsync("/9mint/status", ct);
            if (!resp.IsSuccessStatusCode)
            {
                return null;
            }

            using var doc = await JsonDocument.ParseAsync(await resp.Content.ReadAsStreamAsync(ct), cancellationToken: ct);
            var root = doc.RootElement;
            return new NineMintStatus(
                root.TryGetProperty("chainId", out var c) ? c.GetString() ?? "" : "",
                root.TryGetProperty("moniker", out var m) ? m.GetString() ?? "" : "",
                root.TryGetProperty("height", out var h) ? h.GetString() ?? "" : "",
                root.TryGetProperty("peers", out var p) ? p.GetString() ?? "" : "",
                root.TryGetProperty("validators", out var v) ? v.GetString() ?? "" : "",
                root.TryGetProperty("appHash", out var a) ? a.GetString() ?? "" : "");
        }
        catch
        {
            return null;
        }
    }

    public async Task<NineMintSettleResult> SettleDidAsync(
        HybridIdentity identity,
        IEnumerable<string> alsoKnownAs,
        string httpsEndpoint,
        string yggdrasilEndpoint,
        uint epoch,
        uint revision,
        CancellationToken ct = default)
    {
        var id = identity.PublicKey.Fingerprint;
        var did = "did:9mint:" + id;
        var edPubHex = Convert.ToHexStringLower(identity.PublicKey.Ed25519Bytes);
        var mlPubHex = Convert.ToHexStringLower(identity.PublicKey.MlDsa65Bytes);

        var aka = alsoKnownAs
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => s.Trim())
            .ToArray();

        // Match Go's secstorechain/app.DIDDocument struct field order verbatim
        // so json.Marshal(tx.Document) produces the exact same SHA-384 digest.
        var docBytes = SerializeDidDocument(did, edPubHex, mlPubHex, aka, httpsEndpoint, yggdrasilEndpoint, epoch, revision);
        var docHashHex = Convert.ToHexStringLower(SHA384.HashData(docBytes));

        var payloadString = string.Join('\n',
        [
            SignDomainV2,
            "did_put",
            string.Empty,
            string.Empty,
            epoch.ToString(CultureInfo.InvariantCulture),
            revision.ToString(CultureInfo.InvariantCulture),
            string.Empty,
            EmptyBlobSha384,
            edPubHex,
            mlPubHex,
            did,
            docHashHex,
        ]);

        var sig = identity.SignRaw(Encoding.UTF8.GetBytes(payloadString));
        var edSigHex = Convert.ToHexStringLower(sig.Ed25519Bytes);
        var mlSigHex = Convert.ToHexStringLower(sig.MlDsa65Bytes);

        var txBytes = SerializeDidPutTx(did, epoch, revision, edPubHex, edSigHex, mlPubHex, mlSigHex, docBytes);

        using var content = new ByteArrayContent(txBytes);
        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/json");
        using var resp = await http.PostAsync("/did/9mint", content, ct);
        var raw = await resp.Content.ReadAsStringAsync(ct);

        using var parsed = JsonDocument.Parse(raw);
        var root = parsed.RootElement;
        var ok = root.TryGetProperty("ok", out var okEl) && okEl.GetBoolean();
        return new NineMintSettleResult(
            ok,
            root.TryGetProperty("did", out var dEl) ? dEl.GetString() : did,
            root.TryGetProperty("height", out var hEl) ? hEl.GetString() : null,
            root.TryGetProperty("hash", out var hashEl) ? hashEl.GetString() : null,
            root.TryGetProperty("error", out var errEl) ? errEl.GetString() : (ok ? null : raw));
    }

    public async Task<NineMintResolveResult> ResolveDidAsync(string didOrId, CancellationToken ct = default)
    {
        var id = didOrId.StartsWith("did:9mint:", StringComparison.Ordinal)
            ? didOrId["did:9mint:".Length..]
            : didOrId;

        using var resp = await http.GetAsync("/did/9mint/" + Uri.EscapeDataString(id), ct);
        var body = await resp.Content.ReadAsStringAsync(ct);
        var height = resp.Headers.TryGetValues("X-9mint-Height", out var vals)
            ? vals.FirstOrDefault()
            : null;

        if (!resp.IsSuccessStatusCode)
        {
            return new NineMintResolveResult(false, height, null, body);
        }

        return new NineMintResolveResult(true, height, body, null);
    }

    private static byte[] SerializeDidDocument(
        string did,
        string edPubHex,
        string mlPubHex,
        string[] alsoKnownAs,
        string httpsEndpoint,
        string yggdrasilEndpoint,
        uint epoch,
        uint revision)
    {
        using var stream = new MemoryStream();
        using (var w = new Utf8JsonWriter(stream, CompactWriter))
        {
            w.WriteStartObject();

            w.WritePropertyName("@context");
            w.WriteStartArray();
            w.WriteStringValue(DidContext);
            w.WriteEndArray();

            w.WriteString("id", did);

            if (alsoKnownAs.Length > 0)
            {
                w.WritePropertyName("alsoKnownAs");
                w.WriteStartArray();
                foreach (var handle in alsoKnownAs)
                {
                    w.WriteStringValue(handle);
                }
                w.WriteEndArray();
            }

            var keyId = did + "#key-1";
            w.WritePropertyName("verificationMethod");
            w.WriteStartArray();
            w.WriteStartObject();
            w.WriteString("id", keyId);
            w.WriteString("type", HybridVmType);
            w.WriteString("controller", did);
            w.WriteString("publicKeyHex", edPubHex);
            w.WriteString("publicKeyMlDsa65Hex", mlPubHex);
            w.WriteEndObject();
            w.WriteEndArray();

            w.WritePropertyName("authentication");
            w.WriteStartArray();
            w.WriteStringValue(keyId);
            w.WriteEndArray();

            w.WritePropertyName("assertionMethod");
            w.WriteStartArray();
            w.WriteStringValue(keyId);
            w.WriteEndArray();

            w.WritePropertyName("service");
            w.WriteStartArray();
            w.WriteStartObject();
            w.WriteString("id", did + "#agent");
            w.WriteString("type", "EuroFactotumAgent");
            w.WritePropertyName("serviceEndpoint");
            w.WriteStartArray();
            w.WriteStringValue(httpsEndpoint);
            w.WriteStringValue(yggdrasilEndpoint);
            w.WriteEndArray();
            w.WriteEndObject();
            w.WriteEndArray();

            w.WriteNumber("epoch", epoch);
            w.WriteNumber("revision", revision);
            w.WriteBoolean("revoked", false);

            w.WriteEndObject();
        }

        return stream.ToArray();
    }

    private static byte[] SerializeDidPutTx(
        string did,
        uint epoch,
        uint revision,
        string edPubHex,
        string edSigHex,
        string mlPubHex,
        string mlSigHex,
        byte[] documentJson)
    {
        using var stream = new MemoryStream();
        using (var w = new Utf8JsonWriter(stream, CompactWriter))
        {
            w.WriteStartObject();
            w.WriteNumber("v", 2);
            w.WriteString("op", "did_put");
            w.WriteString("user", string.Empty);
            w.WriteString("name", string.Empty);
            w.WriteNumber("epoch", epoch);
            w.WriteNumber("revision", revision);
            w.WriteString("digest", string.Empty);
            w.WriteString("blob", string.Empty);
            w.WriteString("pub", edPubHex);
            w.WriteString("sig", edSigHex);
            w.WriteString("pub_mldsa", mlPubHex);
            w.WriteString("sig_mldsa", mlSigHex);
            w.WriteString("did", did);
            w.WritePropertyName("document");
            w.WriteRawValue(documentJson, skipInputValidation: true);
            w.WriteEndObject();
        }

        return stream.ToArray();
    }
}

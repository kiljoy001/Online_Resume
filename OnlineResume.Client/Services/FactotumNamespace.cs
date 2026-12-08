using System.Globalization;
using System.Text;
using EuroFactotum.Core.Factotum;
using OnlineResume.NineP;

namespace OnlineResume.Client.Services;

/// <summary>
/// Builds the read-only Fog 9P snapshot that is mounted at
/// <see cref="MountPoint"/> for the EuroFactotum playground.
/// </summary>
public static class FactotumNamespace
{
    public const string MountPoint = "/mnt/factotum";

    public const string PrivateName = "private";

    private const string SignHint =
        "No hybrid signature yet.\nSign a post through /sign in step 4 to populate this file.\n";

    private const string PresentHint =
        "No SD-JWT presentation yet.\nCreate a selective presentation in step 3 to populate this file.\n";

    /// <summary>An empty tree, used while the agent has not been minted.</summary>
    public static NinePTree Empty() =>
        Build(string.Empty, string.Empty, null, null, string.Empty);

    /// <summary>
    /// Builds the 9P tree: <c>did</c>, <c>handles</c>, <c>sign</c>, <c>present</c>,
    /// <c>trace</c> and the locked <c>private</c> file whose open is denied by the server.
    /// </summary>
    public static NinePTree Build(
        string did,
        string handles,
        string? sign,
        string? present,
        string trace)
    {
        var mtime = DateTimeOffset.UtcNow;
        var nodes = new Dictionary<string, NinePNode>(StringComparer.Ordinal);
        var root = new NinePNode
        {
            Path = MountPoint,
            Name = "factotum",
            IsDirectory = true,
            Label = "Factotum capability mount",
            Mode = NinePTreeBuilder.DirectoryMode,
            QidPath = NinePNode.PathHash(MountPoint),
            QidType = 0x80,
            MTime = mtime,
        };
        nodes[MountPoint] = root;

        Add(root, "did", did, NinePTreeBuilder.FileMode, mtime, "signed DID document");
        Add(root, "handles", handles, NinePTreeBuilder.FileMode, mtime, "bound social handles");
        Add(root, "sign", Placeholder(sign, SignHint), NinePTreeBuilder.FileMode, mtime, "last hybrid signature");
        Add(root, "present", Placeholder(present, PresentHint), NinePTreeBuilder.FileMode, mtime, "last SD-JWT presentation");
        Add(root, "trace", trace, NinePTreeBuilder.FileMode, mtime, "live capability audit");
        Add(root, PrivateName, string.Empty, 0, mtime, "private key material (denied)");

        return new NinePTree(root, nodes);

        void Add(NinePNode parent, string name, string text, uint mode, DateTimeOffset when, string label)
        {
            var path = MountPoint + "/" + name;
            var node = new NinePNode
            {
                Path = path,
                Name = name,
                IsDirectory = false,
                Label = label,
                Mode = mode,
                QidPath = NinePNode.PathHash(path),
                QidType = 0,
                MTime = when,
                Data = Encoding.UTF8.GetBytes(text),
            };
            nodes[path] = node;
            parent.Children.Add(node);
        }
    }

    /// <summary>Formats the agent audit trail as the text served by <c>/mnt/factotum/trace</c>.</summary>
    public static string FormatTrace(IReadOnlyList<FactotumTraceEntry> entries)
    {
        var text = new StringBuilder();
        text.Append("# /mnt/factotum/trace — Factotum capability audit\n");
        text.Append("# privateKeysExposed: false\n");
        text.Append("# caller factotum-9p is the namespace itself syncing this mount\n");

        if (entries.Count == 0)
        {
            text.Append("# no capability calls yet\n");
            return text.ToString();
        }

        text.Append("# seq  time (UTC)       operation  path          caller                 result  detail\n");
        foreach (var entry in entries)
        {
            text.Append(entry.Sequence.ToString("000", CultureInfo.InvariantCulture))
                .Append("  ")
                .Append(entry.Timestamp.UtcDateTime.ToString("HH:mm:ss.fff", CultureInfo.InvariantCulture))
                .Append("  ")
                .Append(entry.Operation.PadRight(9))
                .Append("  ")
                .Append(entry.Path.PadRight(12))
                .Append("  ")
                .Append(entry.Caller.PadRight(22))
                .Append("  ")
                .Append(entry.Success ? "allow " : "deny  ")
                .Append("  ")
                .Append(entry.Detail)
                .Append('\n');
        }

        return text.ToString();
    }

    private static string Placeholder(string? value, string hint) =>
        string.IsNullOrWhiteSpace(value) ? hint : value;
}

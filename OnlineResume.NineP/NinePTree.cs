using System.Security.Cryptography;
using System.Text;

namespace OnlineResume.NineP;

public sealed class NinePNode
{
    public required string Path { get; init; }
    public required string Name { get; init; }
    public required bool IsDirectory { get; init; }
    public string? Label { get; init; }
    public int? Order { get; init; }
    public required uint Mode { get; init; }
    public required ulong QidPath { get; init; }
    public required byte QidType { get; init; }
    public required DateTimeOffset MTime { get; init; }
    public byte[] Data { get; init; } = [];
    public List<NinePNode> Children { get; } = [];

    public string ReadText() => Encoding.UTF8.GetString(Data);

    public static ulong PathHash(string path)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(path));
        return BitConverter.ToUInt64(bytes, 0);
    }
}

public sealed class NinePTree
{
    private readonly Dictionary<string, NinePNode> nodes;

    public NinePTree(NinePNode root, Dictionary<string, NinePNode> nodes)
    {
        Root = root;
        this.nodes = nodes;
    }

    public NinePNode Root { get; }

    public IReadOnlyDictionary<string, NinePNode> Nodes => nodes;

    public NinePNode? Find(string path) =>
        nodes.TryGetValue(NinePPath.Normalize(path), out var node) ? node : null;
}

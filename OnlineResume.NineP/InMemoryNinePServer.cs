using System.Buffers.Binary;
using System.Text;
using NinePSharp.Constants;
using NinePSharp.Interfaces;
using NinePSharp.Messages;

namespace OnlineResume.NineP;

public sealed class InMemoryNinePServer
{
    private readonly Stream stream;
    private readonly NinePTree tree;
    private readonly Dictionary<uint, FidState> fids = [];
    private readonly uint maximumMessageSize;
    private readonly Action<NinePMessageEvent>? observer;
    private uint messageSize = 8192;
    private bool negotiated;

    public InMemoryNinePServer(
        Stream stream,
        NinePTree tree,
        uint maximumMessageSize = 65536,
        Action<NinePMessageEvent>? observer = null)
    {
        this.stream = stream;
        this.tree = tree;
        this.maximumMessageSize = maximumMessageSize;
        this.observer = observer;
    }

    public async Task RunAsync(CancellationToken cancellationToken = default)
    {
        try
        {
            while (!cancellationToken.IsCancellationRequested)
            {
                var frame = await ReadFrameAsync(cancellationToken);
                if (frame is null)
                {
                    return;
                }

                await DispatchAsync(frame, cancellationToken);
            }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
        }
    }

    private async Task DispatchAsync(byte[] frame, CancellationToken cancellationToken)
    {
        var type = (MessageTypes)frame[4];
        var tag = BinaryPrimitives.ReadUInt16LittleEndian(frame.AsSpan(5, 2));

        switch (type)
        {
            case MessageTypes.Tversion:
            {
                var request = new Tversion(frame);
                messageSize = Math.Min(request.MSize, maximumMessageSize);
                negotiated = true;
                await WriteAsync(new Rversion(tag, messageSize, "9P2000"), cancellationToken);
                return;
            }

            case MessageTypes.Tattach:
            {
                if (!negotiated)
                {
                    await ErrorAsync(tag, "9P2000 has not been negotiated", cancellationToken);
                    return;
                }

                var request = new Tattach(frame);
                fids[request.Fid] = new FidState(tree.Root);
                await WriteAsync(new Rattach(tag, QidFor(tree.Root)), cancellationToken);
                return;
            }

            case MessageTypes.Twalk:
            {
                var request = new Twalk(frame);
                if (!fids.TryGetValue(request.Fid, out var source))
                {
                    await ErrorAsync(tag, "unknown fid", cancellationToken);
                    return;
                }

                var current = source.Node;
                var qids = new List<Qid>();
                foreach (var name in request.Wname)
                {
                    if (!current.IsDirectory)
                    {
                        break;
                    }

                    var child = current.Children.FirstOrDefault(node => node.Name == name);
                    if (child is null)
                    {
                        break;
                    }

                    current = child;
                    qids.Add(QidFor(current));
                }

                if (qids.Count == request.Wname.Length)
                {
                    if (request.NewFid == request.Fid)
                    {
                        source.Node = current;
                    }
                    else
                    {
                        fids[request.NewFid] = new FidState(current);
                    }
                }

                await WriteAsync(new Rwalk(tag, qids.ToArray()), cancellationToken);
                return;
            }

            case MessageTypes.Topen:
            {
                var request = new Topen(frame);
                if (!fids.TryGetValue(request.Fid, out var fid))
                {
                    await ErrorAsync(tag, "unknown fid", cancellationToken);
                    return;
                }

                if (fid.Node.IsDirectory && request.Mode != 0)
                {
                    await ErrorAsync(tag, "read-only directories", cancellationToken);
                    return;
                }

                fid.Open = true;
                fid.Mode = request.Mode;
                await WriteAsync(new Ropen(tag, QidFor(fid.Node), messageSize - NinePConstants.HeaderSize - 4), cancellationToken);
                return;
            }

            case MessageTypes.Tread:
            {
                var request = new Tread(frame);
                if (!fids.TryGetValue(request.Fid, out var fid) || !fid.Open)
                {
                    await ErrorAsync(tag, "fid is not open", cancellationToken);
                    return;
                }

                var data = fid.Node.IsDirectory ? DirectoryBytes(fid.Node) : fid.Node.Data;
                var offset = request.Offset > (ulong)data.Length ? data.Length : (int)request.Offset;
                var count = (int)Math.Min(Math.Min(request.Count, messageSize - 11), (uint)(data.Length - offset));
                await WriteAsync(new Rread(tag, data.AsMemory(offset, count)), cancellationToken);
                return;
            }

            case MessageTypes.Tstat:
            {
                var request = new Tstat(frame);
                if (!fids.TryGetValue(request.Fid, out var fid))
                {
                    await ErrorAsync(tag, "unknown fid", cancellationToken);
                    return;
                }

                await WriteAsync(new Rstat(tag, StatFor(fid.Node)), cancellationToken);
                return;
            }

            case MessageTypes.Tclunk:
            {
                var request = new Tclunk(frame);
                fids.Remove(request.Fid);
                await WriteAsync(new Rclunk(tag), cancellationToken);
                return;
            }

            case MessageTypes.Tflush:
                await WriteAsync(new Rflush(tag), cancellationToken);
                return;

            default:
                await ErrorAsync(tag, "read-only tree", cancellationToken);
                return;
        }
    }

    private async Task<byte[]?> ReadFrameAsync(CancellationToken cancellationToken)
    {
        var header = new byte[NinePConstants.HeaderSize];
        try
        {
            await stream.ReadExactlyAsync(header, cancellationToken);
        }
        catch (EndOfStreamException)
        {
            return null;
        }

        var size = BinaryPrimitives.ReadUInt32LittleEndian(header);
        if (size < NinePConstants.HeaderSize || size > maximumMessageSize)
        {
            throw new InvalidDataException($"Invalid 9P frame size: {size}");
        }

        var frame = new byte[(int)size];
        header.CopyTo(frame, 0);
        if (size > NinePConstants.HeaderSize)
        {
            await stream.ReadExactlyAsync(frame.AsMemory(NinePConstants.HeaderSize), cancellationToken);
        }

        observer?.Invoke(new NinePMessageEvent(true, frame));
        return frame;
    }

    private async Task WriteAsync(ISerializable message, CancellationToken cancellationToken)
    {
        var bytes = new byte[message.Size];
        message.WriteTo(bytes);
        await stream.WriteAsync(bytes, cancellationToken);
        await stream.FlushAsync(cancellationToken);
        observer?.Invoke(new NinePMessageEvent(false, bytes));
    }

    private Task ErrorAsync(ushort tag, string message, CancellationToken cancellationToken) =>
        WriteAsync(new Rerror(tag, message), cancellationToken);

    private static Qid QidFor(NinePNode node) =>
        new(node.IsDirectory ? QidType.QTDIR : QidType.QTFILE, 0, node.QidPath);

    private static Stat StatFor(NinePNode node)
    {
        var mtime = (uint)node.MTime.ToUnixTimeSeconds();
        return new Stat(
            0,
            0,
            0,
            QidFor(node),
            node.Mode,
            mtime,
            mtime,
            (ulong)(node.IsDirectory ? 0 : node.Data.Length),
            node.Name,
            "resume",
            "resume",
            "resume",
            NinePDialect.NineP2000);
    }

    private static byte[] DirectoryBytes(NinePNode directory)
    {
        using var buffer = new MemoryStream();
        foreach (var child in directory.Children)
        {
            var stat = StatFor(child);
            var bytes = new byte[stat.Size];
            var offset = 0;
            stat.WriteTo(bytes, ref offset);
            buffer.Write(bytes);
        }

        return buffer.ToArray();
    }

    private sealed class FidState
    {
        public FidState(NinePNode node)
        {
            Node = node;
        }

        public NinePNode Node { get; set; }
        public bool Open { get; set; }
        public byte Mode { get; set; }
    }
}

using System.Buffers.Binary;
using System.Text;
using NinePSharp.Client;
using NinePSharp.Constants;
using NinePSharp.Interfaces;
using NinePSharp.Messages;
using OnlineResume.NineP;

namespace OnlineResume.Client.Services;

public sealed class DomDocument
{
    private TaskCompletionSource<bool>? pendingClick;

    public string Text { get; private set; } = "0";
    public event Action? Changed;

    public void SetText(string text)
    {
        Text = text;
        Changed?.Invoke();
    }

    public void Click()
    {
        var pending = pendingClick;
        pendingClick = null;
        pending?.TrySetResult(true);
        Changed?.Invoke();
    }

    public async Task WaitForClickAsync(CancellationToken cancellationToken)
    {
        var pending = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        pendingClick = pending;
        await pending.Task.WaitAsync(cancellationToken);
    }
}

public sealed class DomNinePSession : IAsyncDisposable
{
    private readonly CancellationTokenSource stopping = new();
    private Task serverTask = Task.CompletedTask;

    private DomNinePSession(DomDocument document, Stream clientStream, NinePClient client)
    {
        Document = document;
        ClientStream = clientStream;
        Client = client;
    }

    public DomDocument Document { get; }
    public Stream ClientStream { get; }
    public NinePClient Client { get; }

    public static DomNinePSession Create()
    {
        var document = new DomDocument();
        var (client, server) = DuplexPipeStream.CreatePair();
        var session = new DomNinePSession(document, client, new NinePClient(client));
        var fs = new DomNinePServer(server, document);
        session.serverTask = fs.RunAsync(session.stopping.Token);
        return session;
    }

    public async ValueTask DisposeAsync()
    {
        stopping.Cancel();
        try
        {
            await serverTask;
        }
        catch (OperationCanceledException)
        {
        }
    }
}

public sealed class DomNinePServer
{
    private readonly Stream stream;
    private readonly DomDocument document;
    private readonly Dictionary<uint, Fid> fids = [];
    private readonly DomNode root;
    private uint messageSize = 8192;

    public DomNinePServer(Stream stream, DomDocument document)
    {
        this.stream = stream;
        this.document = document;
        root = DomNode.Directory("dom",
            DomNode.Directory("html",
                DomNode.Directory("body",
                    DomNode.Directory("div[1]",
                        DomNode.Element("span[1]", document, false),
                        DomNode.Element("button[1]", document, true)))));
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
        catch (InvalidOperationException)
        {
            // The peer closed its pipe while a reply was in flight.
        }
    }

    private async Task DispatchAsync(byte[] frame, CancellationToken cancellationToken)
    {
        var type = (MessageTypes)frame[4];
        var tag = BinaryPrimitives.ReadUInt16LittleEndian(frame.AsSpan(5, 2));
        switch (type)
        {
            case MessageTypes.Tversion:
                messageSize = Math.Min(new Tversion(frame).MSize, 65536);
                await WriteAsync(new Rversion(tag, messageSize, "9P2000"), cancellationToken);
                return;
            case MessageTypes.Tattach:
                fids[new Tattach(frame).Fid] = new Fid(root);
                await WriteAsync(new Rattach(tag, Qid(root)), cancellationToken);
                return;
            case MessageTypes.Twalk:
                await WalkAsync(new Twalk(frame), tag, cancellationToken);
                return;
            case MessageTypes.Topen:
            {
                var request = new Topen(frame);
                if (!fids.TryGetValue(request.Fid, out var fid))
                {
                    await ErrorAsync(tag, "unknown fid", cancellationToken);
                    return;
                }

                fid.Open = true;
                await WriteAsync(new Ropen(tag, Qid(fid.Node), messageSize - NinePConstants.HeaderSize - 4), cancellationToken);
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

                byte[] data;
                if (fid.Node.Event)
                {
                    await document.WaitForClickAsync(cancellationToken);
                    data = Encoding.UTF8.GetBytes("click\n");
                }
                else if (fid.Node.Document is not null)
                {
                    data = Encoding.UTF8.GetBytes(fid.Node.Document.Text);
                }
                else
                {
                    data = DirectoryBytes(fid.Node);
                }

                var offset = fid.Node.Event
                    ? 0
                    : request.Offset > (ulong)data.Length ? data.Length : (int)request.Offset;
                var count = Math.Min((int)request.Count, data.Length - offset);
                await WriteAsync(new Rread(tag, data.AsMemory(offset, count)), cancellationToken);
                return;
            }
            case MessageTypes.Twrite:
            {
                var request = new Twrite(frame);
                if (!fids.TryGetValue(request.Fid, out var fid) || fid.Node.Document is null)
                {
                    await ErrorAsync(tag, "not a text file", cancellationToken);
                    return;
                }

                fid.Node.Document.SetText(Encoding.UTF8.GetString(request.Data.ToArray()));
                await WriteAsync(new Rwrite(tag, (uint)request.Data.Length), cancellationToken);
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
                fids.Remove(new Tclunk(frame).Fid);
                await WriteAsync(new Rclunk(tag), cancellationToken);
                return;
            case MessageTypes.Tflush:
                await WriteAsync(new Rflush(tag), cancellationToken);
                return;
            default:
                await ErrorAsync(tag, "unsupported operation", cancellationToken);
                return;
        }
    }

    private async Task WalkAsync(Twalk request, ushort tag, CancellationToken cancellationToken)
    {
        if (!fids.TryGetValue(request.Fid, out var source))
        {
            await ErrorAsync(tag, "unknown fid", cancellationToken);
            return;
        }

        var current = source.Node;
        var qids = new List<Qid>();
        foreach (var name in request.Wname)
        {
            var child = current.Children.FirstOrDefault(node => node.Name == name);
            if (child is null)
            {
                break;
            }

            current = child;
            qids.Add(Qid(child));
        }

        if (qids.Count == request.Wname.Length)
        {
            if (request.NewFid == request.Fid)
            {
                source.Node = current;
            }
            else
            {
                fids[request.NewFid] = new Fid(current);
            }
        }

        await WriteAsync(new Rwalk(tag, qids.ToArray()), cancellationToken);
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
        var frame = new byte[size];
        header.CopyTo(frame, 0);
        if (size > NinePConstants.HeaderSize)
        {
            await stream.ReadExactlyAsync(frame.AsMemory(NinePConstants.HeaderSize), cancellationToken);
        }

        return frame;
    }

    private async Task WriteAsync(ISerializable message, CancellationToken cancellationToken)
    {
        var bytes = new byte[message.Size];
        message.WriteTo(bytes);
        await stream.WriteAsync(bytes, cancellationToken);
        await stream.FlushAsync(cancellationToken);
    }

    private Task ErrorAsync(ushort tag, string text, CancellationToken cancellationToken) =>
        WriteAsync(new Rerror(tag, text), cancellationToken);

    private static Qid Qid(DomNode node) =>
        new(node.IsDirectory ? QidType.QTDIR : QidType.QTFILE, 0, node.Qid);

    private static Stat StatFor(DomNode node) =>
        new(0, 0, 0, Qid(node), node.IsDirectory ? 0x800001EDu : 0x124u,
            0, 0, (ulong)(node.Document?.Text.Length ?? 0), node.Name, "none", "none", "none", NinePDialect.NineP2000);

    private static byte[] DirectoryBytes(DomNode directory)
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

    private sealed class Fid(DomNode node)
    {
        public DomNode Node { get; set; } = node;
        public bool Open { get; set; }
    }

    private sealed class DomNode
    {
        private static uint nextQid = 2;

        private DomNode(string name, bool directory)
        {
            Name = name;
            IsDirectory = directory;
            Qid = nextQid++;
        }

        public string Name { get; }
        public bool IsDirectory { get; }
        public bool Event { get; private init; }
        public DomDocument? Document { get; private init; }
        public uint Qid { get; }
        public List<DomNode> Children { get; } = [];

        public static DomNode Directory(string name, params DomNode[] children)
        {
            var node = new DomNode(name, true);
            node.Children.AddRange(children);
            return node;
        }

        public static DomNode Element(string name, DomDocument document, bool button)
        {
            var node = new DomNode(name, true);
            node.Children.Add(Text("text", document));
            if (button)
            {
                node.Children.Add(new DomNode("event", false) { Event = true, Document = document });
            }
            return node;
        }

        private static DomNode Text(string name, DomDocument document) =>
            new(name, false) { Document = document };
    }
}

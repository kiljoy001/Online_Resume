using System.Buffers.Binary;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Threading.Channels;
using NinePSharp.Constants;
using NinePSharp.Fog.Commands;
using NinePSharp.Fog.Kernel;
using NinePSharp.Fog.Rc;
using NinePSharp.Interfaces;
using NinePSharp.Messages;
using NinePSharp.Namespaces;
using OnlineResume.NineP;

namespace OnlineResume.Client.Services;

/// <summary>A stat result read through the Fog 9P mount.</summary>
public sealed record FactotumFileInfo(ulong QidPath, byte QidType, ulong Length, uint Mode);

/// <summary>
/// A Fog kernel booted in WebAssembly with a read-only 9P server mounted at
/// <c>/mnt/factotum</c> and an interactive <c>rc</c> shell that shares the mount.
/// </summary>
public sealed class FogFactotumSession : IAsyncDisposable
{
    private readonly Process init;
    private readonly Channel<byte> input;
    private readonly Func<NinePTree> snapshot;
    private readonly CancellationTokenSource stopping = new();
    private readonly List<Task> work = [];

    private FogFactotumSession(Process init, Channel<byte> input, Func<NinePTree> snapshot)
    {
        this.init = init;
        this.input = input;
        this.snapshot = snapshot;
    }

    public static async Task<FogFactotumSession> StartAsync(
        string mountPoint,
        Func<NinePTree> snapshot,
        Func<string> denyPrivate,
        Action<string> output)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(mountPoint);
        ArgumentNullException.ThrowIfNull(snapshot);
        ArgumentNullException.ThrowIfNull(denyPrivate);
        ArgumentNullException.ThrowIfNull(output);

        var input = Channel.CreateUnbounded<byte>();
        var console = new BrowserConsole(output, input);
        var programs = new Dictionary<string, ProgramMain>(
            Commands.All.Where(entry => entry.Key is "echo" or "cat" or "ls" or "pwd"))
        {
            ["rc"] = RcProgram.MainAsync,
        };

        var kernel = FogKernel.InMemory(
            programs,
            "glenda",
            host: new NoNetwork(),
            console: console,
            nvram: HostNvram.None);
        Process init = await kernel.BootAsync();
        var session = new FogFactotumSession(init, input, snapshot);

        await WriteAsync(init, "/root/rc/lib/rcmain", RcProgram.Rcmain + $"\ncd {mountPoint}\n");

        (int mountFd, int serverFd) = await init.PipeAsync();
        var server = new FactotumNinePServer(
            new KernelFdStream(init, serverFd),
            () => session.snapshot(),
            denyPrivate);
        session.work.Add(server.RunAsync(session.stopping.Token));

        await EnsureDirectoryAsync(init, mountPoint);
        await init.MountAsync(mountFd, -1, mountPoint, MountFlags.Replace, string.Empty);

        // RforkFlags.Nameg copies the mount into the shell's namespace.
        init.Fork(
            RforkFlags.Proc | RforkFlags.Fdg | RforkFlags.Nameg,
            async child =>
            {
                string? error = null;
                try
                {
                    int consoleFd = await child.OpenAsync("/dev/cons", NinePConstants.ORDWR);
                    await child.DupAsync(consoleFd, 0);
                    await child.DupAsync(consoleFd, 1);
                    await child.DupAsync(consoleFd, 2);
                }
                catch (Exception failure)
                {
                    error = "fog console: " + failure.Message + "\n";
                }

                if (error is not null)
                {
                    await child.WriteAsync(2, Encoding.UTF8.GetBytes(error));
                }

                await child.ExecAsync("/bin/rc", ["rc", "-i"]);
            });

        return session;
    }

    /// <summary>Reads a file through the kernel's mounted 9P namespace.</summary>
    public async Task<string> ReadTextAsync(string path, CancellationToken cancellationToken = default) =>
        Encoding.UTF8.GetString(await ReadBytesAsync(path, cancellationToken));

    /// <summary>Reads bytes through the kernel's mounted 9P namespace.</summary>
    public async Task<byte[]> ReadBytesAsync(string path, CancellationToken cancellationToken = default)
    {
        int fd = await init.OpenAsync(path, NinePConstants.OREAD);
        try
        {
            using var data = new MemoryStream();
            while (true)
            {
                ReadOnlyMemory<byte> block = await init.ReadAsync(fd, 8192, cancellationToken);
                if (block.IsEmpty)
                {
                    break;
                }

                await data.WriteAsync(block, cancellationToken);
            }

            return data.ToArray();
        }
        finally
        {
            await init.CloseAsync(fd);
        }
    }

    /// <summary>Stats a file through the kernel's mounted 9P namespace.</summary>
    public async Task<FactotumFileInfo> InspectAsync(string path)
    {
        Stat stat = await init.StatAsync(path);
        return new FactotumFileInfo(stat.Qid.Path, (byte)stat.Qid.Type, stat.Length, stat.Mode);
    }

    /// <summary>Feeds a line to the <c>rc</c> shell's standard input.</summary>
    public async Task SendAsync(string line)
    {
        foreach (byte value in Encoding.UTF8.GetBytes(line + "\n"))
        {
            await input.Writer.WriteAsync(value);
        }
    }

    private static async Task EnsureDirectoryAsync(Process init, string path)
    {
        var current = "";
        foreach (var part in path.Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            current += "/" + part;
            try
            {
                int directory = await init.CreateAsync(current, NinePConstants.OREAD, 0x800001ED);
                await init.CloseAsync(directory);
            }
            catch (Exception)
            {
                // Already present.
            }
        }
    }

    private static async Task WriteAsync(Process process, string path, string text)
    {
        string? directory = Path.GetDirectoryName(path)?.Replace('\\', '/');
        if (!string.IsNullOrEmpty(directory))
        {
            await EnsureDirectoryAsync(process, directory);
        }

        int file = await process.CreateAsync(path, NinePConstants.OWRITE, 0b110_110_110);
        await process.WriteAsync(file, Encoding.UTF8.GetBytes(text));
        await process.CloseAsync(file);
    }

    public async ValueTask DisposeAsync()
    {
        stopping.Cancel();
        input.Writer.TryComplete();
        foreach (Task task in work)
        {
            try
            {
                await task;
            }
            catch (OperationCanceledException)
            {
            }
        }

        stopping.Dispose();
    }

    private sealed class KernelFdStream(Process process, int fd) : Stream
    {
        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            ReadOnlyMemory<byte> read = await process.ReadAsync(fd, buffer.Length, cancellationToken);
            read.Span.CopyTo(buffer.Span);
            return read.Length;
        }

        public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            await process.WriteAsync(fd, buffer, cancellationToken);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                _ = process.CloseAsync(fd);
            }

            base.Dispose(disposing);
        }
    }

    private sealed class BrowserConsole(Action<string> output, Channel<byte> input) : HostConsole
    {
        public override void Write(ReadOnlySpan<byte> data) =>
            output(Encoding.UTF8.GetString(data)
                .Replace("% ", string.Empty)
                .Replace("\t", string.Empty));

        public override void SetTerm(bool raw)
        {
        }

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken)
        {
            if (buffer.Length == 0)
            {
                return 0;
            }

            byte value = await input.Reader.ReadAsync(cancellationToken);
            buffer.Span[0] = value;
            return 1;
        }
    }

    private sealed class NoNetwork : HostNetwork
    {
        public override IReadOnlyList<HostInterface> Interfaces() => [];

        public override Task<IPAddress[]> ResolveAsync(string name, AddressFamily family) =>
            Task.FromResult(Array.Empty<IPAddress>());

        public override Task<string> ReverseAsync(IPAddress address) =>
            Task.FromResult(string.Empty);
    }
}

/// <summary>
/// A read-only 9P2000 server over the live Factotum snapshot. The
/// <c>private</c> file is stat-able but its open asks the agent to audit the
/// forbidden read and then answers with the Factotum error as a 9P Rerror.
/// </summary>
file sealed class FactotumNinePServer
{
    private readonly Stream stream;
    private readonly Func<NinePTree> snapshot;
    private readonly Func<string> denyPrivate;
    private readonly Dictionary<uint, FidState> fids = [];
    private readonly uint maximumMessageSize;
    private uint messageSize = 8192;
    private bool negotiated;

    public FactotumNinePServer(
        Stream stream,
        Func<NinePTree> snapshot,
        Func<string> denyPrivate,
        uint maximumMessageSize = 65536)
    {
        this.stream = stream;
        this.snapshot = snapshot;
        this.denyPrivate = denyPrivate;
        this.maximumMessageSize = maximumMessageSize;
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
                var root = snapshot().Root;
                fids[request.Fid] = new FidState(root);
                await WriteAsync(new Rattach(tag, QidFor(root)), cancellationToken);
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

                var current = Resolve(source);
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

                var node = Resolve(fid);
                if (string.Equals(node.Name, FactotumNamespace.PrivateName, StringComparison.Ordinal)
                    && !node.IsDirectory)
                {
                    await ErrorAsync(tag, denyPrivate(), cancellationToken);
                    return;
                }

                if (node.IsDirectory && request.Mode != 0)
                {
                    await ErrorAsync(tag, "read-only directories", cancellationToken);
                    return;
                }

                fid.Open = true;
                fid.Mode = request.Mode;
                await WriteAsync(
                    new Ropen(tag, QidFor(node), messageSize - NinePConstants.HeaderSize - 4),
                    cancellationToken);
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

                var node = Resolve(fid);
                var data = node.IsDirectory ? DirectoryBytes(node) : node.Data;
                var offset = request.Offset > (ulong)data.Length ? data.Length : (int)request.Offset;
                var count = Math.Min((int)request.Count, data.Length - offset);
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

                await WriteAsync(new Rstat(tag, StatFor(Resolve(fid))), cancellationToken);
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

        return frame;
    }

    private async Task WriteAsync(ISerializable message, CancellationToken cancellationToken)
    {
        var bytes = new byte[message.Size];
        message.WriteTo(bytes);
        await stream.WriteAsync(bytes, cancellationToken);
        await stream.FlushAsync(cancellationToken);
    }

    private Task ErrorAsync(ushort tag, string message, CancellationToken cancellationToken) =>
        WriteAsync(new Rerror(tag, message), cancellationToken);

    private static Qid QidFor(NinePNode node) =>
        new(node.IsDirectory ? QidType.QTDIR : QidType.QTFILE, 0, node.QidPath);

    // A fid's node is looked up again in the current snapshot, so a read sees the
    // latest agent action without the kernel having to remount the namespace.
    private NinePNode Resolve(FidState fid)
    {
        NinePTree current = snapshot();
        return current.Find(fid.Node.Path) ?? fid.Node;
    }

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
            "factotum",
            "factotum",
            "factotum",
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

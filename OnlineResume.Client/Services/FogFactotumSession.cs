using System.Buffers.Binary;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Threading.Channels;
using EuroFactotum.Core.Factotum;
using NinePSharp.Constants;
using NinePSharp.Fog.Commands;
using NinePSharp.Fog.Kernel;
using NinePSharp.Fog.Rc;
using NinePSharp.Interfaces;
using NinePSharp.Messages;
using NinePSharp.Namespaces;

namespace OnlineResume.Client.Services;

/// <summary>A stat result read through the Fog 9P mount.</summary>
public sealed record FactotumFileInfo(ulong QidPath, byte QidType, ulong Length, uint Mode);

/// <summary>
/// A Fog kernel booted in WebAssembly with a live 9P2000 Factotum server
/// mounted at <c>/factotum</c> and an interactive <c>rc</c> shell sharing the mount.
/// All reads and writes go directly to <see cref="FactotumAgent"/> over 9P2000.
/// </summary>
public sealed class FogFactotumSession : IAsyncDisposable
{
    private readonly Process init;
    private readonly Channel<byte> input;
    private readonly CancellationTokenSource stopping = new();
    private readonly List<Task> work = [];

    private FogFactotumSession(Process init, Channel<byte> input)
    {
        this.init = init;
        this.input = input;
    }

    public static async Task<FogFactotumSession> StartAsync(
        string mountPoint,
        Func<FactotumAgent?> getAgent,
        Action onMutated,
        Action<string> output)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(mountPoint);
        ArgumentNullException.ThrowIfNull(getAgent);
        ArgumentNullException.ThrowIfNull(onMutated);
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
        var session = new FogFactotumSession(init, input);

        await WriteKernelFileAsync(init, "/root/rc/lib/rcmain", RcProgram.Rcmain + $"\ncd {mountPoint}\n");

        (int mountFd, int serverFd) = await init.PipeAsync();
        var server = new FactotumNinePServer(
            new KernelFdStream(init, serverFd),
            getAgent,
            onMutated);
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

    /// <summary>Writes UTF-8 text to a writable capability file through the 9P mount.</summary>
    public async Task WriteTextAsync(string path, string content, CancellationToken cancellationToken = default)
    {
        int fd = await init.OpenAsync(path, NinePConstants.OWRITE);
        try
        {
            await init.WriteAsync(fd, Encoding.UTF8.GetBytes(content), cancellationToken);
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

    private static async Task WriteKernelFileAsync(Process process, string path, string text)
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
/// A live 9P2000 server backed directly by <see cref="FactotumAgent"/>.
/// <c>/did</c>, <c>/handles</c>, and <c>/trace</c> are read-only (<c>0444</c>);
/// <c>/sign</c> and <c>/present</c> are read/write RPC files (<c>0666</c>).
/// Private key material does not exist in the namespace; any <c>Twalk</c> or
/// <c>Tcreate</c> for an unknown or secret path is audited and rejected with <c>Rerror</c>.
/// </summary>
file sealed class FactotumNinePServer
{
    private const uint ModeDir = 0x8000016Du;  // DMDIR | 0555
    private const uint ModeRo = 0x00000124u;   // 0444
    private const uint ModeRw = 0x000001B6u;   // 0666
    private const string Caller = "fog-9p";

    private static readonly JsonSerializerOptions PrettyJson = new() { WriteIndented = true };

    private static readonly EntrySpec RootEntry = new("factotum", "/", true, false, ModeDir, 1);

    private static readonly EntrySpec[] FileEntries =
    [
        new("did", "/did", false, false, ModeRo, 2),
        new("handles", "/handles", false, false, ModeRo, 3),
        new("sign", "/sign", false, true, ModeRw, 4),
        new("present", "/present", false, true, ModeRw, 5),
        new("trace", "/trace", false, false, ModeRo, 6),
    ];

    private readonly Stream stream;
    private readonly Func<FactotumAgent?> getAgent;
    private readonly Action onMutated;
    private readonly Dictionary<uint, FidState> fids = [];
    private readonly uint maximumMessageSize;
    private readonly uint startUnixTime = (uint)DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    private uint messageSize = 8192;
    private bool negotiated;

    public FactotumNinePServer(
        Stream stream,
        Func<FactotumAgent?> getAgent,
        Action onMutated,
        uint maximumMessageSize = 65536)
    {
        this.stream = stream;
        this.getAgent = getAgent;
        this.onMutated = onMutated;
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
                fids[request.Fid] = new FidState(RootEntry);
                await WriteAsync(new Rattach(tag, QidFor(RootEntry)), cancellationToken);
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

                var current = source.Entry;
                var qids = new List<Qid>();
                foreach (var name in request.Wname)
                {
                    if (!current.IsDirectory)
                    {
                        break;
                    }

                    if (name is "." or "..")
                    {
                        qids.Add(QidFor(current));
                        continue;
                    }

                    var child = FindChild(name);
                    if (child is null)
                    {
                        if (qids.Count == 0)
                        {
                            await ErrorAsync(tag, AuditDeniedPath(name), cancellationToken);
                            return;
                        }

                        break;
                    }

                    current = child;
                    qids.Add(QidFor(current));
                }

                if (qids.Count == request.Wname.Length)
                {
                    if (request.NewFid == request.Fid)
                    {
                        source.Entry = current;
                        source.ReadBuffer = null;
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

                var access = request.Mode & 3;
                if (fid.Entry.IsDirectory)
                {
                    if (access != NinePConstants.OREAD)
                    {
                        await ErrorAsync(tag, "cannot open directory for writing", cancellationToken);
                        return;
                    }
                }
                else if (!fid.Entry.Writable && access != NinePConstants.OREAD)
                {
                    await ErrorAsync(tag, $"read_only: '{fid.Entry.AgentPath}' is read-only", cancellationToken);
                    return;
                }

                fid.Open = true;
                fid.Mode = request.Mode;
                fid.ReadBuffer = null;
                await WriteAsync(
                    new Ropen(tag, QidFor(fid.Entry), IoUnit()),
                    cancellationToken);
                return;
            }

            case MessageTypes.Tcreate:
            {
                // Plan 9 rc redirection (echo '...' > /factotum/sign) sends Tcreate on the
                // parent directory. Allow it for the existing writable RPC files (/sign, /present),
                // matching Plan 9 synthetic control-file servers.
                var request = new Tcreate(frame);
                if (!fids.TryGetValue(request.Fid, out var fid))
                {
                    await ErrorAsync(tag, "unknown fid", cancellationToken);
                    return;
                }

                if (!fid.Entry.IsDirectory)
                {
                    await ErrorAsync(tag, "not a directory", cancellationToken);
                    return;
                }

                var target = FindChild(request.Name);
                if (target is null)
                {
                    await ErrorAsync(tag, AuditDeniedPath(request.Name), cancellationToken);
                    return;
                }

                if (!target.Writable)
                {
                    await ErrorAsync(tag, $"read_only: '{target.AgentPath}' is read-only", cancellationToken);
                    return;
                }

                fid.Entry = target;
                fid.Open = true;
                fid.Mode = request.Mode;
                fid.ReadBuffer = null;
                await WriteAsync(
                    new Rcreate(tag, QidFor(target), IoUnit()),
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

                byte[] data;
                if (fid.ReadBuffer is not null && request.Offset > 0)
                {
                    data = fid.ReadBuffer;
                }
                else
                {
                    try
                    {
                        data = ReadEntryBytes(fid.Entry);
                    }
                    catch (FactotumException ex)
                    {
                        onMutated();
                        await ErrorAsync(tag, $"{ex.Code}: {ex.Message}", cancellationToken);
                        return;
                    }

                    fid.ReadBuffer = data;
                    if (!fid.Entry.IsDirectory)
                    {
                        onMutated();
                    }
                }

                var offset = request.Offset > (ulong)data.Length ? data.Length : (int)request.Offset;
                var count = Math.Min((int)request.Count, data.Length - offset);
                await WriteAsync(new Rread(tag, data.AsMemory(offset, count)), cancellationToken);
                return;
            }

            case MessageTypes.Twrite:
            {
                var request = new Twrite(frame);
                if (!fids.TryGetValue(request.Fid, out var fid) || !fid.Open)
                {
                    await ErrorAsync(tag, "fid is not open", cancellationToken);
                    return;
                }

                var access = fid.Mode & 3;
                if (!fid.Entry.Writable || access is not (NinePConstants.OWRITE or NinePConstants.ORDWR))
                {
                    await ErrorAsync(tag, $"read_only: '{fid.Entry.AgentPath}' is not open for writing", cancellationToken);
                    return;
                }

                var agent = getAgent();
                if (agent is null)
                {
                    await ErrorAsync(tag, "no_agent: mint an identity first", cancellationToken);
                    return;
                }

                var payload = Encoding.UTF8.GetString(request.Data.Span).Trim();
                try
                {
                    agent.Write(fid.Entry.AgentPath, payload, Caller);
                    fid.ReadBuffer = null;
                    onMutated();
                    await WriteAsync(new Rwrite(tag, (uint)request.Data.Length), cancellationToken);
                }
                catch (FactotumException ex)
                {
                    onMutated();
                    await ErrorAsync(tag, $"{ex.Code}: {ex.Message}", cancellationToken);
                }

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

                await WriteAsync(new Rstat(tag, StatFor(fid.Entry)), cancellationToken);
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
                await ErrorAsync(tag, "operation not supported on /factotum", cancellationToken);
                return;
        }
    }

    private byte[] ReadEntryBytes(EntrySpec entry)
    {
        if (entry.IsDirectory)
        {
            using var buffer = new MemoryStream();
            foreach (var child in FileEntries)
            {
                var stat = StatFor(child);
                var bytes = new byte[stat.Size];
                var offset = 0;
                stat.WriteTo(bytes, ref offset);
                buffer.Write(bytes);
            }

            return buffer.ToArray();
        }

        var agent = getAgent()
            ?? throw new FactotumException("no_agent", "Mint an identity first.");
        var result = agent.Read(entry.AgentPath, Caller);
        var text = result.Content ?? string.Empty;

        if (text.Length > 0 && entry.Name is "did" or "handles" or "sign" or "trace")
        {
            text = TryPrettyJson(text);
        }

        if (text.Length > 0 && !text.EndsWith('\n'))
        {
            text += "\n";
        }

        return Encoding.UTF8.GetBytes(text);
    }

    private string AuditDeniedPath(string name)
    {
        var path = "/" + name.TrimStart('/');
        var agent = getAgent();
        if (agent is null)
        {
            return $"file does not exist: '{path}'";
        }

        try
        {
            agent.Read(path, Caller);
            return $"file does not exist: '{path}'";
        }
        catch (FactotumException ex)
        {
            onMutated();
            return $"{ex.Code}: {ex.Message}";
        }
    }

    private static EntrySpec? FindChild(string name)
    {
        foreach (var entry in FileEntries)
        {
            if (string.Equals(entry.Name, name, StringComparison.Ordinal))
            {
                return entry;
            }
        }

        return null;
    }

    private static string TryPrettyJson(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            return JsonSerializer.Serialize(doc.RootElement, PrettyJson);
        }
        catch (JsonException)
        {
            return json;
        }
    }

    private uint IoUnit() => messageSize - NinePConstants.HeaderSize - 4;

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

    private static Qid QidFor(EntrySpec entry) =>
        new(entry.IsDirectory ? QidType.QTDIR : QidType.QTFILE, 0, entry.QidPath);

    private Stat StatFor(EntrySpec entry)
    {
        var now = (uint)DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        return new Stat(
            0,
            0,
            0,
            QidFor(entry),
            entry.Mode,
            now,
            startUnixTime,
            0,
            entry.Name,
            "factotum",
            "factotum",
            "factotum",
            NinePDialect.NineP2000);
    }

    private sealed record EntrySpec(
        string Name,
        string AgentPath,
        bool IsDirectory,
        bool Writable,
        uint Mode,
        ulong QidPath);

    private sealed class FidState(EntrySpec entry)
    {
        public EntrySpec Entry { get; set; } = entry;
        public bool Open { get; set; }
        public byte Mode { get; set; }
        public byte[]? ReadBuffer { get; set; }
    }
}

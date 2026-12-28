using System.Text;
using NinePSharp.Client;
using NinePSharp.Constants;
using NinePSharp.Messages;

namespace OnlineResume.NineP;

public sealed class NinePClientSession : IAsyncDisposable
{
    private readonly CancellationTokenSource cancellation = new();
    private readonly Stream clientStream;
    private readonly Stream serverStream;
    private readonly Task serverTask;
    private readonly NinePSequentialClient client;
    private readonly List<NinePMessageEvent> messages = [];
    private uint nextFid = 2;
    private bool started;

    private NinePClientSession(NinePTree tree)
    {
        (clientStream, serverStream) = DuplexPipeStream.CreatePair();
        var server = new InMemoryNinePServer(serverStream, tree, observer: message =>
        {
            messages.Add(message);
            Message?.Invoke(message);
        });
        serverTask = server.RunAsync(cancellation.Token);
        client = new NinePSequentialClient(clientStream);
    }

    public event Action<NinePMessageEvent>? Message;

    public IReadOnlyList<NinePMessageEvent> Messages => messages;

    // What one read may ask for: a reply is its data and an 11-byte header, and must fit the message size.
    private uint ReadSize => client.MessageSize - 11;

    public NinePTree Tree { get; private set; } = null!;

    public static async Task<NinePClientSession> StartAsync(NinePTree tree, CancellationToken cancellationToken = default)
    {
        var session = new NinePClientSession(tree) { Tree = tree };
        await session.client.NegotiateAsync(cancellationToken);
        await session.AttachAsync(cancellationToken);
        session.started = true;
        return session;
    }

    public async Task<string> ReadFileAsync(string path, CancellationToken cancellationToken = default)
    {
        var bytes = await ReadBytesAsync(path, cancellationToken);
        return Encoding.UTF8.GetString(bytes);
    }

    public async Task<byte[]> ReadBytesAsync(string path, CancellationToken cancellationToken = default)
    {
        var segments = NinePPath.Normalize(path).Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length > 0 && segments[0] == "resume")
        {
            segments = segments[1..];
        }

        if (segments.Length == 0)
        {
            throw new InvalidOperationException("Cannot read the tree root as a file.");
        }

        var fid = nextFid++;
        try
        {
            var walk = await client.ExchangeAsync<Rwalk>(
                tag => new Twalk(tag, 1, fid, segments),
                cancellationToken);
            if (walk.Wqid.Length != segments.Length)
            {
                throw new FileNotFoundException($"9P path not found: {path}");
            }

            await client.ExchangeAsync<Ropen>(
                tag => new Topen(tag, fid, 0),
                cancellationToken);

            using var data = new MemoryStream();
            ulong offset = 0;
            while (true)
            {
                var read = await client.ExchangeAsync<Rread>(
                    tag => new Tread(tag, fid, offset, ReadSize),
                    cancellationToken);
                if (read.Count == 0)
                {
                    break;
                }

                await data.WriteAsync(read.Data, cancellationToken);
                offset += read.Count;
            }

            return data.ToArray();
        }
        finally
        {
            await client.ExchangeAsync<Rclunk>(
                tag => new Tclunk(tag, fid),
                cancellationToken);
        }
    }


    public async Task<Qid[]> WalkAsync(string path, CancellationToken cancellationToken = default)
    {
        var segments = Segments(path);
        var fid = nextFid++;
        try
        {
            var walk = await client.ExchangeAsync<Rwalk>(
                tag => new Twalk(tag, 1, fid, segments),
                cancellationToken);
            if (walk.Wqid.Length != segments.Length)
            {
                throw new FileNotFoundException($"9P path not found: {path}");
            }

            return walk.Wqid;
        }
        finally
        {
            await client.ExchangeAsync<Rclunk>(
                tag => new Tclunk(tag, fid),
                cancellationToken);
        }
    }

    public async Task<Stat> StatAsync(string path, CancellationToken cancellationToken = default)
    {
        var segments = Segments(path);
        var fid = nextFid++;
        try
        {
            var walk = await client.ExchangeAsync<Rwalk>(
                tag => new Twalk(tag, 1, fid, segments),
                cancellationToken);
            if (walk.Wqid.Length != segments.Length)
            {
                throw new FileNotFoundException($"9P path not found: {path}");
            }

            var stat = await client.ExchangeAsync<Rstat>(
                tag => new Tstat(tag, fid),
                cancellationToken);
            return stat.Stat;
        }
        finally
        {
            await client.ExchangeAsync<Rclunk>(
                tag => new Tclunk(tag, fid),
                cancellationToken);
        }
    }

    private static string[] Segments(string path)
    {
        var segments = NinePPath.Normalize(path).Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length > 0 && segments[0] == "resume")
        {
            segments = segments[1..];
        }

        if (segments.Length == 0)
        {
            throw new InvalidOperationException("Cannot address the tree root as a file.");
        }

        return segments;
    }

    public async Task<IReadOnlyList<NinePEntry>> ListAsync(string path, CancellationToken cancellationToken = default)
    {
        var normalized = NinePPath.Normalize(path);
        var bytes = normalized is "/resume" or "/"
            ? await ReadRootDirectoryAsync(cancellationToken)
            : await ReadBytesAsync(path, cancellationToken);
        var entries = new List<NinePEntry>();
        var offset = 0;
        while (offset < bytes.Length)
        {
            var start = offset;
            var stat = new Stat(bytes, ref offset);
            if (offset <= start || stat.Size == 0)
            {
                break;
            }

            entries.Add(new NinePEntry(stat.Name, (stat.Mode & 0x80000000) != 0));
        }

        return entries;
    }

    private async Task<byte[]> ReadRootDirectoryAsync(CancellationToken cancellationToken)
    {
        var fid = nextFid++;
        try
        {
            await client.ExchangeAsync<Rwalk>(
                tag => new Twalk(tag, 1, fid, []),
                cancellationToken);
            await client.ExchangeAsync<Ropen>(
                tag => new Topen(tag, fid, 0),
                cancellationToken);

            using var data = new MemoryStream();
            ulong offset = 0;
            while (true)
            {
                var read = await client.ExchangeAsync<Rread>(
                    tag => new Tread(tag, fid, offset, ReadSize),
                    cancellationToken);
                if (read.Count == 0)
                {
                    break;
                }

                await data.WriteAsync(read.Data, cancellationToken);
                offset += read.Count;
            }

            return data.ToArray();
        }
        finally
        {
            await client.ExchangeAsync<Rclunk>(
                tag => new Tclunk(tag, fid),
                cancellationToken);
        }
    }

    public async ValueTask DisposeAsync()
    {
        if (started)
        {
            try
            {
                await client.ExchangeAsync<Rclunk>(
                    tag => new Tclunk(tag, 1),
                    CancellationToken.None);
            }
            catch
            {
                // The server may already be gone; disposal is best effort.
            }
        }

        cancellation.Cancel();
        await client.DisposeAsync();
        try
        {
            await serverTask;
        }
        catch (OperationCanceledException)
        {
        }

        await clientStream.DisposeAsync();
        await serverStream.DisposeAsync();
        cancellation.Dispose();
    }

    private async Task AttachAsync(CancellationToken cancellationToken)
    {
        await client.ExchangeAsync<Rattach>(
            tag => new Tattach(tag, 1, NinePConstants.NoFid, "scott", "/resume"),
            cancellationToken);
    }
}

public sealed record NinePEntry(string Name, bool IsDirectory);

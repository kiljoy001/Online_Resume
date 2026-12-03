using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Threading.Channels;
using NinePSharp.Constants;
using NinePSharp.Fog.Commands;
using NinePSharp.Fog.Kernel;
using NinePSharp.Fog.Rc;
using NinePSharp.Namespaces;
using OnlineResume.NineP;

namespace OnlineResume.Client.Services;

public sealed class FogTerminalSession : IAsyncDisposable
{
    private readonly Process init;
    private readonly Channel<byte> input;
    private readonly CancellationTokenSource stopping = new();
    private readonly List<Task> work = [];

    private FogTerminalSession(Process init, Channel<byte> input)
    {
        this.init = init;
        this.input = input;
    }

    public static async Task<FogTerminalSession> StartAsync(
        NinePTree tree,
        Action<string> output,
        Action<NinePMessageEvent>? observer = null)
    {
        var input = Channel.CreateUnbounded<byte>();
        var console = new BrowserConsole(output, input);
        var programs = new Dictionary<string, ProgramMain>(
            Commands.All.Where(entry => entry.Key is "echo" or "cat" or "ls" or "pwd"))
        {
            ["rc"] = RcProgram.MainAsync
        };

        var kernel = FogKernel.InMemory(
            programs,
            "glenda",
            host: new NoNetwork(),
            console: console,
            nvram: HostNvram.None);
        Process init = await kernel.BootAsync();
        var session = new FogTerminalSession(init, input);

        await WriteAsync(init, "/root/rc/lib/rcmain", RcProgram.Rcmain + "\ncd /tmp/resume\n");

        (int mountFd, int serverFd) = await init.PipeAsync();
        var server = new InMemoryNinePServer(
            new KernelFdStream(init, serverFd),
            tree,
            observer: observer);
        session.work.Add(server.RunAsync(session.stopping.Token));

        init.Fork(
            RforkFlags.Proc | RforkFlags.Fdg | RforkFlags.Nameg,
            async child =>
            {
                string? error = null;
                try
                {
                    await child.CreateAsync("/tmp/resume", NinePConstants.OREAD, 0x800001ED);
                    await child.MountAsync(mountFd, -1, "/tmp/resume", MountFlags.Replace, string.Empty);
                }
                catch (Exception failure)
                {
                    error = "fog mount: " + failure + "\n";
                }

                int consoleFd = await child.OpenAsync("/dev/cons", NinePConstants.ORDWR);
                await child.DupAsync(consoleFd, 0);
                await child.DupAsync(consoleFd, 1);
                await child.DupAsync(consoleFd, 2);
                if (error is not null)
                {
                    await child.WriteAsync(2, Encoding.UTF8.GetBytes(error));
                }

                await child.ExecAsync("/bin/rc", ["rc", "-i"]);
            });
        return session;
    }

    public async Task SendAsync(string line)
    {
        line = line.Replace("/resume", "/tmp/resume", StringComparison.Ordinal);
        foreach (byte value in Encoding.UTF8.GetBytes(line + "\n"))
        {
            await input.Writer.WriteAsync(value);
        }
    }

    private static async Task SeedTreeAsync(Process init, NinePTree tree)
    {
        foreach (NinePNode node in tree.Nodes.Values.OrderBy(node => node.Path, StringComparer.Ordinal))
        {
            string target = "/root" + node.Path;
            if (node.IsDirectory)
            {
                await EnsureDirectoryAsync(init, target);
                continue;
            }

            string? parent = Path.GetDirectoryName(target)?.Replace('\\', '/');
            if (!string.IsNullOrEmpty(parent))
            {
                await EnsureDirectoryAsync(init, parent);
            }

            int file = await init.CreateAsync(target, NinePConstants.OWRITE, 0b100_100_100);
            await init.WriteAsync(file, node.Data);
            await init.CloseAsync(file);
        }
    }

    private static async Task EnsureDirectoryAsync(Process init, string path)
    {
        try
        {
            int directory = await init.CreateAsync(path, NinePConstants.OREAD, 0x800001ED);
            await init.CloseAsync(directory);
        }
        catch (Exception)
        {
            // Already present.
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
                .Replace("\t", string.Empty)
                .Replace("/tmp/resume", "/resume"));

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

using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using DisVM;
using NinePSharp.Constants;
using NinePSharp.Fog.Kernel;
using NinePSharp.Namespaces;
using OnlineResume.NineP;

namespace OnlineResume.Client.Services;

public sealed class FogDisSession : IAsyncDisposable
{
    private readonly CancellationTokenSource stopping = new();
    private readonly Task server;

    private FogDisSession(Task server)
    {
        this.server = server;
    }

    public static async Task<FogDisSession> StartAsync(
        DomDocument document,
        byte[] moduleBytes,
        TextWriter output,
        Action<string>? status = null)
    {
        var programs = new Dictionary<string, ProgramMain>
        {
            ["dis"] = async (process, _) =>
            {
                var vm = new DisVm(WordSize.Bits32, output);
                vm.RegisterNativeModule(FogDisBridge.Create(vm, process, output));
                var module = DisModule.Load(moduleBytes, WordSize.Bits32, "domcount32.dis");
                status?.Invoke("DomCount · Bits32 · running — waiting for clicks");
                var result = await vm.RunAsync(module, 10_000_000);
                status?.Invoke($"DomCount · Bits32 · exit {result.ExitCode}");
            }
        };

        var kernel = FogKernel.InMemory(
            programs,
            "glenda",
            host: new NoNetwork(),
            console: new EmptyConsole(),
            nvram: HostNvram.None);
        Process init = await kernel.BootAsync();
        (int mountFd, int serverFd) = await init.PipeAsync();
        var serverTask = new DomNinePServer(new FogFdStream(init, serverFd), document).RunAsync();
        await init.CreateAsync("/dom", NinePConstants.OREAD, 0x800001ED);
        await init.MountAsync(mountFd, -1, "/dom", MountFlags.Replace, string.Empty);
        init.Fork(
            RforkFlags.Proc | RforkFlags.Fdg,
            child => child.ExecAsync("/bin/dis", ["dis"]));
        return new FogDisSession(serverTask);
    }

    public async ValueTask DisposeAsync()
    {
        stopping.Cancel();
        try
        {
            await server;
        }
        catch (OperationCanceledException)
        {
        }
    }

    private sealed class FogFdStream(Process process, int fd) : Stream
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
            var read = await process.ReadAsync(fd, buffer.Length, cancellationToken);
            read.Span.CopyTo(buffer.Span);
            return read.Length;
        }

        public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
            => await process.WriteAsync(fd, buffer, cancellationToken);
    }

    private sealed class EmptyConsole : HostConsole
    {
        public override void Write(ReadOnlySpan<byte> data) { }
        public override void SetTerm(bool raw) { }
        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken)
            => ValueTask.FromResult(0);
    }

    private sealed class NoNetwork : HostNetwork
    {
        public override IReadOnlyList<HostInterface> Interfaces() => [];
        public override Task<IPAddress[]> ResolveAsync(string name, AddressFamily family)
            => Task.FromResult(Array.Empty<IPAddress>());
        public override Task<string> ReverseAsync(IPAddress address) => Task.FromResult(string.Empty);
    }
}

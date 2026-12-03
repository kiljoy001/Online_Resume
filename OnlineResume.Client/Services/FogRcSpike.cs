using System.Net;
using System.Net.Sockets;
using System.Net.NetworkInformation;
using System.Text;
using NinePSharp.Constants;
using NinePSharp.Fog.Commands;
using NinePSharp.Fog.Kernel;
using NinePSharp.Fog.Rc;

namespace OnlineResume.Client.Services;

public static class FogRcSpike
{
    public static async Task<string> RunAsync(string script, CancellationToken cancellationToken = default)
    {
        var output = new StringBuilder();
        var console = new BufferConsole(output);
        var programs = new Dictionary<string, ProgramMain>(
            Commands.All.Where(entry => entry.Key is "echo" or "cat" or "ls"))
        {
            ["rc"] = RcProgram.MainAsync
        };

        var kernel = FogKernel.InMemory(
            programs,
            "none",
            host: new NoNetwork(),
            console: console,
            nvram: HostNvram.None);
        Process init = await kernel.BootAsync();

        await WriteAsync(init, "/root/rc/lib/rcmain", RcProgram.Rcmain);
        (int read, int write) = await init.PipeAsync();
        init.Fork(
            RforkFlags.Proc | RforkFlags.Fdg | RforkFlags.Nameg,
            async child =>
            {
                await child.DupAsync(write, 1);
                await child.DupAsync(write, 2);
                await child.CloseAsync(read);
                await child.ExecAsync("/bin/rc", ["rc", "-c", script]);
            });
        await init.CloseAsync(write);

        while (true)
        {
            ReadOnlyMemory<byte> block = await init.ReadAsync(read, 8192, cancellationToken).AsTask().WaitAsync(TimeSpan.FromSeconds(20), cancellationToken);
            if (block.Length == 0)
            {
                break;
            }

            output.Append(Encoding.UTF8.GetString(block.Span));
        }

        await init.WaitAsync().WaitAsync(TimeSpan.FromSeconds(20), cancellationToken);
        return output.ToString();
    }

    private static async Task WriteAsync(Process process, string path, string text)
    {
        string? directory = Path.GetDirectoryName(path)?.Replace('\\', '/');
        if (!string.IsNullOrEmpty(directory))
        {
            try
            {
                int folder = await process.CreateAsync(directory, NinePConstants.OREAD, 0x800001ED);
                await process.CloseAsync(folder);
            }
            catch (Exception)
            {
                // The boot namespace already made it.
            }
        }

        int file = await process.CreateAsync(path, NinePConstants.OWRITE, 0b110_110_110);
        await process.WriteAsync(file, Encoding.UTF8.GetBytes(text));
        await process.CloseAsync(file);
    }

    private sealed class BufferConsole(StringBuilder output) : HostConsole
    {
        public override void Write(ReadOnlySpan<byte> data) =>
            output.Append(Encoding.UTF8.GetString(data));

        public override void SetTerm(bool raw)
        {
        }

        public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken) =>
            ValueTask.FromResult(0);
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

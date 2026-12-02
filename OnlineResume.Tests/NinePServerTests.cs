using System.Text;
using NinePSharp.Client;
using NinePSharp.Constants;
using NinePSharp.Messages;
using OnlineResume.NineP;

namespace OnlineResume.Tests;

public sealed class NinePServerTests
{
    private static string DataDirectory =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "data"));

    [Fact]
    public async Task ServesTheTreeOverReal9P2000Messages()
    {
        var (clientStream, serverStream) = DuplexPipeStream.CreatePair();
        var tree = NinePTreeBuilder.BuildFromFiles(DataDirectory);
        var server = new InMemoryNinePServer(serverStream, tree);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var serverTask = server.RunAsync(cts.Token);

        try
        {
            await using var client = new NinePSequentialClient(clientStream);
            await client.NegotiateAsync(TestContext.Current.CancellationToken);

            var attach = await client.ExchangeAsync<Rattach>(
                tag => new Tattach(tag, 1, NinePConstants.NoFid, "scott", "/resume"),
                TestContext.Current.CancellationToken);
            Assert.Equal(tree.Root.QidPath, attach.Qid.Path);

            var walk = await client.ExchangeAsync<Rwalk>(
                tag => new Twalk(tag, 1, 2, ["name"]),
                TestContext.Current.CancellationToken);
            Assert.Single(walk.Wqid);

            var open = await client.ExchangeAsync<Ropen>(
                tag => new Topen(tag, 2, 0),
                TestContext.Current.CancellationToken);
            Assert.Equal(tree.Find("/resume/name")!.QidPath, open.Qid.Path);

            var read = await client.ExchangeAsync<Rread>(
                tag => new Tread(tag, 2, 0, 4096),
                TestContext.Current.CancellationToken);
            Assert.Equal("Scott J. Guyton", Encoding.UTF8.GetString(read.Data.Span));

            var stat = await client.ExchangeAsync<Rstat>(
                tag => new Tstat(tag, 2),
                TestContext.Current.CancellationToken);
            Assert.Equal("name", stat.Stat.Name);
            Assert.Equal((ulong)Encoding.UTF8.GetByteCount("Scott J. Guyton"), stat.Stat.Length);

            var error = await Assert.ThrowsAsync<NinePException>(() =>
                client.ExchangeAsync<Rwrite>(
                    tag => new Twrite(tag, 2, 0, "x"u8.ToArray()),
                    TestContext.Current.CancellationToken));
            Assert.Contains("read-only", error.Message);

            var clunk = await client.ExchangeAsync<Rclunk>(
                tag => new Tclunk(tag, 2),
                TestContext.Current.CancellationToken);
            Assert.True(clunk.Tag > 0);
        }
        finally
        {
            cts.Cancel();
            await serverTask;
        }
    }


    [Fact]
    public async Task WalksNestedPathsIncludingProfileFiles()
    {
        var (clientStream, serverStream) = DuplexPipeStream.CreatePair();
        var tree = NinePTreeBuilder.BuildFromFiles(DataDirectory);
        var server = new InMemoryNinePServer(serverStream, tree);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var serverTask = server.RunAsync(cts.Token);

        try
        {
            await using var client = new NinePSequentialClient(clientStream);
            await client.NegotiateAsync(TestContext.Current.CancellationToken);
            await client.ExchangeAsync<Rattach>(
                tag => new Tattach(tag, 1, NinePConstants.NoFid, "scott", "/resume"),
                TestContext.Current.CancellationToken);

            var profile = await client.ExchangeAsync<Rwalk>(
                tag => new Twalk(tag, 1, 2, ["profile"]),
                TestContext.Current.CancellationToken);
            Assert.Single(profile.Wqid);

            var first = await client.ExchangeAsync<Rwalk>(
                tag => new Twalk(tag, 2, 3, ["first_name"]),
                TestContext.Current.CancellationToken);
            Assert.Single(first.Wqid);

            await client.ExchangeAsync<Ropen>(
                tag => new Topen(tag, 3, 0),
                TestContext.Current.CancellationToken);
            var read = await client.ExchangeAsync<Rread>(
                tag => new Tread(tag, 3, 0, 4096),
                TestContext.Current.CancellationToken);
            Assert.Equal("Scott", Encoding.UTF8.GetString(read.Data.Span));
        }
        finally
        {
            cts.Cancel();
            await serverTask;
        }
    }

    [Fact]
    public async Task DirectoryReadsReturnStatEntries()
    {
        var (clientStream, serverStream) = DuplexPipeStream.CreatePair();
        var tree = NinePTreeBuilder.BuildFromFiles(DataDirectory);
        var server = new InMemoryNinePServer(serverStream, tree);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var serverTask = server.RunAsync(cts.Token);

        try
        {
            await using var client = new NinePSequentialClient(clientStream);
            await client.NegotiateAsync(TestContext.Current.CancellationToken);
            await client.ExchangeAsync<Rattach>(
                tag => new Tattach(tag, 1, NinePConstants.NoFid, "scott", "/resume"),
                TestContext.Current.CancellationToken);
            await client.ExchangeAsync<Rwalk>(
                tag => new Twalk(tag, 1, 2, []),
                TestContext.Current.CancellationToken);
            await client.ExchangeAsync<Ropen>(
                tag => new Topen(tag, 2, 0),
                TestContext.Current.CancellationToken);

            var read = await client.ExchangeAsync<Rread>(
                tag => new Tread(tag, 2, 0, 4096),
                TestContext.Current.CancellationToken);

            Assert.True(read.Count > 0);
            Assert.True(read.Count <= 4096);
        }
        finally
        {
            cts.Cancel();
            await serverTask;
        }
    }

    [Fact]
    public async Task UnknownFidAndWritePathsAreRejected()
    {
        var (clientStream, serverStream) = DuplexPipeStream.CreatePair();
        var tree = NinePTreeBuilder.BuildFromFiles(DataDirectory);
        var server = new InMemoryNinePServer(serverStream, tree);
        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(10));
        var serverTask = server.RunAsync(cts.Token);

        try
        {
            await using var client = new NinePSequentialClient(clientStream);
            await client.NegotiateAsync(TestContext.Current.CancellationToken);

            var error = await Assert.ThrowsAsync<NinePException>(() =>
                client.ExchangeAsync<Rwalk>(
                    tag => new Twalk(tag, 99, 100, ["name"]),
                    TestContext.Current.CancellationToken));
            Assert.Contains("unknown fid", error.Message);
        }
        finally
        {
            cts.Cancel();
            await serverTask;
        }
    }
}

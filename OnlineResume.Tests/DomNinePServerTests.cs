using System.Text;
using NinePSharp.Client;
using NinePSharp.Constants;
using NinePSharp.Messages;
using OnlineResume.Client.Services;
using OnlineResume.NineP;

namespace OnlineResume.Tests;

public sealed class DomNinePServerTests
{
    [Fact]
    public async Task TextFileIsPinnedByWalkAndAcceptsWrites()
    {
        await using var session = DomNinePSession.Create();
        var client = new NinePSequentialClient(session.ClientStream);
        var ct = TestContext.Current.CancellationToken;
        await client.NegotiateAsync(ct);
        await client.ExchangeAsync<Rattach>(tag => new Tattach(tag, 1, NinePConstants.NoFid, "none", "/dom"), ct);

        var walk = await client.ExchangeAsync<Rwalk>(
            tag => new Twalk(tag, 1, 2, ["html", "body", "div[1]", "span[1]", "text"]), ct);
        Assert.Equal(5, walk.Wqid.Length);
        await client.ExchangeAsync<Ropen>(tag => new Topen(tag, 2, 2), ct);
        await client.ExchangeAsync<Rwrite>(
            tag => new Twrite(tag, 2, 0, Encoding.UTF8.GetBytes("7")), ct);

        Assert.Equal("7", session.Document.Text);
        await client.ExchangeAsync<Rread>(tag => new Tread(tag, 2, 0, 16), ct);
    }
}

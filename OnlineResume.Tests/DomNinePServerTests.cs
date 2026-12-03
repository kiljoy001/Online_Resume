using System.Text;
using NinePSharp.Client;
using NinePSharp.Constants;
using NinePSharp.Messages;
using OnlineResume.Client.Services;

namespace OnlineResume.Tests;

public sealed class DomNinePServerTests
{
    [Fact]
    public async Task TextWritesAndBlockingEventReadsUseTheNinePTree()
    {
        var session = DomNinePSession.Create();
        var client = session.Client;
        await client.VersionAsync(8192, "9P2000");
        uint root = client.GetNextFid();
        await client.AttachAsync(root, NinePConstants.NoFid, "none", "/");

        uint text = client.GetNextFid();
        var textWalk = await client.WalkAsync(root, text, ["html", "body", "div[1]", "span[1]", "text"]);
        Assert.Equal(5, textWalk.Wqid.Length);
        await client.OpenAsync(text, NinePConstants.OWRITE);
        await client.WriteAsync(text, 0, Encoding.UTF8.GetBytes("7"));
        Assert.Equal("7", session.Document.Text);

        uint evt = client.GetNextFid();
        var eventWalk = await client.WalkAsync(root, evt, ["html", "body", "div[1]", "button[1]", "event"]);
        Assert.Equal(5, eventWalk.Wqid.Length);
        await client.OpenAsync(evt, NinePConstants.OREAD);
        var pending = client.ReadAsync(evt, 0, 64);
        await Task.Delay(50, TestContext.Current.CancellationToken);
        session.Document.Click();
        var read = await pending;
        Assert.Equal("click\n", Encoding.UTF8.GetString(read.Data.ToArray()));
    }
}

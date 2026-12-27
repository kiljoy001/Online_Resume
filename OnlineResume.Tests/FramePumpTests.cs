using OnlineResume.Client.Services;

namespace OnlineResume.Tests;

// The race behind a level-up panel that stayed on screen: the game's last
// frame came in while the one before it was still being presented, and was
// dropped.  Each test holds a present open with a gate to make that
// interleaving happen every time.
public class FramePumpTests
{
    [Fact]
    public async Task AFrameThatArrivesDuringAPresentIsPresentedAfterIt()
    {
        var pump = new FramePump();
        var gate = new TaskCompletionSource();
        var screen = "battle";
        var drawn = "level-up";
        var shown = new List<string>();

        async Task<bool> Present()
        {
            var frame = drawn;
            if (shown.Count == 0)
                await gate.Task;
            shown.Add(frame);
            screen = frame;
            return true;
        }

        var first = pump.RequestAsync(Present);
        Assert.True(pump.Presenting);
        drawn = "explore";
        await pump.RequestAsync(Present);
        gate.SetResult();
        await first;

        Assert.Equal(new[] { "level-up", "explore" }, shown);
        Assert.Equal("explore", screen);
        Assert.False(pump.Presenting);
    }

    [Fact]
    public async Task FramesThatArriveTogetherArePresentedOnceMore()
    {
        var pump = new FramePump();
        var gate = new TaskCompletionSource();
        var runs = 0;

        async Task<bool> Present()
        {
            runs++;
            if (runs == 1)
                await gate.Task;
            return true;
        }

        var first = pump.RequestAsync(Present);
        for (var i = 0; i < 5; i++)
            await pump.RequestAsync(Present);
        gate.SetResult();
        await first;

        Assert.Equal(2, runs);
    }

    [Fact]
    public async Task AFrameWithNothingWaitingIsPresentedOnce()
    {
        var pump = new FramePump();
        var runs = 0;
        await pump.RequestAsync(() => { runs++; return Task.FromResult(true); });
        await pump.RequestAsync(() => { runs++; return Task.FromResult(true); });
        Assert.Equal(2, runs);
    }

    [Fact]
    public async Task NothingToPresentEndsThePump()
    {
        var pump = new FramePump();
        var gate = new TaskCompletionSource();
        var runs = 0;

        async Task<bool> Present()
        {
            runs++;
            if (runs == 1)
                await gate.Task;
            return false;
        }

        var first = pump.RequestAsync(Present);
        await pump.RequestAsync(Present);
        gate.SetResult();
        await first;

        Assert.Equal(1, runs);
        Assert.False(pump.Presenting);
    }

    [Fact]
    public async Task AFailedPresentDoesNotStopTheNextFrame()
    {
        var pump = new FramePump();
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            pump.RequestAsync(() => throw new InvalidOperationException("device lost")));
        Assert.False(pump.Presenting);

        var runs = 0;
        await pump.RequestAsync(() => { runs++; return Task.FromResult(true); });
        Assert.Equal(1, runs);
    }
}

namespace OnlineResume.Client.Services;

/// <summary>
/// Presents the game's frames one at a time without losing the last one.
/// A frame asked for while another is being presented is not dropped: the
/// presenter runs again once the first is done, and takes whatever is
/// newest then.  The game draws only when something changes, so a frame
/// dropped here would leave the old one (a level-up panel) on screen until
/// the next input.
/// </summary>
public sealed class FramePump
{
    private bool presenting;
    private bool again;

    /// <summary>Whether a present is under way.</summary>
    public bool Presenting => presenting;

    /// <summary>
    /// Present now, or, if a present is under way, have it run once more
    /// when it is done.  <paramref name="present"/> returns false when there
    /// was nothing to present.
    /// </summary>
    public async Task RequestAsync(Func<Task<bool>> present)
    {
        if (presenting)
        {
            again = true;
            return;
        }
        presenting = true;
        try
        {
            do
            {
                again = false;
                if (!await present())
                    break;
            } while (again);
        }
        finally
        {
            presenting = false;
        }
    }
}

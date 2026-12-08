namespace OnlineResume.Client.Services;

/// <summary>
/// Reusable C# state controller for an interactive Plan 9 <c>rc</c> terminal
/// in the browser (scrollback buffer, prompt draft, command history, and
/// transport dispatch). Pair with <c>RcTerminal.razor</c> to embed an
/// interactive <c>rc</c> prompt on any page.
/// </summary>
public sealed class BrowserRcTerminal
{
    private const int MaxScrollbackChars = 200_000;
    private const int TrimmedScrollbackChars = 64_000;

    private readonly object _gate = new();
    private readonly List<string> _history = [];
    private string _output;
    private string _draft = string.Empty;

    public BrowserRcTerminal(string banner = "", string prompt = "% ")
    {
        Prompt = prompt;
        _output = banner;
    }

    /// <summary>Prompt prefix rendered before the live input line.</summary>
    public string Prompt { get; }

    /// <summary>Current scrollback text.</summary>
    public string Output
    {
        get
        {
            lock (_gate)
            {
                return _output;
            }
        }
    }

    /// <summary>Current uncommitted input line at the prompt.</summary>
    public string Draft
    {
        get
        {
            lock (_gate)
            {
                return _draft;
            }
        }
    }

    /// <summary>Command history executed in this terminal.</summary>
    public IReadOnlyList<string> History
    {
        get
        {
            lock (_gate)
            {
                return _history.ToArray();
            }
        }
    }

    /// <summary>Raised whenever scrollback or draft text changes.</summary>
    public event Action? Changed;

    /// <summary>Appends raw output from the shell or kernel console.</summary>
    public void Append(string text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return;
        }

        lock (_gate)
        {
            _output += text;
            if (_output.Length > MaxScrollbackChars)
            {
                _output = _output[^TrimmedScrollbackChars..];
            }
        }

        Changed?.Invoke();
    }

    /// <summary>Updates the live draft text shown at the prompt.</summary>
    public void SetDraft(string value)
    {
        lock (_gate)
        {
            _draft = value ?? string.Empty;
        }

        Changed?.Invoke();
    }

    /// <summary>Resets scrollback and draft (for example when minting a new identity).</summary>
    public void Reset(string banner = "")
    {
        lock (_gate)
        {
            _output = banner;
            _draft = string.Empty;
            _history.Clear();
        }

        Changed?.Invoke();
    }

    /// <summary>
    /// Echoes <paramref name="command"/> at the prompt, clears the draft,
    /// records history, and forwards the line to <paramref name="sendAsync"/>.
    /// </summary>
    public async Task RunAsync(string command, Func<string, Task> sendAsync)
    {
        ArgumentNullException.ThrowIfNull(sendAsync);

        var line = command?.Trim() ?? string.Empty;
        if (line.Length == 0)
        {
            return;
        }

        lock (_gate)
        {
            if (_output.Length > 0 && !_output.EndsWith('\n'))
            {
                _output += "\n";
            }

            _output += Prompt + line + "\n";
            _draft = string.Empty;
            _history.Add(line);
        }

        Changed?.Invoke();

        try
        {
            await sendAsync(line);
        }
        catch (Exception ex)
        {
            Append("error: " + ex.Message + "\n");
        }
    }
}

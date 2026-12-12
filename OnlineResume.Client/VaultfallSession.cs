using System.Text;
using DisVM;
using Draw9;
using Draw9.NineP;
using NinePSharp.Client;

namespace OnlineResume.Client;

/// <summary>
/// Runs the Vaultfall .dis modules against a draw9 device exposed as
/// /dev/draw and /dev/mouse, with /data mounted from the game tables.
/// The Limbo program is unchanged: it opens /dev/draw/new, writes draw9
/// batches to /dev/draw/&lt;id&gt;/data, and blocks on /dev/mouse.
/// </summary>
public sealed class VaultfallSession : IAsyncDisposable
{
    public const int Width = 640;
    public const int Height = 480;

    private static readonly string[] Modules =
    [
        "rng", "vtab", "rules", "data", "battle", "explore", "material",
        "room", "view", "creature", "trail", "loot", "save", "input",
        "draw9", "ui", "screen", "game", "flow", "dialog", "battleui",
        "rumor", "rumor9p", "history",
    ];

    private static readonly string[] Tables =
    [
        "abilities.tab", "affixes.tab", "callings.tab", "dialog.tab",
        "effects.tab", "encounters.tab", "enemies.tab", "floors.tab",
        "items.tab", "materials.tab", "names.tab", "npcs.tab",
        "rarities.tab", "rumors.tab", "town.tab",
    ];

    private readonly CancellationTokenSource _cancellation = new();
    private readonly List<Task> _servers = [];
    private readonly Draw9Device _device;
    private readonly DisVm _vm;
    private readonly StringWriter _output;
    private readonly bool _use3d;
    private readonly Func<string, string, string, CancellationToken, Task<string>>? _npcGenerator;
    private Task? _run;
    private bool _disposed;

    private VaultfallSession(Draw9Device device, DisVm vm, StringWriter output,
        bool use3d,
        Func<string, string, string, CancellationToken, Task<string>>? npcGenerator)
    {
        _device = device;
        _vm = vm;
        _output = output;
        _use3d = use3d;
        _npcGenerator = npcGenerator;
        _device.FrameReady += session => FrameReady?.Invoke(session);
        _device.SceneChanged += scene => SceneChanged?.Invoke(scene);
    }

    public Draw9Device Device => _device;
    public DisVm Vm => _vm;
    public Draw9Scene Scene => _device.Scene;
    public bool Use3d => _use3d;

    public string Diagnostics
    {
        get
        {
            int commands = 0;
            double execMs = 0;
            foreach (var session in _device.Sessions.Values)
            {
                commands += (int)session.Commands;
                if (session.LastExecuteMs > execMs) execMs = session.LastExecuteMs;
            }
            return $"commands={commands} writes={_device.DataWrites} bytes={_device.DataBytes}" +
                $" exec={execMs:0.0}ms errors={_device.ExecuteFailures}" +
                (string.IsNullOrEmpty(_device.LastDataError) ? "" : $" last={_device.LastDataError}") +
                (string.IsNullOrEmpty(ExitMessage) ? "" : $" exit={ExitMessage}");
        }
    }

    public string OutputText => _output.ToString();

    /// <summary>Raised when a draw batch completed and a frame should present.</summary>
    public event Action<Draw9Session>? FrameReady;

    /// <summary>Raised when the Limbo program writes a new 3D scene record.</summary>
    public event Action<Draw9Scene>? SceneChanged;

    /// <summary>Set when the Limbo program exits or faults.</summary>
    public string? ExitMessage { get; private set; }

    public int ExitCode { get; private set; }

    public bool Running => _run is { IsCompleted: false };
    public bool NpcLlmReady { get; set; }

    public static async Task<VaultfallSession> StartAsync(HttpClient http,
        StringWriter output, int width = Width, int height = Height,
        bool use3d = false,
        Func<string, string, string, CancellationToken, Task<string>>? npcGenerator = null,
        CancellationToken cancellationToken = default)
    {
        var device = new Draw9Device(width, height,
            () => new Draw9WebGpuTarget(width, height));
        var vm = new DisVm(WordSize.Bits64, output);
        vm.RegisterNativeModule(SysNative.Create(output, "/", new MemoryStream()));

        var session = new VaultfallSession(device, vm, output, use3d, npcGenerator);
        await session.MountDevicesAsync(http, cancellationToken).ConfigureAwait(false);
        await session.LoadModulesAsync(http, cancellationToken).ConfigureAwait(false);
        return session;
    }

    private async Task MountDevicesAsync(HttpClient http, CancellationToken cancellationToken)
    {
        var (devClientStream, devServerStream) = DuplexPipeStream.CreatePair();
        var devServer = new NinePFileServer(devServerStream, _device.Root);
        _servers.Add(devServer.RunAsync(_cancellation.Token));
        var devClient = new NinePClient(devClientStream);
        await _vm.Mount9PAsync("/dev", devClient).ConfigureAwait(false);

        var files = new List<NinePNode>();
        uint qid = 0x9000;
        foreach (string table in Tables)
        {
            var bytes = await http.GetByteArrayAsync($"data/vaultfall/{table}",
                cancellationToken).ConfigureAwait(false);
            files.Add(new NinePMemoryFile(table, qid++, bytes));
        }

        var dataRoot = new NinePDirectory("data", 0x8FFF, files.ToArray());
        var (dataClientStream, dataServerStream) = DuplexPipeStream.CreatePair();
        var dataServer = new NinePFileServer(dataServerStream, dataRoot);
        _servers.Add(dataServer.RunAsync(_cancellation.Token));
        var dataClient = new NinePClient(dataClientStream);
        await _vm.Mount9PAsync("/data", dataClient).ConfigureAwait(false);

        // The game writes its two save slots under /n/private/vaultfall.
        // Give it a small writable in-memory tree for the browser session.
        var save0 = new NinePMemoryWritable("save.0", 0xB000);
        var save1 = new NinePMemoryWritable("save.1", 0xB001);
        var saveCur = new NinePMemoryWritable("save.cur", 0xB002);
        var saveRoot = new NinePDirectory("vaultfall", 0xAFFF,
            save0, save1, saveCur);
        var (saveClientStream, saveServerStream) = DuplexPipeStream.CreatePair();
        var saveServer = new NinePFileServer(saveServerStream, saveRoot);
        _servers.Add(saveServer.RunAsync(_cancellation.Token));
        var saveClient = new NinePClient(saveClientStream);
        await _vm.Mount9PAsync("/n/private/vaultfall", saveClient)
            .ConfigureAwait(false);

        if (_npcGenerator is not null)
        {
            var envFile = new NinePMemoryFile("VAULT_RUMOR9P", 0xC001,
                Encoding.UTF8.GetBytes("local\n"));
            var envRoot = new NinePDirectory("env", 0xC000, envFile);
            var (envClientStream, envServerStream) = DuplexPipeStream.CreatePair();
            var envServer = new NinePFileServer(envServerStream, envRoot);
            _servers.Add(envServer.RunAsync(_cancellation.Token));
            var envClient = new NinePClient(envClientStream);
            await _vm.Mount9PAsync("/env", envClient).ConfigureAwait(false);

            var rumorState = new RumorBridgeState(this, _npcGenerator, _cancellation.Token);
            var rumorRoot = new NinePDirectory("vaultrumor", 0xCFFF,
                new RumorWriteNode("world", 0xD001, rumorState.SetWorld),
                new RumorWriteNode("ctl", 0xD002, rumorState.SetCtl),
                new RumorWriteNode("prompt", 0xD003, rumorState.SetPrompt),
                new RumorReadNode("info", 0xD004, rumorState.GetInfo),
                new RumorReadNode("stream", 0xD005, rumorState.GetStream));
            var (rumorClientStream, rumorServerStream) = DuplexPipeStream.CreatePair();
            var rumorServer = new NinePFileServer(rumorServerStream, rumorRoot);
            _servers.Add(rumorServer.RunAsync(_cancellation.Token));
            var rumorClient = new NinePClient(rumorClientStream);
            await _vm.Mount9PAsync("/n/vaultrumor", rumorClient).ConfigureAwait(false);
        }
    }

    private sealed class RumorBridgeState
    {
        private readonly VaultfallSession _session;
        private readonly Func<string, string, string, CancellationToken, Task<string>> _gen;
        private readonly CancellationToken _ct;
        private string _world = "";
        private string _persona = "";
        private string _stream = "";
        private volatile bool _generating;

        public RumorBridgeState(
            VaultfallSession session,
            Func<string, string, string, CancellationToken, Task<string>> gen,
            CancellationToken ct)
        {
            _session = session;
            _gen = gen;
            _ct = ct;
        }

        public void SetWorld(string text) => _world = text;

        public void SetCtl(string text)
        {
            var t = text.Trim();
            if (t.StartsWith("sys ", StringComparison.Ordinal))
                _persona = t[4..].Trim();
        }

        public void SetPrompt(string prompt)
        {
            if (!_session.NpcLlmReady)
            {
                _generating = false;
                _stream = "";
                return;
            }
            _generating = true;
            _stream = "";
            string w = _world, p = _persona;
            _ = Task.Run(async () =>
            {
                try
                {
                    var reply = await _gen(w, p, prompt, _ct).ConfigureAwait(false);
                    _stream = reply ?? "";
                }
                catch
                {
                    _stream = "";
                }
                finally
                {
                    _generating = false;
                }
            }, _ct);
        }

        public string GetInfo() => !_session.NpcLlmReady
            ? "Status: OFFLINE\n"
            : _generating ? "Status: GENERATING\n" : "Status: IDLE\n";
        public string GetStream() => _stream;
    }

    private sealed class RumorWriteNode(string name, ulong qidPath, Action<string> onWrite)
        : NinePNode(name, qidPath)
    {
        public override uint Mode => 0x1B6u;

        public override Task<uint> WriteAsync(NinePFid fid, ulong offset,
            ReadOnlyMemory<byte> data, CancellationToken cancellationToken)
        {
            onWrite(Encoding.UTF8.GetString(data.Span));
            return Task.FromResult((uint)data.Length);
        }
    }

    private sealed class RumorReadNode(string name, ulong qidPath, Func<string> onRead)
        : NinePNode(name, qidPath)
    {
        public override uint Mode => 0x124u;

        public override Task<ReadOnlyMemory<byte>> ReadAsync(NinePFid fid, ulong offset,
            uint count, CancellationToken cancellationToken)
        {
            var bytes = Encoding.UTF8.GetBytes(onRead());
            if (offset >= (ulong)bytes.Length)
                return Task.FromResult(ReadOnlyMemory<byte>.Empty);
            int at = (int)offset;
            int n = (int)Math.Min(count, (uint)(bytes.Length - at));
            return Task.FromResult<ReadOnlyMemory<byte>>(bytes.AsMemory(at, n));
        }
    }

    private const string AssetVersion = "3";

    private async Task LoadModulesAsync(HttpClient http, CancellationToken cancellationToken)
    {
        foreach (string name in Modules)
        {
            var bytes = await http.GetByteArrayAsync($"dis/lib/vault/{name}.dis?v={AssetVersion}",
                cancellationToken).ConfigureAwait(false);
            _vm.RegisterModule($"/dis/lib/vault/{name}.dis",
                DisModule.Load(bytes, WordSize.Bits64, name + ".dis"));
        }

        var vault = await http.GetByteArrayAsync($"dis/vault/vaultfall.dis?v={AssetVersion}",
            cancellationToken).ConfigureAwait(false);
        _vm.RegisterModule(DisModule.Load(vault, WordSize.Bits64, "vaultfall.dis"));
    }

    /// <summary>Start the Limbo program once the caller has subscribed to frames.</summary>
    public void Run()
    {
        if (_run is null) Start();
    }

    private void Start()
    {
        if (!_vm.TryResolveModule("Vaultfall", out var module))
            throw new DisRuntimeException("Vaultfall module was not registered");
        _run = RunGuardedAsync(module);
    }

    private async Task RunGuardedAsync(DisModule module)
    {
        try
        {
            var args = _use3d ? new[] { "vaultfall", "-3d" } : ["vaultfall"];
            var result = await _vm.RunAsync(module, long.MaxValue, args)
                .ConfigureAwait(false);
            ExitCode = result.ExitCode;
            ExitMessage = result.ExitMessage;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error);
            ExitCode = 1;
            var modName = _vm.CurrentFrame?.Module.Name ?? "?";
            ExitMessage = $"{error.GetType().Name}: {error.Message} in {modName} at pc {_vm.Pc}";
        }
    }

    /// <summary>Wait until the Limbo program exits, for tests and headless runs.</summary>
    public Task WaitAsync() => _run ?? Task.CompletedTask;

    public string LastMouse { get; private set; } = "";

    public void PostDown(int x, int y)
    {
        LastMouse = $"down {x} {y}";
        _device.Mouse.Post(LastMouse);
    }

    public void PostUp(int x, int y)
    {
        LastMouse = $"up {x} {y}";
        _device.Mouse.Post(LastMouse);
    }



    public void PostKey(string key)
    {
        // Vaultfall reads input lines from /dev/mouse; keep /dev/kbd in
        // sync for applets that use the separate device.
        var line = $"key {key}";
        _device.Mouse.Post(line);
        _device.Kbd.Post(line);
    }

    public void PostScreen(int width, int height) => _device.Mouse.Post($"screen {width} {height}");

    public async ValueTask DisposeAsync()
    {
        if (_disposed) return;
        _disposed = true;
        await _cancellation.CancelAsync().ConfigureAwait(false);
        if (_run is not null)
        {
            // A VM blocked on /dev/mouse may not observe cancellation; do not
            // let a restart hang the page waiting for it.
            await Task.WhenAny(_run, Task.Delay(1000)).ConfigureAwait(false);
        }

        foreach (var server in _servers)
            await Task.WhenAny(server, Task.Delay(1000)).ConfigureAwait(false);

        _cancellation.Dispose();
    }
}

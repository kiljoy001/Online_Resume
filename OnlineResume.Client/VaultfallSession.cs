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
        "draw9", "icons", "keepers", "ui", "screen", "game", "flow", "dialog", "battleui",
        "rumor", "spice", "history", "pub", "lore", "folk", "event",
    ];

    private static readonly string[] Tables =
    [
        "abilities.tab", "affixes.tab", "callings.tab", "combos.tab", "dialog.tab",
        "effects.tab", "encounters.tab", "enemies.tab", "floors.tab",
        "items.tab", "materials.tab", "names.tab", "npcs.tab", "spice.tab", "events.tab", "nouns.tab",
        "rarities.tab", "rumors.tab", "town.tab", "portraits.bin",
    ];

    private readonly CancellationTokenSource _cancellation = new();
    private readonly List<Task> _servers = [];
    private readonly Draw9Device _device;
    private readonly DisVm _vm;
    private readonly StringWriter _output;
    private readonly bool _use3d;
    private Task? _run;
    private bool _disposed;

    private VaultfallSession(Draw9Device device, DisVm vm, StringWriter output,
        bool use3d)
    {
        _device = device;
        _vm = vm;
        _output = output;
        _use3d = use3d;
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

    public static async Task<VaultfallSession> StartAsync(HttpClient http,
        IVaultStore store, StringWriter output, int width = Width, int height = Height,
        bool use3d = false, IProgress<(int Done, int Total)>? progress = null,
        CancellationToken cancellationToken = default)
    {
        var device = new Draw9Device(width, height,
            () => new Draw9WebGpuTarget(width, height));
        var vm = new DisVm(WordSize.Bits64, output)
        {
            // The browser runs the VM on its one thread: after 8 ms of Dis
            // code, give the page its turn, so a long step or a collection
            // does not hold off its frames, its music or its input.
            YieldToHost = async () => await Task.Yield(),
            YieldAfter = TimeSpan.FromMilliseconds(8),
        };
        vm.RegisterNativeModule(SysNative.Create(output, "/", new MemoryStream()));

        var session = new VaultfallSession(device, vm, output, use3d);
        var files = await FetchAsync(http, progress, cancellationToken).ConfigureAwait(false);
        await session.MountDevicesAsync(files, store).ConfigureAwait(false);
        session.LoadModules(files);
        return session;
    }

    /// <summary>
    /// Fetch every table and module the game needs, all at once: one after
    /// another, each waited a round trip of its own, which a phone feels.
    /// </summary>
    private static async Task<Dictionary<string, byte[]>> FetchAsync(HttpClient http,
        IProgress<(int Done, int Total)>? progress, CancellationToken cancellationToken)
    {
        string[] paths =
        [
            .. Tables.Select(TablePath), .. Modules.Select(ModulePath), ProgramPath,
        ];
        int done = 0;
        progress?.Report((0, paths.Length));
        var bodies = await Task.WhenAll(paths.Select(async path =>
        {
            var bytes = await http.GetByteArrayAsync(path, cancellationToken).ConfigureAwait(false);
            progress?.Report((Interlocked.Increment(ref done), paths.Length));
            return bytes;
        })).ConfigureAwait(false);
        return paths.Zip(bodies).ToDictionary(p => p.First, p => p.Second);
    }

    private static string TablePath(string table) => $"data/vaultfall/{table}";
    private static string ModulePath(string name) => $"dis/lib/vault/{name}.dis?v={AssetVersion}";
    private const string ProgramPath = $"dis/vault/vaultfall.dis?v={AssetVersion}";

    private async Task MountDevicesAsync(Dictionary<string, byte[]> fetched, IVaultStore store)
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
            files.Add(new NinePMemoryFile(table, qid++, fetched[TablePath(table)]));
        }

        var dataRoot = new NinePDirectory("data", 0x8FFF, files.ToArray());
        var (dataClientStream, dataServerStream) = DuplexPipeStream.CreatePair();
        var dataServer = new NinePFileServer(dataServerStream, dataRoot);
        _servers.Add(dataServer.RunAsync(_cancellation.Token));
        var dataClient = new NinePClient(dataClientStream);
        await _vm.Mount9PAsync("/data", dataClient).ConfigureAwait(false);

        // The game writes its two save slots under /n/private/vaultfall.
        // They are kept in the store as they are written.
        var save0 = new VaultSaveFile("save.0", 0xB000, store);
        var save1 = new VaultSaveFile("save.1", 0xB001, store);
        var saveCur = new VaultSaveFile("save.cur", 0xB002, store);
        // What the player's parties have done, told in the public house; it
        // outlives the run.
        var deeds = new VaultSaveFile("deeds", 0xB003, store);
        var saveRoot = new NinePDirectory("vaultfall", 0xAFFF,
            save0, save1, saveCur, deeds);
        var (saveClientStream, saveServerStream) = DuplexPipeStream.CreatePair();
        var saveServer = new NinePFileServer(saveServerStream, saveRoot);
        _servers.Add(saveServer.RunAsync(_cancellation.Token));
        var saveClient = new NinePClient(saveClientStream);
        await _vm.Mount9PAsync("/n/private/vaultfall", saveClient)
            .ConfigureAwait(false);
    }

    private const string AssetVersion = "23";

    private void LoadModules(Dictionary<string, byte[]> fetched)
    {
        foreach (string name in Modules)
        {
            _vm.RegisterModule($"/dis/lib/vault/{name}.dis",
                DisModule.Load(fetched[ModulePath(name)], WordSize.Bits64, name + ".dis"));
        }

        _vm.RegisterModule(DisModule.Load(fetched[ProgramPath], WordSize.Bits64, "vaultfall.dis"));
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
            // The game's own clock starts from nothing at each visit, so it is given its chance.
            string seed = "-seed=" + Random.Shared.Next(1, int.MaxValue);
            string[] args = _use3d ? ["vaultfall", seed, "-3d"] : ["vaultfall", seed];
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

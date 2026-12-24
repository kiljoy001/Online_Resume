using System.Diagnostics;
using System.Text;
using DisVM;

namespace OnlineResume.Client.Services;

public sealed record JsvmRunResult(bool Ok, string Output, string Detail, long Instructions, long ElapsedMs);

/// <summary>
/// Runs the native Limbo jsvm compiler (jsbc.dis) and interpreter (jsvm.dis)
/// inside a browser-hosted DisVM instance with SysMemoryNative and MathNative.
/// </summary>
public sealed class JsvmSandbox
{
    private readonly HttpClient _http;
    private Task<Assets>? _assets;
    private const int CompileTimeoutMs = 10_000;
    private const int RunTimeoutMs = 20_000;

    public JsvmSandbox(HttpClient http) => _http = http;

    private Task<Assets> LoadAsync() => _assets ??= LoadCoreAsync();

    private async Task<Assets> LoadCoreAsync()
    {
        async Task<byte[]> Get(string path) => await _http.GetByteArrayAsync(path);

        string[] names = ["jsvm", "jsmeta", "jsread", "jscomp", "jsbc", "daytime"];
        byte[][] bytes = await Task.WhenAll(names.Select(n => Get($"/dis/jsvm/{n}.dis")));
        var modules = new Dictionary<string, DisModule>(StringComparer.Ordinal);
        for (int i = 0; i < names.Length; i++)
            modules[names[i]] = DisModule.Load(bytes[i], WordSize.Bits64, $"{names[i]}.dis");

        byte[][] lib = await Task.WhenAll(
            Get("/dis/jsvm/lib/regexprops"),
            Get("/dis/jsvm/lib/tzdata"),
            Get("/dis/jsvm/lib/tzdata.links"));

        return new Assets(modules, lib[0], lib[1], lib[2]);
    }

    private sealed record Assets(
        Dictionary<string, DisModule> Modules,
        byte[] RegexProps,
        byte[] TzData,
        byte[] TzDataLinks);

    private static DisVm NewVm(TextWriter output, Assets assets, Dictionary<string, byte[]> files)
    {
        var vm = new DisVm(WordSize.Bits64, output);
        vm.RegisterNativeModule(SysMemoryNative.Create(output, files));
        vm.RegisterNativeModule(MathNative.Create());
        foreach (var (name, module) in assets.Modules)
        {
            string path = name == "daytime" ? "/dis/lib/daytime.dis" : $"/dis/{name}.dis";
            vm.RegisterModule(path, module);
        }
        return vm;
    }

    private static async Task<(DisExecutionResult Result, bool TimedOut)> RunLimited(
        DisVm vm, DisModule module, long budget, string[] args, int timeoutMs)
    {
        var task = vm.RunAsync(module, budget, args);
        var winner = await Task.WhenAny(task, Task.Delay(timeoutMs));
        if (ReferenceEquals(winner, task))
            return (await task, false);
        vm.Kill("timeout");
        return (await task, true);
    }

    public async Task<JsvmRunResult> RunJavaScriptAsync(string source, int instructionBudget = 120_000_000)
    {
        var assets = await LoadAsync();
        var files = new Dictionary<string, byte[]>(StringComparer.Ordinal)
        {
            ["/lib/regexprops"] = assets.RegexProps,
            ["/lib/tzdata"] = assets.TzData,
            ["/lib/tzdata.links"] = assets.TzDataLinks,
            ["/src/main.js"] = Encoding.UTF8.GetBytes(source),
        };

        var output = new StringWriter();
        var vm = NewVm(output, assets, files);
        var sw = Stopwatch.StartNew();
        long ins = 0;

        try
        {
            var compile = await RunLimited(vm, assets.Modules["jsbc"], 30_000_000,
                ["jsbc", "/src/main.js", "/src/main.bc"], CompileTimeoutMs);
            ins += compile.Result.InstructionsExecuted;
            if (compile.TimedOut || compile.Result.ExitCode != 0)
            {
                return new JsvmRunResult(false, output.ToString(),
                    CaseDetail(compile.TimedOut, compile.Result, ins, sw.ElapsedMilliseconds), ins, sw.ElapsedMilliseconds);
            }

            var run = await RunLimited(vm, assets.Modules["jsvm"], instructionBudget,
                ["jsvm", "/src/main.bc"], RunTimeoutMs);
            ins += run.Result.InstructionsExecuted;
            string text = output.ToString();
            bool jsFailed = text.Contains("test: uncaught", StringComparison.Ordinal) ||
                            text.Contains("test: failed at", StringComparison.Ordinal) ||
                            text.Contains("jsvm: ", StringComparison.Ordinal);
            bool ok = !run.TimedOut && run.Result.ExitCode == 0 && !jsFailed;
            return new JsvmRunResult(ok, text,
                CaseDetail(run.TimedOut, run.Result, ins, sw.ElapsedMilliseconds), ins, sw.ElapsedMilliseconds);
        }
        catch (Exception e)
        {
            output.Write("\n" + e.Message + "\n");
            return new JsvmRunResult(false, output.ToString(),
                $"fault after {ins:N0} instructions, {sw.ElapsedMilliseconds} ms: {e.Message}", ins, sw.ElapsedMilliseconds);
        }
    }

    private static string CaseDetail(bool timedOut, DisExecutionResult result, long ins, long ms)
    {
        if (timedOut)
            return $"timed out · {ins:N0} instructions · {ms} ms";
        string end = result.ExitCode == 0 && string.IsNullOrEmpty(result.ExitMessage) && result.Status.Length == 0
            ? "ok"
            : $"exit={result.ExitCode} {result.ExitMessage ?? result.Status}".Trim();
        return $"{end} · {ins:N0} instructions · {ms} ms";
    }
}

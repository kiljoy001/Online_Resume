using DisVM;

namespace OnlineResume.Tests;

public sealed class VaultfallTests
{
    private static string RepoRoot =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", ".."));

    private static string WwwRoot =>
        Path.Combine(RepoRoot, "OnlineResume", "wwwroot");

    private static readonly string[] VaultModules =
    [
        "rng", "vtab", "rules", "data", "battle", "explore", "material",
        "room", "view", "creature", "trail", "loot", "save", "input",
        "draw9", "ui", "screen", "game", "flow", "dialog", "battleui",
        "rumor", "rumor9p",
    ];

    private static readonly string[] VaultTables =
    [
        "abilities.tab", "affixes.tab", "callings.tab", "dialog.tab",
        "effects.tab", "encounters.tab", "enemies.tab", "floors.tab",
        "items.tab", "materials.tab", "names.tab", "npcs.tab",
        "rarities.tab", "rumors.tab", "town.tab",
    ];

    private static readonly string[] ModelMeshes =
    [
        "crow.bin", "eel.bin", "hound.bin", "moth.bin", "pilgrim.bin",
        "rat.bin", "sentinel.bin", "warden.bin",
        "npc_guard.bin", "npc_merchant.bin", "npc_townsfolk.bin", "npc_keeper.bin",
    ];

    [Fact]
    public void AllVaultfallDisModulesLoadAndLinkAgainstSysNative()
    {
        var sys = SysNative.Create(new StringWriter(), Path.GetTempPath(), new MemoryStream());
        var paths = VaultModules
            .Select(m => Path.Combine(WwwRoot, "dis", "lib", "vault", $"{m}.dis"))
            .Append(Path.Combine(WwwRoot, "dis", "vault", "vaultfall.dis"))
            .ToArray();

        foreach (var path in paths)
        {
            Assert.True(File.Exists(path), $"Missing Dis module: {path}");
            var mod = DisModule.Load(File.ReadAllBytes(path), WordSize.Bits64, Path.GetFileName(path));
            Assert.NotNull(mod);

            // Verify every $Sys import used by any Vaultfall module is implemented in DisVM SysNative.
            foreach (var ldt in mod.LinkageDescriptors)
            {
                bool looksLikeSys = ldt.Imports.Any(i => i.Name is "open" or "read" or "write" or "fprint" or "sprint" or "dial" or "sleep");
                if (!looksLikeSys) continue;
                foreach (var imp in ldt.Imports)
                {
                    Assert.True(
                        sys.TryGet(imp.Name, out _, out _),
                        $"{Path.GetFileName(path)} imports $Sys->{imp.Name}() which is not implemented in DisVM SysNative");
                }
            }
        }
    }

    [Fact]
    public void AllVaultfallTablesAndNpcMeshesExist()
    {
        foreach (var table in VaultTables)
        {
            var path = Path.Combine(WwwRoot, "data", "vaultfall", table);
            Assert.True(File.Exists(path), $"Missing table: {path}");
            Assert.True(new FileInfo(path).Length > 0, $"Empty table: {path}");
        }

        foreach (var mesh in ModelMeshes)
        {
            var path = Path.Combine(WwwRoot, "webgpu", "models", mesh);
            Assert.True(File.Exists(path), $"Missing 3D model mesh: {path}");
            Assert.True(new FileInfo(path).Length > 64, $"3D model mesh too small: {path}");
        }
    }

    [Fact]
    public void VaultfallJsAssetsAndMusicThemesArePresent()
    {
        var llmJs = Path.Combine(WwwRoot, "js", "vault-npc-llm.js");
        var workerJs = Path.Combine(WwwRoot, "js", "vault-npc-worker.js");
        var gpuJs = Path.Combine(WwwRoot, "webgpu", "webgpu3d.js");
        var bgmJs = Path.Combine(WwwRoot, "webgpu", "nes-bgm.js");
        var nedoJs = Path.Combine(WwwRoot, "webgpu", "nedo-cloth.js");
        var nedoBin = Path.Combine(WwwRoot, "webgpu", "nedo_weights.bin");
        var draw9Js = Path.Combine(WwwRoot, "js", "draw9-webgpu.js");

        // The browser LLM was removed; rumors come from the game's own templates.
        Assert.False(File.Exists(llmJs), "vault-npc-llm.js should be gone");
        Assert.False(File.Exists(workerJs), "vault-npc-worker.js should be gone");
        Assert.True(File.Exists(gpuJs), "Missing webgpu3d.js");
        Assert.True(File.Exists(bgmJs), "Missing nes-bgm.js");
        Assert.True(File.Exists(nedoJs), "Missing nedo-cloth.js");
        Assert.True(File.Exists(nedoBin), "Missing nedo_weights.bin");
        Assert.Equal(113574 * 4, new FileInfo(nedoBin).Length);
        Assert.True(File.Exists(draw9Js), "Missing draw9-webgpu.js");

        var bgmSrc = File.ReadAllText(bgmJs);
        foreach (var track in new[] { "title:", "town:", "trail:", "dungeon:", "cistern:", "vault:", "victory:", "battle:" })
        {
            Assert.Contains(track, bgmSrc);
        }
    }
}

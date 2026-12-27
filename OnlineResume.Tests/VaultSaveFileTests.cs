using System.Text;
using Draw9.NineP;
using Microsoft.JSInterop;
using OnlineResume.Client;

namespace OnlineResume.Tests;

/// <summary>The game's save files, kept where the next visit finds them.</summary>
public sealed class VaultSaveFileTests
{
    [Fact]
    public async Task ASaveIsReadBackByTheNextVisit()
    {
        var store = new Store();
        string text = "Eadena's hammer é " + new string('x', 20000);
        await WriteAsync(new VaultSaveFile("save.0", 1, store), text);
        Assert.Equal(text, await ReadAsync(new VaultSaveFile("save.0", 1, store)));
        Assert.Equal("", await ReadAsync(new VaultSaveFile("save.1", 2, store)));
    }

    [Fact]
    public async Task AShorterSaveLeavesNothingOfTheLongerOne()
    {
        var store = new Store();
        var file = new VaultSaveFile("save.0", 1, store);
        await WriteAsync(file, "a long save");
        await WriteAsync(file, "short");
        Assert.Equal("short", store.Files["save.0"]);
    }

    [Fact]
    public async Task OpeningAFileToWriteDoesNotLoseWhatIsKept()
    {
        var store = new Store();
        var file = new VaultSaveFile("save.0", 1, store);
        await WriteAsync(file, "kept");
        await file.OpenAsync(new NinePFid(1, file), 1, TestContext.Current.CancellationToken);
        Assert.Equal("kept", store.Files["save.0"]);
    }

    [Fact]
    public async Task StorageTheBrowserRefusesIsToldToTheGame()
    {
        var file = new VaultSaveFile("save.0", 1, new Refusing());
        Assert.Equal("", await ReadAsync(file));
        var error = await Assert.ThrowsAsync<IOException>(() => WriteAsync(file, "a"));
        Assert.Equal("this browser will not keep the save", error.Message);
    }

    // As the game does: the file opened to write, then written in 8 KiB pieces.
    private static async Task WriteAsync(VaultSaveFile file, string text)
    {
        var fid = new NinePFid(1, file);
        await file.OpenAsync(fid, 0x11, TestContext.Current.CancellationToken);
        byte[] bytes = Encoding.UTF8.GetBytes(text);
        for (int at = 0; at < bytes.Length; at += 8192)
            await file.WriteAsync(fid, (ulong)at, bytes.AsMemory(at, Math.Min(8192, bytes.Length - at)), TestContext.Current.CancellationToken);
    }

    private static async Task<string> ReadAsync(VaultSaveFile file)
    {
        var fid = new NinePFid(1, file);
        using var read = new MemoryStream();
        while (true)
        {
            var piece = await file.ReadAsync(fid, (ulong)read.Length, 8192, TestContext.Current.CancellationToken);
            if (piece.IsEmpty) return Encoding.UTF8.GetString(read.ToArray());
            read.Write(piece.Span);
        }
    }

    private sealed class Store : IVaultStore
    {
        public Dictionary<string, string> Files { get; } = [];

        public string? Read(string name) => Files.GetValueOrDefault(name);

        public void Write(string name, string text) => Files[name] = text;
    }

    private sealed class Refusing : IVaultStore
    {
        public string? Read(string name) => throw new JSException("denied");

        public void Write(string name, string text) => throw new JSException("denied");
    }
}

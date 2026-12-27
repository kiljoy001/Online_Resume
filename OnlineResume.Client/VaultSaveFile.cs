using System.Text;
using Draw9.NineP;
using Microsoft.JSInterop;

namespace OnlineResume.Client;

/// <summary>Where the game's save files are kept between visits.</summary>
public interface IVaultStore
{
    /// <summary>The file's text, or null when it was never written.</summary>
    string? Read(string name);

    /// <summary>Keeps the file's text; throws when it cannot be kept.</summary>
    void Write(string name, string text);
}

/// <summary>The browser's own storage for this site: it outlives the page and the browser.</summary>
public sealed class BrowserVaultStore(IJSInProcessRuntime js) : IVaultStore
{
    private const string Prefix = "vaultfall/";

    public string? Read(string name) => js.Invoke<string?>("localStorage.getItem", Prefix + name);

    public void Write(string name, string text) => js.InvokeVoid("localStorage.setItem", Prefix + name, text);
}

/// <summary>
/// One of the game's save files. Each write is kept before it is answered, so nothing waits for
/// the page to close. A save cut short is the game's to notice: it writes two files in turn, each
/// with a checksum, and loads the older when the newer is broken.
/// </summary>
public sealed class VaultSaveFile : NinePNode
{
    private readonly IVaultStore store;
    private byte[] data;

    public VaultSaveFile(string name, ulong qidPath, IVaultStore store)
        : base(name, qidPath)
    {
        this.store = store;
        try
        {
            data = Encoding.UTF8.GetBytes(store.Read(name) ?? "");
        }
        catch (Exception error) when (error is JSException or IOException)
        {
            // Storage the browser refuses: play on, and let the first save say so.
            data = [];
        }
    }

    public override Task OpenAsync(NinePFid fid, byte mode, CancellationToken cancellationToken)
    {
        // Truncated here only: what is kept stands until something is written over it.
        if ((mode & 3) != 0) data = [];
        return Task.CompletedTask;
    }

    public override Task<ReadOnlyMemory<byte>> ReadAsync(NinePFid fid, ulong offset,
        uint count, CancellationToken cancellationToken)
    {
        int at = (int)Math.Min(offset, (ulong)data.Length);
        int n = (int)Math.Min(count, (uint)(data.Length - at));
        return Task.FromResult<ReadOnlyMemory<byte>>(data.AsMemory(at, n));
    }

    public override Task<uint> WriteAsync(NinePFid fid, ulong offset,
        ReadOnlyMemory<byte> bytes, CancellationToken cancellationToken)
    {
        int at = checked((int)offset);
        if (at + bytes.Length > data.Length) Array.Resize(ref data, at + bytes.Length);
        bytes.CopyTo(data.AsMemory(at));
        try
        {
            store.Write(Name, Encoding.UTF8.GetString(data));
        }
        catch (JSException)
        {
            throw new IOException("this browser will not keep the save");
        }
        return Task.FromResult((uint)bytes.Length);
    }
}

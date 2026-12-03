using DisVM;

namespace OnlineResume.Tests;

public sealed class DisAssetTests
{
    private static string DisDirectory =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "OnlineResume", "wwwroot", "dis"));

    [Fact]
    public void DrawTestParsesFor64AndEchoParsesFor32()
    {
        var draw = DisModule.Load(File.ReadAllBytes(Path.Combine(DisDirectory, "drawtest.dis")), WordSize.Bits64);
        var draw32 = DisModule.Load(File.ReadAllBytes(Path.Combine(DisDirectory, "drawtest32.dis")), WordSize.Bits32);
        var echo = DisModule.Load(File.ReadAllBytes(Path.Combine(DisDirectory, "echo.dis")), WordSize.Bits32);
        var domcount = DisModule.Load(File.ReadAllBytes(Path.Combine(DisDirectory, "domcount32.dis")), WordSize.Bits32);

        Assert.Equal("DrawTest", draw.Name);
        Assert.Equal("DrawTest", draw32.Name);
        Assert.Equal("Echo", echo.Name);
        Assert.Equal("DomCount", domcount.Name);
        Assert.True(File.Exists(Path.Combine(DisDirectory, "ascii.6x10.font")));
        Assert.True(File.Exists(Path.Combine(DisDirectory, "ascii.6x10")));
    }
}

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
        var echo = DisModule.Load(File.ReadAllBytes(Path.Combine(DisDirectory, "echo.dis")), WordSize.Bits32);

        Assert.Equal("DrawTest", draw.Name);
        Assert.Equal("Echo", echo.Name);
        Assert.True(File.Exists(Path.Combine(DisDirectory, "ascii.6x10.font")));
        Assert.True(File.Exists(Path.Combine(DisDirectory, "ascii.6x10")));
    }
}

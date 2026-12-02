using NinePSharp.Constants;

namespace OnlineResume.NineP;

public sealed record NinePMessageEvent(bool Inbound, byte[] Frame)
{
    public MessageTypes Type => (MessageTypes)Frame[4];
    public ushort Tag => (ushort)(Frame[5] | (Frame[6] << 8));
    public uint Size => (uint)Frame.Length;
}

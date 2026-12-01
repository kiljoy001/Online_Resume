using OnlineResume.Interfaces.ResumeParts;

namespace OnlineResume.Models;

public sealed class ResumeCertification : IResumeCertification
{
    public string Name { get; set; } = "";
    public string? Issuer { get; set; }
    public string? CredentialId { get; set; }
    public string? Date { get; set; }
}

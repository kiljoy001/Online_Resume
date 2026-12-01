namespace OnlineResume.Interfaces.ResumeParts;

public interface IResumeCertification
{
    string Name { get; set; }
    string? Issuer { get; set; }
    string? CredentialId { get; set; }
    string? Date { get; set; }
}

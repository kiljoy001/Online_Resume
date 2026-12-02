using OnlineResume.Interfaces.ResumeParts;

namespace OnlineResume.Interfaces;

public interface IResume
{
    string FirstName { get; set; }
    string MiddleName { get; set; }
    string LastName { get; set; }
    string Headline { get; set; }
    string Region { get; set; }
    string? Email { get; set; }
    string? GitHub { get; set; }
    string? GitHubUser { get; set; }
    string? LinkedIn { get; set; }
    string? Website { get; set; }
    List<string> Paragraphs { get; set; }
    List<IResumeSkill> Skills { get; set; }
    List<IResumeTextBlock> Experience { get; set; }
    List<IResumeTextBlock> Education { get; set; }
    List<IResumeCertification> Certifications { get; set; }
    List<IResumeProject> Projects { get; set; }
}

using OnlineResume.Interfaces;
using OnlineResume.Interfaces.ResumeParts;

namespace OnlineResume.Models;

public sealed class Resume : IResume
{
    public string FirstName { get; set; } = "";
    public string MiddleName { get; set; } = "";
    public string LastName { get; set; } = "";
    public string Headline { get; set; } = "";
    public string Region { get; set; } = "";
    public string? Email { get; set; }
    public string? GitHub { get; set; }
    public string? GitHubUser { get; set; }
    public string? LinkedIn { get; set; }
    public string? Website { get; set; }
    public List<string> Paragraphs { get; set; } = [];
    public List<IResumeSkill> Skills { get; set; } = [];
    public List<IResumeTextBlock> Experience { get; set; } = [];
    public List<IResumeTextBlock> Education { get; set; } = [];
    public List<IResumeCertification> Certifications { get; set; } = [];
    public List<IResumeProject> Projects { get; set; } = [];
}

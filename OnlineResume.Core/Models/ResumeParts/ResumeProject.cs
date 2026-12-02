using OnlineResume.Interfaces.ResumeParts;

namespace OnlineResume.Models;

public sealed class ResumeProject : IResumeProject
{
    public string Slug { get; set; } = "";
    public string Name { get; set; } = "";
    public string Tagline { get; set; } = "";
    public string? CalloutTitle { get; set; }
    public List<string> Callout { get; set; } = [];
    public ProjectKind Kind { get; set; } = ProjectKind.Software;
    public string RepositoryUrl { get; set; } = "";
    public string? Language { get; set; }
    public string? Status { get; set; }
    public string? Period { get; set; }
    public List<string> Paragraphs { get; set; } = [];
    public List<string> Highlights { get; set; } = [];
    public List<string> Limitations { get; set; } = [];
    public List<ProjectLink> Links { get; set; } = [];
    public bool Featured { get; set; }
}

namespace OnlineResume.Interfaces.ResumeParts;

public enum ProjectKind
{
    Software,
    Hardware
}

public interface IResumeProject
{
    string Slug { get; set; }
    string Name { get; set; }
    string Tagline { get; set; }
    string? CalloutTitle { get; set; }
    List<string> Callout { get; set; }
    ProjectKind Kind { get; set; }
    string RepositoryUrl { get; set; }
    string? Language { get; set; }
    string? Status { get; set; }
    string? Period { get; set; }
    List<string> Paragraphs { get; set; }
    List<string> Highlights { get; set; }
    List<string> Limitations { get; set; }
    List<ProjectLink> Links { get; set; }
    bool Featured { get; set; }
}

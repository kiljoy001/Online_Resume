using OnlineResume.Interfaces.ResumeParts;

namespace OnlineResume.Models;

public sealed class ResumeTextBlock : IResumeTextBlock
{
    public string Title { get; set; } = "";
    public string Subtitle { get; set; } = "";
    public string StartDate { get; set; } = "";
    public string EndDate { get; set; } = "";
    public string Location { get; set; } = "";
    public string Description { get; set; } = "";
    public List<string> Highlights { get; set; } = [];
}

namespace OnlineResume.Interfaces.ResumeParts;

public interface IResumeTextBlock
{
    string Title { get; set; }
    string Subtitle { get; set; }
    string StartDate { get; set; }
    string EndDate { get; set; }
    string Location { get; set; }
    string Description { get; set; }
    List<string> Highlights { get; set; }
}

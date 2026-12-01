namespace OnlineResume.Interfaces.ResumeParts;

public interface IResumeSkill
{
    string SkillName { get; set; }
    decimal SelfSkillRating { get; set; }
    List<string> Details { get; set; }
}

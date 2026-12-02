using OnlineResume.Interfaces.ResumeParts;

namespace OnlineResume.Models;

public sealed class ResumeSkill : IResumeSkill
{
    public string SkillName { get; set; } = "";
    public decimal SelfSkillRating { get; set; }
    public List<string> Details { get; set; } = [];
}

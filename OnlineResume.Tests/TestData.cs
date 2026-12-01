using OnlineResume.Interfaces;
using OnlineResume.Interfaces.ResumeParts;
using OnlineResume.Models;

namespace OnlineResume.Tests;

public static class TestData
{
    public static GitHubData GitHub() =>
        new()
        {
            User = "kiljoy001",
            Model = "gpt-oss-20b",
            ContextWindow = 32768,
            PromptVersion = 1,
            Repositories =
            [
                new GitHubRepository
                {
                    Repo = "kiljoy001/Fog",
                    Name = "Fog",
                    Url = "https://github.com/kiljoy001/Fog",
                    Description = "A Plan 9-style platform.",
                    Language = "C#",
                    Stars = 12,
                    LastPush = "2026-11-30T12:00:00Z",
                    Commits = ["Add cluster membership", "Fix 9P attach handling"],
                    ReadmeExcerpt = "Fog is a distributed runtime.",
                    Summary = "Fog presents a distributed Plan 9-style runtime.",
                    InputHash = new string('a', 64),
                    Model = "gpt-oss-20b",
                    ContextWindow = 32768
                }
            ]
        };

    public static IResume Resume()
    {
        return new Resume
        {
            FirstName = "Scott",
            MiddleName = "J.",
            LastName = "Guyton",
            Headline = "AI-augmented systems architect",
            Region = "Renton, Washington",
            GitHub = "https://github.com/kiljoy001",
            GitHubUser = "kiljoy001",
            LinkedIn = "https://www.linkedin.com/in/scottjguyton/",
            Paragraphs =
            [
                "Experienced technology professional who uses AI tools to analyze systems and verify results."
            ],
            Skills =
            [
                new ResumeSkill
                {
                    SkillName = "AI orchestration",
                    Details = ["Claude Code", "Prompt engineering"]
                },
                new ResumeSkill
                {
                    SkillName = "Systems programming",
                    Details = ["C", "Go", "Rust"]
                }
            ],
            Experience =
            [
                new ResumeTextBlock
                {
                    Title = "AI-Augmented Systems Researcher",
                    Subtitle = "Independent",
                    StartDate = "Oct 2023",
                    EndDate = "Present",
                    Location = "Remote",
                    Highlights =
                    [
                        "Analyzes large codebases with AI assistance.",
                        "Produces formal verification proofs."
                    ]
                }
            ],
            Education =
            [
                new ResumeTextBlock
                {
                    Title = "University of Washington",
                    Subtitle = "Master of Cybersecurity & Leadership",
                    EndDate = "June 2024"
                }
            ],
            Certifications =
            [
                new ResumeCertification
                {
                    Name = "Certified Information Systems Security Professional (CISSP)",
                    Issuer = "ISC2",
                    CredentialId = "1816046",
                    Date = "January 2024"
                }
            ],
            Projects =
            [
                new ResumeProject
                {
                    Slug = "fog",
                    Name = "Fog",
                    Tagline = "Plan 9 on a resilient cluster",
                    Kind = ProjectKind.Software,
                    RepositoryUrl = "https://github.com/kiljoy001/Fog",
                    Language = "C# / .NET 10",
                    Status = "Active",
                    Paragraphs = ["Fog is a distributed Plan 9-style runtime on .NET and Orleans."],
                    Highlights = ["Orleans virtual actors provide a single system image."],
                    Featured = true
                },
                new ResumeProject
                {
                    Slug = "harvey-goyave",
                    Name = "Harvey on Samsung Galaxy Tab E Lite / Tab 3 Lite",
                    Tagline = "ARMv7 bring-up on discarded tablets",
                    Kind = ProjectKind.Hardware,
                    RepositoryUrl = "https://github.com/kiljoy001/harvey-danger/tree/arm32-port",
                    Language = "C / ARMv7 assembly",
                    Status = "In progress",
                    Paragraphs = ["A new 32-bit ARM Harvey port boots on discarded SM-T113 tablets."],
                    Highlights = ["The Melfas MMS-449 touch controller works with multi-touch."],
                    Limitations = ["This is an incremental bring-up, not a complete port."],
                    Featured = true
                },
                new ResumeProject
                {
                    Slug = "harvey-borneo",
                    Name = "Harvey on Motorola Moto G Power (2021)",
                    Tagline = "LKL driver hosting on Qualcomm SM6115",
                    Kind = ProjectKind.Hardware,
                    RepositoryUrl = "https://github.com/kiljoy001/harvey-danger/tree/arm32-port",
                    Language = "C / LKL",
                    Status = "In progress",
                    Paragraphs = ["Harvey boots on the phone; Linux drivers are hosted through LKL."],
                    Highlights = ["The FocalTech FT8009 instruction set was reconstructed."],
                    Limitations = ["Native drivers and a complete phone port are not claimed."],
                    Featured = true
                }
            ]
        };
    }
}

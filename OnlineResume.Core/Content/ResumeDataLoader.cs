using System.Globalization;
using System.Text.RegularExpressions;
using OnlineResume.Interfaces;
using OnlineResume.Interfaces.ResumeParts;
using OnlineResume.Models;

namespace OnlineResume.Content;

public static partial class ResumeDataLoader
{
    private static readonly HashSet<string> ProfileKeys =
    [
        "first_name", "middle_name", "last_name", "headline", "region", "email",
        "github", "github_user", "linkedin", "website", "paragraph"
    ];

    private static readonly HashSet<string> SkillKeys = ["category", "item", "rating"];
    private static readonly HashSet<string> ExperienceKeys = ["title", "organization", "location", "start", "end", "description", "bullet"];
    private static readonly HashSet<string> EducationKeys = ["institution", "credential", "location", "start", "end", "detail"];
    private static readonly HashSet<string> CertificationKeys = ["name", "issuer", "credential_id", "date"];
    private static readonly HashSet<string> ProjectKeys =
    [
        "slug", "name", "tagline", "kind", "language", "status", "period", "repo",
        "featured", "paragraph", "highlight", "limitation", "link",
        "callout_title", "callout"
    ];

    public static IResume Load(string path)
    {
        if (!File.Exists(path))
        {
            throw new FileNotFoundException($"Resume data file not found: {path}", path);
        }

        return LoadFromText(File.ReadAllText(path), path);
    }

    public static IResume LoadFromText(string text, string sourceName = "<memory>")
    {
        var records = TabTable.Parse(text, sourceName);
        var resume = new Resume();

        var profileRecords = records.Where(r => r.Type.Equals("profile", StringComparison.OrdinalIgnoreCase)).ToArray();
        if (profileRecords.Length != 1)
        {
            throw new TabFormatException(sourceName, 1, "exactly one type=profile record is required");
        }

        LoadProfile(profileRecords[0], resume, sourceName);
        LoadSkills(records, resume, sourceName);
        LoadExperience(records, resume, sourceName);
        LoadEducation(records, resume, sourceName);
        LoadCertifications(records, resume, sourceName);
        LoadProjects(records, resume, sourceName);

        if (resume.Skills.Count == 0)
        {
            throw new TabFormatException(sourceName, 1, "at least one type=skill record is required");
        }

        if (resume.Experience.Count == 0)
        {
            throw new TabFormatException(sourceName, 1, "at least one type=experience record is required");
        }

        if (resume.Education.Count == 0)
        {
            throw new TabFormatException(sourceName, 1, "at least one type=education record is required");
        }

        if (resume.Projects.Count == 0)
        {
            throw new TabFormatException(sourceName, 1, "at least one type=project record is required");
        }

        var slugs = new HashSet<string>(StringComparer.Ordinal);
        foreach (var project in resume.Projects)
        {
            if (!slugs.Add(project.Slug))
            {
                throw new TabFormatException(sourceName, 1, $"duplicate project slug: {project.Slug}");
            }
        }

        return resume;
    }

    private static void LoadProfile(TabRecord record, Resume resume, string sourceName)
    {
        ValidateKeys(record, ProfileKeys, sourceName);
        resume.FirstName = Required(record, "first_name", sourceName);
        resume.MiddleName = Optional(record, "middle_name") ?? "";
        resume.LastName = Required(record, "last_name", sourceName);
        resume.Headline = Required(record, "headline", sourceName);
        resume.Region = Required(record, "region", sourceName);
        resume.Email = EmptyToNull(Optional(record, "email"));
        resume.GitHub = EmptyToNull(Optional(record, "github"));
        resume.GitHubUser = EmptyToNull(Optional(record, "github_user"));
        resume.LinkedIn = EmptyToNull(Optional(record, "linkedin"));
        resume.Website = EmptyToNull(Optional(record, "website"));
        resume.Paragraphs = Texts(record, "paragraph", sourceName);
    }

    private static void LoadSkills(IReadOnlyList<TabRecord> records, Resume resume, string sourceName)
    {
        foreach (var record in Records(records, "skill"))
        {
            ValidateKeys(record, SkillKeys, sourceName);
            var rating = 0m;
            var ratingText = Optional(record, "rating");
            if (ratingText is not null && !decimal.TryParse(ratingText, NumberStyles.Number, CultureInfo.InvariantCulture, out rating))
            {
                throw new TabFormatException(sourceName, record.LineNumber, "rating must be a decimal number");
            }

            resume.Skills.Add(new ResumeSkill
            {
                SkillName = Required(record, "category", sourceName),
                SelfSkillRating = rating,
                Details = Texts(record, "item", sourceName)
            });
        }
    }

    private static void LoadExperience(IReadOnlyList<TabRecord> records, Resume resume, string sourceName)
    {
        foreach (var record in Records(records, "experience"))
        {
            ValidateKeys(record, ExperienceKeys, sourceName);
            resume.Experience.Add(new ResumeTextBlock
            {
                Title = Required(record, "title", sourceName),
                Subtitle = Required(record, "organization", sourceName),
                Location = Optional(record, "location") ?? "",
                StartDate = Required(record, "start", sourceName),
                EndDate = Required(record, "end", sourceName),
                Description = Optional(record, "description") ?? "",
                Highlights = Texts(record, "bullet", sourceName)
            });
        }
    }

    private static void LoadEducation(IReadOnlyList<TabRecord> records, Resume resume, string sourceName)
    {
        foreach (var record in Records(records, "education"))
        {
            ValidateKeys(record, EducationKeys, sourceName);
            resume.Education.Add(new ResumeTextBlock
            {
                Title = Required(record, "institution", sourceName),
                Subtitle = Required(record, "credential", sourceName),
                Location = Optional(record, "location") ?? "",
                StartDate = Optional(record, "start") ?? "",
                EndDate = Optional(record, "end") ?? "",
                Highlights = Texts(record, "detail", sourceName)
            });
        }
    }

    private static void LoadCertifications(IReadOnlyList<TabRecord> records, Resume resume, string sourceName)
    {
        foreach (var record in Records(records, "certification"))
        {
            ValidateKeys(record, CertificationKeys, sourceName);
            resume.Certifications.Add(new ResumeCertification
            {
                Name = Required(record, "name", sourceName),
                Issuer = EmptyToNull(Optional(record, "issuer")),
                CredentialId = EmptyToNull(Optional(record, "credential_id")),
                Date = EmptyToNull(Optional(record, "date"))
            });
        }
    }

    private static void LoadProjects(IReadOnlyList<TabRecord> records, Resume resume, string sourceName)
    {
        foreach (var record in Records(records, "project"))
        {
            ValidateKeys(record, ProjectKeys, sourceName);
            var slug = Required(record, "slug", sourceName);
            if (!SlugPattern().IsMatch(slug))
            {
                throw new TabFormatException(sourceName, record.LineNumber, $"project slug must match [a-z0-9-]+: {slug}");
            }

            var kind = ProjectKind.Software;
            var kindText = Optional(record, "kind");
            if (kindText is not null)
            {
                kind = kindText.ToLowerInvariant() switch
                {
                    "software" => ProjectKind.Software,
                    "hardware" => ProjectKind.Hardware,
                    _ => throw new TabFormatException(sourceName, record.LineNumber, $"project kind must be software or hardware: {kindText}")
                };
            }

            var project = new ResumeProject
            {
                Slug = slug,
                Name = Required(record, "name", sourceName),
                Tagline = Required(record, "tagline", sourceName),
                CalloutTitle = EmptyToNull(Optional(record, "callout_title")),
                Callout = Texts(record, "callout", sourceName),
                Kind = kind,
                RepositoryUrl = Required(record, "repo", sourceName),
                Language = EmptyToNull(Optional(record, "language")),
                Status = EmptyToNull(Optional(record, "status")),
                Period = EmptyToNull(Optional(record, "period")),
                Paragraphs = Texts(record, "paragraph", sourceName),
                Highlights = Texts(record, "highlight", sourceName),
                Limitations = Texts(record, "limitation", sourceName),
                Links = Links(record, sourceName),
                Featured = ParseBool(Optional(record, "featured"), false, sourceName, record.LineNumber)
            };

            if (project.Paragraphs.Count == 0)
            {
                throw new TabFormatException(sourceName, record.LineNumber, $"project {slug} requires at least one paragraph");
            }

            if (project.Kind == ProjectKind.Hardware && project.Limitations.Count == 0)
            {
                throw new TabFormatException(sourceName, record.LineNumber, $"hardware project {slug} requires at least one limitation");
            }

            resume.Projects.Add(project);
        }
    }

    private static IEnumerable<TabRecord> Records(IEnumerable<TabRecord> records, string type) =>
        records.Where(r => r.Type.Equals(type, StringComparison.OrdinalIgnoreCase));

    private static void ValidateKeys(TabRecord record, HashSet<string> allowed, string sourceName)
    {
        foreach (var field in record.Fields)
        {
            if (!allowed.Contains(field.Key.ToLowerInvariant()))
            {
                throw new TabFormatException(sourceName, field.LineNumber, $"unknown key for {record.Type}: {field.Key}");
            }

            try
            {
                SensitiveContentGuard.ThrowIfSensitive(field.Value, field.Key, sourceName);
            }
            catch (SensitiveContentException error)
            {
                throw new TabFormatException(sourceName, field.LineNumber, error.Message);
            }
        }
    }

    private static string Required(TabRecord record, string key, string sourceName)
    {
        var value = record.Value(key);
        if (string.IsNullOrWhiteSpace(value))
        {
            throw new TabFormatException(sourceName, record.LineNumber, $"required key is missing or empty: {key}");
        }

        return value.Trim();
    }

    private static string? Optional(TabRecord record, string key)
    {
        var field = record.Field(key);
        return field is null ? null : field.Value.Trim();
    }

    private static string? EmptyToNull(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static List<string> Texts(TabRecord record, string key, string sourceName)
    {
        var values = record.Values(key)
            .Select(value => value.Trim())
            .Where(value => value.Length > 0)
            .ToList();

        foreach (var value in values)
        {
            try
            {
                SensitiveContentGuard.ThrowIfSensitive(value, key, sourceName);
            }
            catch (SensitiveContentException error)
            {
                throw new TabFormatException(sourceName, record.LineNumber, error.Message);
            }
        }

        return values;
    }

    private static List<ProjectLink> Links(TabRecord record, string sourceName)
    {
        var links = new List<ProjectLink>();
        foreach (var field in record.Fields.Where(field => field.Key.Equals("link", StringComparison.OrdinalIgnoreCase)))
        {
            var separator = field.Value.IndexOf('|');
            if (separator <= 0 || separator == field.Value.Length - 1)
            {
                throw new TabFormatException(sourceName, field.LineNumber, "link must be label|https://url");
            }

            var label = field.Value[..separator].Trim();
            var url = field.Value[(separator + 1)..].Trim();
            if (label.Length == 0
                || !Uri.TryCreate(url, UriKind.Absolute, out var uri)
                || uri.Scheme != Uri.UriSchemeHttps)
            {
                throw new TabFormatException(sourceName, field.LineNumber, "link must be label|https://url");
            }

            links.Add(new ProjectLink { Label = label, Url = url });
        }

        return links;
    }

    private static bool ParseBool(string? value, bool fallback, string sourceName, int lineNumber)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return fallback;
        }

        return value.Trim().ToLowerInvariant() switch
        {
            "true" => true,
            "false" => false,
            _ => throw new TabFormatException(sourceName, lineNumber, $"expected true or false: {value}")
        };
    }

    [GeneratedRegex("^[a-z0-9-]+$", RegexOptions.CultureInvariant)]
    private static partial Regex SlugPattern();
}

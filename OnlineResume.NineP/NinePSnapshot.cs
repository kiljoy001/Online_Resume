using System.Globalization;
using OnlineResume.Interfaces;
using OnlineResume.Interfaces.ResumeParts;
using OnlineResume.Models;

namespace OnlineResume.NineP;

public sealed class NinePSnapshot
{
    private NinePSnapshot(NinePTree tree, IResume resume, GitHubData github, NuGetData nuget)
    {
        Tree = tree;
        Resume = resume;
        GitHub = github;
        NuGet = nuget;
    }

    public NinePTree Tree { get; }
    public IResume Resume { get; }
    public GitHubData GitHub { get; }
    public NuGetData NuGet { get; }

    public static NinePSnapshot LoadFromFiles(string dataDirectory) =>
        LoadAsync(NinePTreeBuilder.BuildFromFiles(dataDirectory)).GetAwaiter().GetResult();

    public static async Task<NinePSnapshot> LoadAsync(NinePTree tree, CancellationToken cancellationToken = default)
    {
        await using var session = await NinePClientSession.StartAsync(tree, cancellationToken);
        var resume = await ReadResumeAsync(session, cancellationToken);
        var github = await ReadGitHubAsync(session, cancellationToken);
        var nuget = await ReadNuGetAsync(session, cancellationToken);
        return new NinePSnapshot(tree, resume, github, nuget);
    }

    private static async Task<IResume> ReadResumeAsync(NinePClientSession session, CancellationToken cancellationToken)
    {
        var resume = new Resume
        {
            FirstName = await ReadAsync(session, "/resume/profile/first_name", cancellationToken),
            MiddleName = await ReadAsync(session, "/resume/profile/middle_name", cancellationToken),
            LastName = await ReadAsync(session, "/resume/profile/last_name", cancellationToken),
            Headline = await ReadAsync(session, "/resume/profile/headline", cancellationToken),
            Region = await ReadAsync(session, "/resume/profile/region", cancellationToken),
            Email = NullIfEmpty(await ReadAsync(session, "/resume/profile/email", cancellationToken)),
            GitHub = NullIfEmpty(await ReadAsync(session, "/resume/profile/github", cancellationToken)),
            GitHubUser = NullIfEmpty(await ReadAsync(session, "/resume/profile/github_user", cancellationToken)),
            LinkedIn = NullIfEmpty(await ReadAsync(session, "/resume/profile/linkedin", cancellationToken)),
            Website = NullIfEmpty(await ReadAsync(session, "/resume/profile/website", cancellationToken)),
            Paragraphs = Blocks(await ReadAsync(session, "/resume/summary", cancellationToken))
        };

        foreach (var entry in (await session.ListAsync("/resume/skills", cancellationToken)).Where(IsDirectory))
        {
            var path = $"/resume/skills/{entry.Name}";
            resume.Skills.Add(new ResumeSkill
            {
                SkillName = await ReadAsync(session, path + "/name", cancellationToken),
                Details = Lines(await ReadAsync(session, path + "/items", cancellationToken))
            });
        }

        foreach (var entry in (await session.ListAsync("/resume/experience", cancellationToken)).Where(IsDirectory))
        {
            var path = $"/resume/experience/{entry.Name}";
            resume.Experience.Add(new ResumeTextBlock
            {
                Title = await ReadAsync(session, path + "/title", cancellationToken),
                Subtitle = await ReadAsync(session, path + "/org", cancellationToken),
                Location = await ReadAsync(session, path + "/location", cancellationToken),
                StartDate = await ReadAsync(session, path + "/start", cancellationToken),
                EndDate = await ReadAsync(session, path + "/end", cancellationToken),
                Description = await ReadAsync(session, path + "/description", cancellationToken),
                Highlights = Lines(await ReadAsync(session, path + "/highlight", cancellationToken))
            });
        }

        foreach (var entry in (await session.ListAsync("/resume/education", cancellationToken)).Where(IsDirectory))
        {
            var path = $"/resume/education/{entry.Name}";
            resume.Education.Add(new ResumeTextBlock
            {
                Title = await ReadAsync(session, path + "/institution", cancellationToken),
                Subtitle = await ReadAsync(session, path + "/credential", cancellationToken),
                Location = await ReadAsync(session, path + "/location", cancellationToken),
                StartDate = await ReadAsync(session, path + "/start", cancellationToken),
                EndDate = await ReadAsync(session, path + "/end", cancellationToken),
                Description = await ReadAsync(session, path + "/description", cancellationToken),
                Highlights = Lines(await ReadAsync(session, path + "/highlight", cancellationToken))
            });
        }

        foreach (var entry in (await session.ListAsync("/resume/certifications", cancellationToken)).Where(IsDirectory))
        {
            var path = $"/resume/certifications/{entry.Name}";
            resume.Certifications.Add(new ResumeCertification
            {
                Name = await ReadAsync(session, path + "/name", cancellationToken),
                Issuer = NullIfEmpty(await ReadAsync(session, path + "/issuer", cancellationToken)),
                CredentialId = NullIfEmpty(await ReadAsync(session, path + "/id", cancellationToken)),
                Date = NullIfEmpty(await ReadAsync(session, path + "/date", cancellationToken))
            });
        }

        var projectRecords = new List<(ResumeProject Project, int Order)>();
        foreach (var entry in (await session.ListAsync("/resume/projects", cancellationToken)).Where(IsDirectory))
        {
            var path = $"/resume/projects/{entry.Name}";
            var project = new ResumeProject
            {
                Slug = entry.Name,
                Name = await ReadAsync(session, path + "/name", cancellationToken),
                Tagline = await ReadAsync(session, path + "/tagline", cancellationToken),
                Kind = ParseKind(await ReadAsync(session, path + "/kind", cancellationToken)),
                Language = NullIfEmpty(await ReadAsync(session, path + "/language", cancellationToken)),
                Status = NullIfEmpty(await ReadAsync(session, path + "/status", cancellationToken)),
                Period = NullIfEmpty(await ReadAsync(session, path + "/period", cancellationToken)),
                Paragraphs = Blocks(await ReadAsync(session, path + "/paragraph", cancellationToken)),
                Highlights = Lines(await ReadAsync(session, path + "/highlight", cancellationToken)),
                Limitations = Lines(await ReadAsync(session, path + "/limitation", cancellationToken)),
                CalloutTitle = NullIfEmpty(await ReadAsync(session, path + "/callout_title", cancellationToken)),
                Callout = Blocks(await ReadAsync(session, path + "/callout", cancellationToken)),
                RepositoryUrl = await ReadAsync(session, path + "/repo", cancellationToken),
                Featured = string.Equals(await ReadAsync(session, path + "/featured", cancellationToken), "true", StringComparison.OrdinalIgnoreCase)
            };

            foreach (var linkEntry in (await TryListAsync(session, path + "/link", cancellationToken)).Where(entry => !entry.IsDirectory))
            {
                var value = await ReadAsync(session, path + "/link/" + linkEntry.Name, cancellationToken);
                var separator = value.IndexOf('|');
                if (separator > 0)
                {
                    project.Links.Add(new ProjectLink
                    {
                        Label = value[..separator],
                        Url = value[(separator + 1)..]
                    });
                }
            }

            projectRecords.Add((project, ParseInt(await ReadAsync(session, path + "/order", cancellationToken))));
        }

        resume.Projects.AddRange(projectRecords.OrderBy(record => record.Order).Select(record => (IResumeProject)record.Project));
        return resume;
    }

    private static async Task<GitHubData> ReadGitHubAsync(NinePClientSession session, CancellationToken cancellationToken)
    {
        if (await TryReadAsync(session, "/resume/github/model", cancellationToken) is null)
        {
            return GitHubData.Empty;
        }

        var data = new GitHubData
        {
            User = await ReadAsync(session, "/resume/github/user", cancellationToken),
            Model = await ReadAsync(session, "/resume/github/model", cancellationToken),
            ContextWindow = ParseInt(await ReadAsync(session, "/resume/github/context_window", cancellationToken)),
            PromptVersion = ParseInt(await ReadAsync(session, "/resume/github/prompt_version", cancellationToken))
        };

        var repositoryRecords = new List<(GitHubRepository Repository, int Order)>();
        foreach (var owner in (await session.ListAsync("/resume/github", cancellationToken)).Where(IsDirectory))
        {
            foreach (var repo in (await session.ListAsync($"/resume/github/{owner.Name}", cancellationToken)).Where(IsDirectory))
            {
                var path = $"/resume/github/{owner.Name}/{repo.Name}";
                var repository = new GitHubRepository
                {
                    Repo = await ReadAsync(session, path + "/repo", cancellationToken),
                    Name = await ReadAsync(session, path + "/name", cancellationToken),
                    Url = await ReadAsync(session, path + "/url", cancellationToken),
                    Description = NullIfEmpty(await ReadAsync(session, path + "/description", cancellationToken)),
                    Language = NullIfEmpty(await ReadAsync(session, path + "/language", cancellationToken)),
                    Stars = ParseInt(await ReadAsync(session, path + "/stars", cancellationToken)),
                    LastPush = NullIfEmpty(await ReadAsync(session, path + "/updated", cancellationToken)),
                    ReadmeExcerpt = NullIfEmpty(await ReadAsync(session, path + "/readme", cancellationToken)),
                    Summary = await ReadAsync(session, path + "/summary", cancellationToken),
                    InputHash = await ReadAsync(session, path + "/input_hash", cancellationToken),
                    Model = await ReadAsync(session, path + "/model", cancellationToken),
                    ContextWindow = ParseInt(await ReadAsync(session, path + "/context_window", cancellationToken))
                };

                foreach (var commit in (await TryListAsync(session, path + "/commit", cancellationToken))
                    .Where(entry => !entry.IsDirectory)
                    .OrderBy(entry => entry.Name, StringComparer.Ordinal))
                {
                    repository.Commits.Add(await ReadAsync(session, path + "/commit/" + commit.Name, cancellationToken));
                }

                repositoryRecords.Add((repository, ParseInt(await ReadAsync(session, path + "/order", cancellationToken))));
            }
        }

        data.Repositories.AddRange(repositoryRecords.OrderBy(record => record.Order).Select(record => record.Repository));
        return data;
    }

    private static async Task<NuGetData> ReadNuGetAsync(NinePClientSession session, CancellationToken cancellationToken)
    {
        if (await TryReadAsync(session, "/resume/packages/as_of", cancellationToken) is null)
        {
            return NuGetData.Empty;
        }

        var data = new NuGetData
        {
            User = "kiljoy001",
            ProfilePackages = ParseInt(await ReadAsync(session, "/resume/packages/profile_packages", cancellationToken)),
            ProfileDownloads = ParseLong(await ReadAsync(session, "/resume/packages/profile_downloads", cancellationToken)),
            SearchPackages = ParseInt(await ReadAsync(session, "/resume/packages/search_packages", cancellationToken)),
            SearchDownloads = ParseLong(await ReadAsync(session, "/resume/packages/search_downloads", cancellationToken)),
            AsOf = await ReadAsync(session, "/resume/packages/as_of", cancellationToken)
        };

        foreach (var groupEntry in (await TryListAsync(session, "/resume/packages/groups", cancellationToken)).Where(IsDirectory))
        {
            var path = $"/resume/packages/groups/{groupEntry.Name}";
            data.Groups.Add(new NuGetGroup
            {
                Name = await ReadAsync(session, path + "/name", cancellationToken),
                Version = await ReadAsync(session, path + "/version", cancellationToken),
                Meta = NullIfEmpty(await ReadAsync(session, path + "/meta", cancellationToken)),
                Description = await ReadAsync(session, path + "/description", cancellationToken)
            });
        }

        var groups = data.Groups.ToDictionary(group => group.Name, StringComparer.Ordinal);
        var packageRecords = new List<(NuGetPackage Package, string GroupName, int Order)>();
        foreach (var packageEntry in (await session.ListAsync("/resume/packages", cancellationToken))
            .Where(entry => entry.IsDirectory && entry.Name != "groups"))
        {
            var path = $"/resume/packages/{packageEntry.Name}";
            var groupName = await ReadAsync(session, path + "/group", cancellationToken);
            if (!groups.ContainsKey(groupName))
            {
                continue;
            }

            packageRecords.Add((
                new NuGetPackage
                {
                    Group = groupName,
                    Id = await ReadAsync(session, path + "/package", cancellationToken),
                    Version = await ReadAsync(session, path + "/version", cancellationToken),
                    Downloads = ParseOptionalLong(await ReadAsync(session, path + "/downloads", cancellationToken)),
                    Note = NullIfEmpty(await ReadAsync(session, path + "/note", cancellationToken))
                },
                groupName,
                ParseInt(await ReadAsync(session, path + "/order", cancellationToken))));
        }

        foreach (var record in packageRecords.OrderBy(record => record.Order))
        {
            groups[record.GroupName].Packages.Add(record.Package);
        }

        return data;
    }

    private static bool IsDirectory(NinePEntry entry) => entry.IsDirectory;

    private static async Task<string> ReadAsync(NinePClientSession session, string path, CancellationToken cancellationToken) =>
        await session.ReadFileAsync(path, cancellationToken);

    private static async Task<string?> TryReadAsync(NinePClientSession session, string path, CancellationToken cancellationToken)
    {
        try
        {
            return await session.ReadFileAsync(path, cancellationToken);
        }
        catch (FileNotFoundException)
        {
            return null;
        }
    }

    private static async Task<IReadOnlyList<NinePEntry>> TryListAsync(
        NinePClientSession session,
        string path,
        CancellationToken cancellationToken)
    {
        try
        {
            return await session.ListAsync(path, cancellationToken);
        }
        catch (FileNotFoundException)
        {
            return [];
        }
    }

    private static List<string> Lines(string text) =>
        text.Split('\n', StringSplitOptions.RemoveEmptyEntries)
            .Select(line => line.Trim())
            .Where(line => line.Length > 0)
            .ToList();

    private static List<string> Blocks(string text) =>
        text.Split("\n\n", StringSplitOptions.RemoveEmptyEntries)
            .Select(block => block.Trim())
            .Where(block => block.Length > 0)
            .ToList();

    private static string? NullIfEmpty(string value) => string.IsNullOrWhiteSpace(value) ? null : value;

    private static int ParseInt(string value) =>
        int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var result) ? result : 0;

    private static long ParseLong(string value) =>
        long.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var result) ? result : 0;

    private static long? ParseOptionalLong(string value) =>
        long.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out var result) ? result : null;

    private static ProjectKind ParseKind(string value) =>
        string.Equals(value, "hardware", StringComparison.OrdinalIgnoreCase)
            ? ProjectKind.Hardware
            : ProjectKind.Software;
}

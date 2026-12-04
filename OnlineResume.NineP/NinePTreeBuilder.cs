using System.Globalization;
using System.Text;
using OnlineResume.Content;
using OnlineResume.Interfaces;
using OnlineResume.Interfaces.ResumeParts;
using OnlineResume.Models;

namespace OnlineResume.NineP;

public static class NinePTreeBuilder
{
    public const uint DirectoryMode = 0x800001ED; // DMDIR | 0555
    public const uint FileMode = 0x124;            // 0444

    public static NinePTree BuildFromFiles(string dataDirectory)
    {
        var resume = ResumeDataLoader.Load(Path.Combine(dataDirectory, "resume.tab"));
        var github = GitHubDataLoader.LoadIfExists(Path.Combine(dataDirectory, "github.tab"));
        var nuget = NuGetDataLoader.LoadIfExists(Path.Combine(dataDirectory, "nuget.tab"));
        return Build(resume, github, nuget);
    }

    public static NinePTree Build(IResume resume, GitHubData github, NuGetData nuget)
    {
        var builder = new Builder();
        builder.AddDirectory("/resume");
        builder.AddDirectory("/resume/profile");
        builder.AddFile("/resume/profile/first_name", resume.FirstName, ResumeDate);
        builder.AddFile("/resume/profile/middle_name", resume.MiddleName, ResumeDate);
        builder.AddFile("/resume/profile/last_name", resume.LastName, ResumeDate);
        builder.AddFile("/resume/profile/headline", resume.Headline, ResumeDate);
        builder.AddFile("/resume/profile/region", resume.Region, ResumeDate);
        builder.AddFile("/resume/profile/email", resume.Email ?? "", ResumeDate);
        builder.AddFile("/resume/profile/github", resume.GitHub ?? "", ResumeDate);
        builder.AddFile("/resume/profile/github_user", resume.GitHubUser ?? "", ResumeDate);
        builder.AddFile("/resume/profile/linkedin", resume.LinkedIn ?? "", ResumeDate);
        builder.AddFile("/resume/profile/website", resume.Website ?? "", ResumeDate);
        builder.AddFile("/resume/name", FullName(resume), ResumeDate);
        builder.AddFile("/resume/contact", Contact(resume), ResumeDate);
        builder.AddFile("/resume/summary", string.Join("\n\n", resume.Paragraphs), ResumeDate);

        AddSkills(builder, resume);
        AddExperience(builder, resume);
        AddEducation(builder, resume);
        AddCertifications(builder, resume);
        AddProjects(builder, resume);
        AddPackages(builder, nuget);
        AddGitHub(builder, github);

        return builder.Build();
    }

    private static readonly DateTimeOffset ResumeDate = DateTimeOffset.UnixEpoch;

    private static string FullName(IResume resume)
    {
        var parts = new[] { resume.FirstName, resume.MiddleName, resume.LastName }
            .Where(part => !string.IsNullOrWhiteSpace(part));
        return string.Join(" ", parts);
    }

    private static string Contact(IResume resume)
    {
        var lines = new List<string> { resume.Region };
        if (!string.IsNullOrWhiteSpace(resume.Email))
        {
            lines.Add(resume.Email);
        }

        if (!string.IsNullOrWhiteSpace(resume.GitHub))
        {
            lines.Add(resume.GitHub);
        }

        if (!string.IsNullOrWhiteSpace(resume.LinkedIn))
        {
            lines.Add(resume.LinkedIn);
        }

        if (!string.IsNullOrWhiteSpace(resume.Website))
        {
            lines.Add(resume.Website);
        }

        return string.Join("\n", lines);
    }

    private static void AddSkills(Builder builder, IResume resume)
    {
        for (var index = 0; index < resume.Skills.Count; index++)
        {
            var skill = resume.Skills[index];
            var path = $"/resume/skills/{index + 1}";
            builder.AddDirectory(path, skill.SkillName, index + 1);
            builder.AddFile(path + "/name", skill.SkillName, ResumeDate);
            builder.AddFile(path + "/items", string.Join("\n", skill.Details), ResumeDate);
        }
    }

    private static void AddExperience(Builder builder, IResume resume)
    {
        for (var index = 0; index < resume.Experience.Count; index++)
        {
            var block = resume.Experience[index];
            var path = $"/resume/experience/{index + 1}";
            builder.AddDirectory(path, string.IsNullOrWhiteSpace(block.Subtitle) ? block.Title : block.Subtitle, index + 1);
            builder.AddFile(path + "/title", block.Title, ResumeDate);
            builder.AddFile(path + "/org", block.Subtitle, ResumeDate);
            builder.AddFile(path + "/location", block.Location, ResumeDate);
            builder.AddFile(path + "/start", block.StartDate, ResumeDate);
            builder.AddFile(path + "/end", block.EndDate, ResumeDate);
            builder.AddFile(path + "/dates", Dates(block), ResumeDate);
            builder.AddFile(path + "/description", block.Description, ResumeDate);
            builder.AddFile(path + "/highlight", string.Join("\n", block.Highlights), ResumeDate);
            builder.AddFile(path + "/text", Text(block), ResumeDate);
        }
    }

    private static void AddEducation(Builder builder, IResume resume)
    {
        for (var index = 0; index < resume.Education.Count; index++)
        {
            var block = resume.Education[index];
            var path = $"/resume/education/{index + 1}";
            builder.AddDirectory(path, block.Title, index + 1);
            builder.AddFile(path + "/institution", block.Title, ResumeDate);
            builder.AddFile(path + "/credential", block.Subtitle, ResumeDate);
            builder.AddFile(path + "/location", block.Location, ResumeDate);
            builder.AddFile(path + "/start", block.StartDate, ResumeDate);
            builder.AddFile(path + "/end", block.EndDate, ResumeDate);
            builder.AddFile(path + "/dates", Dates(block), ResumeDate);
            builder.AddFile(path + "/description", block.Description, ResumeDate);
            builder.AddFile(path + "/highlight", string.Join("\n", block.Highlights), ResumeDate);
            builder.AddFile(path + "/text", Text(block), ResumeDate);
        }
    }

    private static void AddCertifications(Builder builder, IResume resume)
    {
        for (var index = 0; index < resume.Certifications.Count; index++)
        {
            var cert = resume.Certifications[index];
            var path = $"/resume/certifications/{index + 1}";
            builder.AddDirectory(path, cert.Name, index + 1);
            builder.AddFile(path + "/name", cert.Name, ResumeDate);
            builder.AddFile(path + "/issuer", cert.Issuer ?? "", ResumeDate);
            builder.AddFile(path + "/id", cert.CredentialId ?? "", ResumeDate);
            builder.AddFile(path + "/date", cert.Date ?? "", ResumeDate);
        }
    }

    private static void AddProjects(Builder builder, IResume resume)
    {
        for (var projectIndex = 0; projectIndex < resume.Projects.Count; projectIndex++)
        {
            var project = resume.Projects[projectIndex];
            var path = $"/resume/projects/{project.Slug}";
            builder.AddDirectory(path, project.Name, projectIndex + 1);
            builder.AddFile(path + "/order", (projectIndex + 1).ToString(CultureInfo.InvariantCulture), ResumeDate);
            builder.AddFile(path + "/name", project.Name, ResumeDate);
            builder.AddFile(path + "/tagline", project.Tagline, ResumeDate);
            builder.AddFile(path + "/kind", project.Kind.ToString().ToLowerInvariant(), ResumeDate);
            builder.AddFile(path + "/language", project.Language ?? "", ResumeDate);
            builder.AddFile(path + "/status", project.Status ?? "", ResumeDate);
            builder.AddFile(path + "/period", project.Period ?? "", ResumeDate);
            builder.AddFile(path + "/featured", project.Featured ? "true" : "false", ResumeDate);
            builder.AddFile(path + "/paragraph", string.Join("\n\n", project.Paragraphs), ResumeDate);
            builder.AddFile(path + "/highlight", string.Join("\n", project.Highlights), ResumeDate);
            builder.AddFile(path + "/repo", project.RepositoryUrl, ResumeDate);
            builder.AddFile(path + "/callout_title", project.CalloutTitle ?? "", ResumeDate);
            builder.AddFile(path + "/callout", string.Join("\n\n", project.Callout), ResumeDate);
            builder.AddFile(path + "/limitation", string.Join("\n", project.Limitations), ResumeDate);

            for (var index = 0; index < project.Links.Count; index++)
            {
                var link = project.Links[index];
                builder.AddFile($"{path}/link/{index + 1}", $"{link.Label}|{link.Url}", ResumeDate);
            }
        }
    }

    private static void AddPackages(Builder builder, NuGetData nuget)
    {
        if (nuget.Groups.Count == 0)
        {
            return;
        }

        builder.AddDirectory("/resume/packages");
        builder.AddFile("/resume/packages/headline", $"{nuget.ProfilePackages} NuGet packages, {nuget.HeadlineDownloads} downloads", AsOf(nuget.AsOf));
        builder.AddFile("/resume/packages/as_of", nuget.AsOf, AsOf(nuget.AsOf));
        builder.AddFile("/resume/packages/profile_packages", nuget.ProfilePackages.ToString(), AsOf(nuget.AsOf));
        builder.AddFile("/resume/packages/profile_downloads", nuget.ProfileDownloads.ToString(), AsOf(nuget.AsOf));
        builder.AddFile("/resume/packages/search_packages", nuget.SearchPackages.ToString(), AsOf(nuget.AsOf));
        builder.AddFile("/resume/packages/search_downloads", nuget.SearchDownloads.ToString(), AsOf(nuget.AsOf));

        for (var index = 0; index < nuget.Groups.Count; index++)
        {
            var group = nuget.Groups[index];
            var groupPath = $"/resume/packages/groups/{index + 1}";
            builder.AddDirectory(groupPath);
            builder.AddFile(groupPath + "/name", group.Name, AsOf(nuget.AsOf));
            builder.AddFile(groupPath + "/version", group.Version, AsOf(nuget.AsOf));
            builder.AddFile(groupPath + "/meta", group.Meta ?? "", AsOf(nuget.AsOf));
            builder.AddFile(groupPath + "/description", group.Description, AsOf(nuget.AsOf));
        }

        var packageIndex = 0;
        foreach (var package in nuget.Groups.SelectMany(group => group.Packages))
        {
            packageIndex++;
            var path = $"/resume/packages/{package.Id}";
            builder.AddDirectory(path);
            builder.AddFile(path + "/order", packageIndex.ToString(CultureInfo.InvariantCulture), AsOf(nuget.AsOf));
            builder.AddFile(path + "/package", package.Id, AsOf(nuget.AsOf));
            builder.AddFile(path + "/version", package.Version, AsOf(nuget.AsOf));
            builder.AddFile(path + "/downloads", package.Downloads?.ToString(CultureInfo.InvariantCulture) ?? "", AsOf(nuget.AsOf));
            builder.AddFile(path + "/url", package.Url, AsOf(nuget.AsOf));
            builder.AddFile(path + "/group", package.Group, AsOf(nuget.AsOf));
            builder.AddFile(path + "/note", package.Note ?? "", AsOf(nuget.AsOf));
        }
    }

    private static void AddGitHub(Builder builder, GitHubData github)
    {
        if (github.Repositories.Count == 0)
        {
            return;
        }

        builder.AddDirectory("/resume/github");
        builder.AddFile("/resume/github/user", github.User, AsOf(string.Empty));
        builder.AddFile("/resume/github/model", github.Model, AsOf(string.Empty));
        builder.AddFile("/resume/github/context_window", github.ContextWindow.ToString(CultureInfo.InvariantCulture), AsOf(string.Empty));
        builder.AddFile("/resume/github/prompt_version", github.PromptVersion.ToString(CultureInfo.InvariantCulture), AsOf(string.Empty));
        builder.AddFile("/resume/github/count", github.Repositories.Count.ToString(CultureInfo.InvariantCulture), AsOf(string.Empty));

        for (var repoIndex = 0; repoIndex < github.Repositories.Count; repoIndex++)
        {
            var repository = github.Repositories[repoIndex];
            var parts = repository.Repo.Split('/', 2);
            var path = parts.Length == 2
                ? $"/resume/github/{parts[0]}/{parts[1]}"
                : $"/resume/github/{repository.Repo}";
            builder.AddDirectory(path);
            var date = AsOf(repository.LastPush);
            builder.AddFile(path + "/order", (repoIndex + 1).ToString(CultureInfo.InvariantCulture), date);
            builder.AddFile(path + "/repo", repository.Repo, date);
            builder.AddFile(path + "/name", repository.Name, date);
            builder.AddFile(path + "/summary", repository.Summary, date);
            builder.AddFile(path + "/stars", repository.Stars.ToString(CultureInfo.InvariantCulture), date);
            builder.AddFile(path + "/updated", repository.LastPush ?? "", date);
            builder.AddFile(path + "/language", repository.Language ?? "", date);
            builder.AddFile(path + "/description", repository.Description ?? "", date);
            builder.AddFile(path + "/readme", repository.ReadmeExcerpt ?? "", date);
            builder.AddFile(path + "/url", repository.Url, date);
            builder.AddFile(path + "/input_hash", repository.InputHash, date);
            builder.AddFile(path + "/model", repository.Model, date);
            builder.AddFile(path + "/context_window", repository.ContextWindow.ToString(CultureInfo.InvariantCulture), date);
            for (var index = 0; index < repository.Commits.Count; index++)
            {
                builder.AddFile($"{path}/commit/{index + 1}", repository.Commits[index], date);
            }
        }
    }

    private static string Dates(IResumeTextBlock block) =>
        string.Join(" – ", new[] { block.StartDate, block.EndDate }.Where(value => !string.IsNullOrWhiteSpace(value)));

    private static string Text(IResumeTextBlock block)
    {
        var parts = new List<string>();
        if (!string.IsNullOrWhiteSpace(block.Description))
        {
            parts.Add(block.Description);
        }

        parts.AddRange(block.Highlights);
        return string.Join("\n", parts);
    }

    private static DateTimeOffset AsOf(string? value) =>
        DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var date)
            ? date
            : ResumeDate;

    private sealed class Builder
    {
        private readonly Dictionary<string, NinePNode> nodes = new(StringComparer.Ordinal);
        private NinePNode? root;

        public void AddDirectory(string path, string? label = null, int? order = null)
        {
            path = NinePPath.Normalize(path);
            if (nodes.ContainsKey(path))
            {
                return;
            }

            if (root is null)
            {
                root = Create(path, isDirectory: true, label, order);
                nodes[path] = root;
                return;
            }

            var parentPath = Parent(path);
            var parent = EnsureDirectory(parentPath);
            var node = Create(path, isDirectory: true, label, order);
            nodes[path] = node;
            parent.Children.Add(node);
        }

        public void AddFile(string path, string text, DateTimeOffset mtime)
        {
            path = NinePPath.Normalize(path);
            if (nodes.ContainsKey(path))
            {
                throw new InvalidOperationException($"Duplicate tree path: {path}");
            }

            var parent = EnsureDirectory(Parent(path));
            var node = Create(path, isDirectory: false);
            node = new NinePNode
            {
                Path = node.Path,
                Name = node.Name,
                IsDirectory = false,
                Mode = FileMode,
                QidPath = node.QidPath,
                QidType = 0,
                MTime = mtime,
                Data = Encoding.UTF8.GetBytes(text)
            };
            nodes[path] = node;
            parent.Children.Add(node);
        }

        public NinePTree Build()
        {
            if (root is null)
            {
                throw new InvalidOperationException("Tree root was not created.");
            }

            Sort(root);
            return new NinePTree(root, nodes);
        }

        private NinePNode EnsureDirectory(string path)
        {
            path = NinePPath.Normalize(path);
            if (nodes.TryGetValue(path, out var node))
            {
                return node;
            }

            AddDirectory(path);
            return nodes[path];
        }

        private NinePNode Create(string path, bool isDirectory, string? label = null, int? order = null)
        {
            var name = path.Split('/', StringSplitOptions.RemoveEmptyEntries).LastOrDefault() ?? "resume";
            return new NinePNode
            {
                Path = path,
                Name = name,
                IsDirectory = isDirectory,
                Label = string.IsNullOrWhiteSpace(label) ? null : label,
                Order = order,
                Mode = isDirectory ? DirectoryMode : FileMode,
                QidPath = NinePNode.PathHash(path),
                QidType = isDirectory ? (byte)0x80 : (byte)0,
                MTime = ResumeDate
            };
        }

        private static string Parent(string path)
        {
            var index = path.LastIndexOf('/');
            return index <= 0 ? "/" : path[..index];
        }

        private static void Sort(NinePNode node)
        {
            node.Children.Sort((left, right) =>
            {
                if (left.Order is not null || right.Order is not null)
                {
                    var order = (left.Order ?? int.MaxValue).CompareTo(right.Order ?? int.MaxValue);
                    if (order != 0)
                    {
                        return order;
                    }
                }

                return string.CompareOrdinal(left.Name, right.Name);
            });
            foreach (var child in node.Children)
            {
                Sort(child);
            }
        }
    }
}

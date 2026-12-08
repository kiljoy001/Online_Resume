using System.Globalization;

namespace OnlineResume.Models;

public sealed class NuGetData
{
    public string User { get; set; } = "";
    public int ProfilePackages { get; set; }
    public long ProfileDownloads { get; set; }
    public int SearchPackages { get; set; }
    public long SearchDownloads { get; set; }
    public string AsOf { get; set; } = "";
    public List<NuGetGroup> Groups { get; set; } = [];

    public static NuGetData Empty => new();

    public string HeadlineDownloads
    {
        get
        {
            if (ProfileDownloads <= 0)
            {
                return "0";
            }

            var rounded = ProfileDownloads / 1000 * 1000;
            return rounded.ToString("N0", CultureInfo.InvariantCulture) + "+";
        }
    }

    public int HeadlinePackages => SearchPackages > 0 ? SearchPackages : ProfilePackages;

    public string SearchHeadlineDownloads =>
        (SearchDownloads > 0 ? SearchDownloads : ProfileDownloads)
            .ToString("N0", CultureInfo.InvariantCulture);
}

public sealed class NuGetGroup
{
    public string Name { get; set; } = "";
    public string Version { get; set; } = "";
    public string? Meta { get; set; }
    public string Description { get; set; } = "";
    public List<NuGetPackage> Packages { get; set; } = [];
}

public sealed class NuGetPackage
{
    public string Group { get; set; } = "";
    public string Id { get; set; } = "";
    public string Version { get; set; } = "";
    public long? Downloads { get; set; }
    public string? Note { get; set; }

    public string Url => "https://www.nuget.org/packages/" + Uri.EscapeDataString(Id);
}

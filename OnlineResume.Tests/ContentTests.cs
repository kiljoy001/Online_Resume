using OnlineResume.Content;
using OnlineResume.Interfaces.ResumeParts;

namespace OnlineResume.Tests;

public sealed class ContentTests
{
    private static string DataPath =>
        Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "data", "resume.tab"));

    [Fact]
    public void RealResumeDataLoadsAndValidates()
    {
        var resume = ResumeDataLoader.Load(DataPath);

        Assert.Equal("Scott", resume.FirstName);
        Assert.Equal("Guyton", resume.LastName);
        Assert.NotEmpty(resume.Skills);
        Assert.NotEmpty(resume.Experience);
        Assert.NotEmpty(resume.Education);
        Assert.NotEmpty(resume.Certifications);
        Assert.NotEmpty(resume.Projects);
    }

    [Fact]
    public void RealResumeDataHasThreeHardwareProjectsWithLimitations()
    {
        var resume = ResumeDataLoader.Load(DataPath);
        var hardware = resume.Projects.Where(project => project.Kind == ProjectKind.Hardware).ToArray();

        Assert.Equal(3, hardware.Length);
        Assert.Contains(hardware, project => project.Slug == "harvey-goyave");
        Assert.Contains(hardware, project => project.Slug == "harvey-borneo");
        Assert.Contains(hardware, project => project.Slug == "harvey-opi3b");
        Assert.All(hardware, project => Assert.NotEmpty(project.Limitations));
    }

    [Fact]
    public void RealResumeDataRecordsTheHarveyDeviceCorrections()
    {
        var resume = ResumeDataLoader.Load(DataPath);
        var goyave = resume.Projects.Single(project => project.Slug == "harvey-goyave");
        var borneo = resume.Projects.Single(project => project.Slug == "harvey-borneo");
        var opi3b = resume.Projects.Single(project => project.Slug == "harvey-opi3b");

        Assert.Contains("Spreadtrum SC7730 (SC8830 family)", string.Join(" ", goyave.Paragraphs), StringComparison.Ordinal);
        Assert.Equal("https://github.com/kiljoy001/harvey-danger", goyave.RepositoryUrl);
        Assert.Equal("https://github.com/kiljoy001/harvey-danger", borneo.RepositoryUrl);

        Assert.Equal("Harvey on Orange Pi 3B (RK3566)", opi3b.Name);
        Assert.Equal("https://github.com/kiljoy001/harvey-danger", opi3b.RepositoryUrl);
        var text = string.Join(" ", opi3b.Paragraphs.Concat(opi3b.Highlights));
        Assert.Contains("arm64 Harvey port", text, StringComparison.Ordinal);
        Assert.Contains("shaded, blended and textured quads", text, StringComparison.Ordinal);
        Assert.Contains("off-screen surface", text, StringComparison.Ordinal);
        Assert.Contains("VOP2 display controller", text, StringComparison.Ordinal);
        Assert.Contains("IOMMU mapping", text, StringComparison.Ordinal);
        Assert.Contains("GPU submit ring with fences", text, StringComparison.Ordinal);
        Assert.Contains("HDMI output came up on a real monitor on 2026-12-01", text, StringComparison.Ordinal);
        Assert.Contains("RK809 PMIC", text, StringComparison.Ordinal);
        Assert.Contains("pmicfs", text, StringComparison.Ordinal);
        Assert.Contains("vendor source and reverse-engineered firmware", text, StringComparison.Ordinal);
    }

    [Fact]
    public void RealResumeDataHasNoPhoneNumberOrStreetAddress()
    {
        var text = File.ReadAllText(DataPath);

        TestAssertions.AssertNoSensitiveContent(text);
    }

    [Fact]
    public void RealResumeDataLabelsThePhoneProjectAndHasNoPhoneNumber()
    {
        var resume = ResumeDataLoader.Load(DataPath);
        var phone = resume.Projects.Single(project => project.Slug == "harvey-borneo");

        Assert.Equal("Harvey on Motorola Moto G Power (2021)", phone.Name);
        Assert.Contains("SM6115", string.Join(" ", phone.Paragraphs));
        Assert.DoesNotContain("phone", phone.Name, StringComparison.OrdinalIgnoreCase);
        TestAssertions.AssertNoSensitiveContent(File.ReadAllText(DataPath));
    }

    [Fact]
    public void RealResumeDataIncludesFogWithFactualProjectCopy()
    {
        var resume = ResumeDataLoader.Load(DataPath);
        var fog = resume.Projects.Single(project => project.Slug == "fog");
        var text = string.Join(" ", fog.Paragraphs.Concat(fog.Highlights));

        Assert.Equal("Fog", fog.Name);
        Assert.Equal("Public", fog.Status);
        Assert.Equal("https://github.com/kiljoy001/Fog", fog.RepositoryUrl);
        Assert.Contains("Plan 9", fog.Tagline, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Plan 9", text, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("Orleans", text, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("9P2000", text, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("1,600+", text, StringComparison.Ordinal);
        Assert.DoesNotContain("production-ready", text, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void LoaderRejectsUnknownKeys()
    {
        var error = Assert.Throws<TabFormatException>(() => ResumeDataLoader.LoadFromText("""
            type=profile
            	first_name=Scott
            	last_name=Guyton
            	headline=Architect
            	region=Renton, Washington
            	typo=value
            """));

        Assert.Contains("typo", error.Message);
    }

    [Fact]
    public void LoaderRejectsMissingRequiredFields()
    {
        var error = Assert.Throws<TabFormatException>(() => ResumeDataLoader.LoadFromText("""
            type=profile
            	first_name=Scott
            """));

        Assert.Contains("last_name", error.Message);
    }

    [Fact]
    public void LoaderRejectsDuplicateProjectSlugs()
    {
        var error = Assert.Throws<TabFormatException>(() => ResumeDataLoader.LoadFromText("""
            type=profile
            	first_name=Scott
            	last_name=Guyton
            	headline=Architect
            	region=Renton, Washington

            type=skill
            	category=Systems
            	item=C

            type=experience
            	title=Engineer
            	organization=Example
            	start=2020
            	end=Present

            type=education
            	institution=Example
            	credential=Degree

            type=project
            	slug=fog
            	name=Fog
            	tagline=One
            	repo=https://example.test/fog
            	paragraph=First.

            type=project
            	slug=fog
            	name=Fog again
            	tagline=Two
            	repo=https://example.test/fog2
            	paragraph=Second.
            """));

        Assert.Contains("fog", error.Message);
    }

    [Fact]
    public void LoaderRejectsForbiddenContactKeys()
    {
        var error = Assert.Throws<TabFormatException>(() => ResumeDataLoader.LoadFromText("""
            type=profile
            	first_name=Scott
            	last_name=Guyton
            	headline=Architect
            	region=Renton, Washington
            	phone=555-0100
            """));

        Assert.Contains("phone", error.Message);
    }

    [Fact]
    public void LoaderRejectsSensitiveContentInsideAValue()
    {
        var error = Assert.Throws<TabFormatException>(() => ResumeDataLoader.LoadFromText("""
            type=profile
            	first_name=Scott
            	last_name=Guyton
            	headline=Architect
            	region=Renton, Washington
            	paragraph=Call 555-0100 for details.
            """));

        Assert.Contains("paragraph", error.Message);
    }
}

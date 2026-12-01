using OnlineResume.Content;

namespace OnlineResume.Tests;

public sealed class ParserTests
{
    [Fact]
    public void ParsesRecordsAndRepeatedFieldsInOrder()
    {
        const string text = """
            type=profile
            	first_name=Scott
            	last_name=Guyton

            type=skill
            	category=AI orchestration
            	item=Claude Code
            	item=Prompt engineering
            """;

        var records = TabTable.Parse(text, "test.tab");

        Assert.Equal(2, records.Count);
        Assert.Equal("profile", records[0].Type);
        Assert.Equal("Scott", records[0].Value("first_name"));
        Assert.Equal(["Claude Code", "Prompt engineering"], records[1].Values("item"));
    }

    [Fact]
    public void IgnoresCommentsAndBlankLines()
    {
        const string text = """
            # top comment
            type=profile
            	first_name=Scott
            	# indented comment

            	last_name=Guyton
            """;

        var records = TabTable.Parse(text);

        Assert.Single(records);
        Assert.Equal("Guyton", records[0].Value("last_name"));
    }

    [Fact]
    public void KeepsEqualsSignsInsideValues()
    {
        const string text = """
            type=project
            	slug=fog
            	repo=https://example.test/a=b
            """;

        var records = TabTable.Parse(text);

        Assert.Equal("https://example.test/a=b", records[0].Value("repo"));
    }

    [Fact]
    public void RejectsAFieldBeforeAnyRecord()
    {
        var error = Assert.Throws<TabFormatException>(() =>
            TabTable.Parse("first_name=Scott", "bad.tab"));

        Assert.Equal("bad.tab", error.SourceName);
        Assert.Equal(1, error.LineNumber);
    }

    [Fact]
    public void RejectsANonTypeTopLevelLine()
    {
        var error = Assert.Throws<TabFormatException>(() =>
            TabTable.Parse("not-a-record", "bad.tab"));

        Assert.Equal(1, error.LineNumber);
    }

    [Fact]
    public void RejectsTypeWithoutAValue()
    {
        var error = Assert.Throws<TabFormatException>(() =>
            TabTable.Parse("type=", "bad.tab"));

        Assert.Equal(1, error.LineNumber);
    }

    [Fact]
    public void RejectsMalformedFieldWithoutEquals()
    {
        var error = Assert.Throws<TabFormatException>(() =>
            TabTable.Parse("type=profile\n\tbroken", "bad.tab"));

        Assert.Equal(2, error.LineNumber);
    }

    [Fact]
    public void ReportsSourceAndLineForLaterErrors()
    {
        const string text = """
            type=profile
            	first_name=Scott
            broken
            """;

        var error = Assert.Throws<TabFormatException>(() =>
            TabTable.Parse(text, "resume.tab"));

        Assert.Equal("resume.tab", error.SourceName);
        Assert.Equal(3, error.LineNumber);
    }
}

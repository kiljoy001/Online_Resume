using NinePSharp.Constants;
using NinePSharp.Messages;
using OnlineResume.Content;
using OnlineResume.Models;
using OnlineResume.NineP;

namespace OnlineResume.Client.Services;

public sealed class ClientNinePSession : IAsyncDisposable
{
    private readonly HttpClient http;
    private NinePClientSession? session;

    public ClientNinePSession(HttpClient http)
    {
        this.http = http;
    }

    public NinePTree? Tree => session?.Tree;
    public IReadOnlyList<NinePMessageEvent> Messages => session?.Messages ?? [];
    public event Action<NinePMessageEvent>? Message;

    public async Task StartAsync(CancellationToken cancellationToken = default)
    {
        var resumeText = await http.GetStringAsync("/data/resume.tab", cancellationToken);
        var githubText = await http.GetStringAsync("/data/github.tab", cancellationToken);
        var nugetText = await http.GetStringAsync("/data/nuget.tab", cancellationToken);

        var resume = ResumeDataLoader.LoadFromText(resumeText, "data/resume.tab");
        var github = GitHubDataLoader.LoadFromText(githubText, "data/github.tab");
        var nuget = NuGetDataLoader.LoadFromText(nugetText, "data/nuget.tab");

        var tree = NinePTreeBuilder.Build(resume, github, nuget);
        session = await NinePClientSession.StartAsync(tree, cancellationToken);
        session.Message += message => Message?.Invoke(message);
    }

    public Task<string> ReadFileAsync(string path, CancellationToken cancellationToken = default) =>
        session?.ReadFileAsync(path, cancellationToken)
        ?? throw new InvalidOperationException("The 9P session has not started.");

    public Task<IReadOnlyList<NinePEntry>> ListAsync(string path, CancellationToken cancellationToken = default) =>
        session?.ListAsync(path, cancellationToken)
        ?? throw new InvalidOperationException("The 9P session has not started.");

    public Task<Qid[]> WalkAsync(string path, CancellationToken cancellationToken = default) =>
        session?.WalkAsync(path, cancellationToken)
        ?? throw new InvalidOperationException("The 9P session has not started.");

    public Task<Stat> StatAsync(string path, CancellationToken cancellationToken = default) =>
        session?.StatAsync(path, cancellationToken)
        ?? throw new InvalidOperationException("The 9P session has not started.");

    public async ValueTask DisposeAsync()
    {
        if (session is not null)
        {
            await session.DisposeAsync();
        }
    }
}

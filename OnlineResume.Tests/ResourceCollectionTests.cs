using System.Net;
using System.Text;
using OnlineResume.Prerender;

namespace OnlineResume.Tests;

public sealed class ResourceCollectionTests
{
    [Fact]
    public void FindsTheFingerprintedModuleInsideBlazorComponentState()
    {
        var inner = Convert.ToBase64String(
            Encoding.UTF8.GetBytes("\"./_framework/resource-collection.ZOFgT.js\""));
        var state = Convert.ToBase64String(
            Encoding.UTF8.GetBytes($"{{\"resource\":\"{inner}\"}}"));
        var html = $"<html><body><!--Blazor-WebAssembly-Component-State:{state}--></body></html>";

        var paths = StaticSiteGenerator.FindResourceCollectionPaths(html).ToArray();

        Assert.Contains("_framework/resource-collection.ZOFgT.js", paths);
    }

    [Fact]
    public async Task CapturesTheHostGeneratedModuleAndItsFingerprint()
    {
        const string module = "export function get() { return []; }\n";
        using var http = new HttpClient(new StubHandler(module))
        {
            BaseAddress = new Uri("http://127.0.0.1/")
        };
        var output = Path.Combine(Path.GetTempPath(), "online-resume-rc-" + Guid.NewGuid().ToString("N"));
        var written = new List<string>();

        try
        {
            await StaticSiteGenerator.CaptureResourceCollectionsAsync(
                http,
                output,
                ["_framework/resource-collection.ZOFgT.js"],
                written,
                TestContext.Current.CancellationToken);

            Assert.Contains("_framework/resource-collection.js", written);
            Assert.Contains("_framework/resource-collection.ZOFgT.js", written);
            Assert.Equal(
                module,
                await File.ReadAllTextAsync(
                    Path.Combine(output, "_framework", "resource-collection.ZOFgT.js"),
                    TestContext.Current.CancellationToken));
        }
        finally
        {
            if (Directory.Exists(output))
            {
                Directory.Delete(output, recursive: true);
            }
        }
    }

    private sealed class StubHandler : HttpMessageHandler
    {
        private readonly string module;

        public StubHandler(string module)
        {
            this.module = module;
        }

        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request,
            CancellationToken cancellationToken)
        {
            var path = request.RequestUri?.AbsolutePath ?? string.Empty;
            var response = path.EndsWith("resource-collection.js", StringComparison.Ordinal)
                || path.Contains("resource-collection.", StringComparison.Ordinal)
                ? new HttpResponseMessage(HttpStatusCode.OK)
                {
                    Content = new StringContent(module, Encoding.UTF8, "application/javascript")
                }
                : new HttpResponseMessage(HttpStatusCode.NotFound);

            return Task.FromResult(response);
        }
    }
}

using OnlineResume.Components;
using OnlineResume.Content;
using OnlineResume.Interfaces;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddRazorComponents();
builder.Services.AddSingleton<IResume>(_ =>
    ResumeDataLoader.Load(ResumeDataPath.Resolve(builder.Environment.ContentRootPath)));

var app = builder.Build();

app.UseStaticFiles();
app.MapRazorComponents<App>();
app.MapGet("/api/resume.json", (IResume resume) => Results.Json(resume));

app.Run();

public partial class Program
{
}

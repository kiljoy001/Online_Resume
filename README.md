# Online_Resume

ASP.NET Core 2.1 Web API prototype for an online resume site. It defines resume interfaces and models, a file-upload endpoint and a placeholder view endpoint, with Azure Key Vault configuration and Azure Blob Storage dependencies. Most model implementations and the blob upload utility are unfinished.

## What it does

- `Program.cs` creates the web host and adds Azure Key Vault as a configuration source. In non-Debug builds it reads `VaultName`; in Debug builds it reads `OnlineResumeDevSecrets:VaultName`.
- `Startup.cs` enables MVC with 2.1 compatibility and registers `IResume` -> `Resume`, `IResumeSkill` -> `ResumeSkill` and `IResumeTextBlock` -> `ResumeTextBlock` as scoped services, and `IUploadToBlob` -> `UploadToBlob` as a singleton.
- `UploadResumeController` is routed at `api/UploadResume`. Its `POST api/UploadResume/UploadFiles` action accepts a list of `IFormFile`, sums their lengths, copies each uploaded file to the same temporary file path (opened with `FileMode.Create` for each file) and returns the file count, total size and temp path. It does not call Azure Blob Storage.
- `ViewResumeController` is routed at `api/ViewResume` and contains the template `GET`, `POST`, `PUT` and `DELETE` actions returning `"value1"`, `"value2"` or `"value"`.
- `IResume` defines name, phone, education, experience, projects and skills properties. `IResumeTextBlock` defines title, start date, end date and description; `IResumeSkill` defines a skill name and numeric self-rating.
- `Resume`, `ResumeSkill` and `ResumeTextBlock` implement those interfaces, but every property getter and setter throws `NotImplementedException`.
- `Utility/IOCContainers.cs` and `Utility/UploadToBlob.cs` are empty classes.

## Layout

- `OnlineResume.sln` - solution containing the web and test projects.
- `OnlineResume/Program.cs`, `Startup.cs` - host and service configuration.
- `OnlineResume/Controllers/` - upload and view-resume controllers.
- `OnlineResume/Interfaces/` - resume, resume-part and upload interfaces.
- `OnlineResume/Models/` - resume model classes.
- `OnlineResume/Utility/` - empty IOC container and blob-upload classes.
- `OnlineResumeTests/` - MSTest project.
- `OnlineResume/Properties/PublishProfiles/` - an Azure Web Deploy publish profile.
- `LICENSE` - GNU General Public License version 2.

## Requirements

- .NET Core SDK 2.1.
- NuGet packages: Autofac 4.9.2, Microsoft.AspNetCore.App, Microsoft.Azure.Services.AppAuthentication 1.0.3, Microsoft.Azure.Storage.Blob 10.0.0, Microsoft.Extensions.Configuration 2.1.1, Microsoft.Extensions.Configuration.AzureKeyVault 2.1.1, Microsoft.VisualStudio.Web.CodeGeneration.Design 2.1.1 and Newtonsoft.Json 12.0.1.
- An Azure Key Vault and credentials for the configured identity. Startup always calls `AddAzureKeyVault`, so the vault name must resolve in both Debug and Release.

## Build / Run

From the repository root:

```sh
dotnet build OnlineResume.sln
dotnet run --project OnlineResume
```

`Properties/launchSettings.json` defines an IIS Express profile and a project profile using `https://localhost:5001` and `http://localhost:5000`. Running the application requires the Key Vault configuration described above; the build itself does not.

## Tests

`OnlineResumeTests` targets `netcoreapp2.1` with MSTest 1.3.2. It contains a single test class, `UnitTest1`, with an empty `TestMethod1` and no assertions. Run it with `dotnet test`.

## Status / Notes

The project is an incomplete scaffold: there are no views or `wwwroot` content, the upload action does not store files in Blob Storage, and all resume models throw `NotImplementedException`. The last commit is 2019-04-08. The project is licensed under the GNU General Public License version 2; see `LICENSE`.

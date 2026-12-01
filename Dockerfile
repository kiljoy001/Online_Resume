FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src

COPY OnlineResume/OnlineResume.csproj OnlineResume/
COPY data/ data/
RUN dotnet restore OnlineResume/OnlineResume.csproj

COPY OnlineResume/ OnlineResume/
RUN dotnet publish OnlineResume/OnlineResume.csproj -c Release -o /app/publish --no-restore
RUN dotnet /app/publish/OnlineResume.dll --prerender /out

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /out /usr/share/nginx/html
EXPOSE 80

@echo off
rem Usage: build.cmd "folder that contains BilibiliDM_PluginFramework.dll"
setlocal
set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if "%~1"=="" (echo Usage: build.cmd "folder of Bililive_dm" & exit /b 1)
if not exist "%~1\BilibiliDM_PluginFramework.dll" (echo BilibiliDM_PluginFramework.dll not found in "%~1" & exit /b 1)
"%CSC%" /nologo /codepage:65001 /target:library /optimize+ /out:"%~dp0FishLive.dll" /lib:"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\WPF" ^
  /r:"%~1\BilibiliDM_PluginFramework.dll" /r:WindowsBase.dll /r:System.Net.Http.dll /r:System.Web.Extensions.dll /r:Microsoft.VisualBasic.dll "%~dp0FishLive.cs"

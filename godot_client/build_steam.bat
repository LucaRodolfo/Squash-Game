@echo off
setlocal
if not "%~2"=="" goto usage
if "%~1"=="" goto release
if /i not "%~1"=="--spacewar" goto usage
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "%~dp0tools\build_windows.ps1" steam -Spacewar
exit /b %errorlevel%
:release
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "%~dp0tools\build_windows.ps1" steam
exit /b %errorlevel%
:usage
echo Usage: build_steam.bat [--spacewar] 1>&2
exit /b 2

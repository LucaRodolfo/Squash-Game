@echo off
setlocal
if not "%~1"=="" (
    echo Usage: build_dev.bat 1>&2
    exit /b 2
)
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "%~dp0tools\build_windows.ps1" dev
exit /b %errorlevel%

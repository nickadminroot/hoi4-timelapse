@echo off
setlocal DisableDelayedExpansion
if exist "%~dp0hoi4-watch.exe" (
    "%~dp0hoi4-watch.exe" %*
) else if exist "%~dp0hoi4-watch.py" (
    python "%~dp0hoi4-watch.py" %*
) else if exist "%LOCALAPPDATA%\Programs\Chronos HOI4 Recorder\hoi4-watch.exe" (
    "%LOCALAPPDATA%\Programs\Chronos HOI4 Recorder\hoi4-watch.exe" %*
) else (
    goto :missing
)
if not errorlevel 1 exit /b 0
:missing
echo Get the Windows installer at:
echo https://github.com/nickadminroot/hoi4-timelapse/releases/latest/download/Chronos-Recorder.msi
pause
exit /b 1

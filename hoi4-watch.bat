@echo off
setlocal DisableDelayedExpansion
if exist "%~dp0hoi4-watch.exe" (
    "%~dp0hoi4-watch.exe" %*
) else if exist "%~dp0hoi4-watch.py" (
    python "%~dp0hoi4-watch.py" %*
) else (
    goto :missing
)
if not errorlevel 1 exit /b 0
:missing
echo Get the standalone Windows recorder at:
echo https://github.com/nickadminroot/hoi4-timelapse/releases/latest/download/hoi4-watch.exe
pause
exit /b 1

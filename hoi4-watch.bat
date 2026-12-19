@echo off
setlocal DisableDelayedExpansion
set "WATCH_SELF=%~f0"
set "WATCH_SOURCE=%~1"
set "WATCH_ROOT=%~2"
powershell.exe -NoLogo -NoProfile -Command "try { $code = [IO.File]::ReadAllText($env:WATCH_SELF) -split '(?m)^# POWERSHELL',2; & ([scriptblock]::Create($code[1])) } catch { Write-Host $_ -ForegroundColor Red; exit 1 }"
if errorlevel 1 pause
exit /b
# POWERSHELL
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$source = $env:WATCH_SOURCE
if (!$source) {
    $source = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'Paradox Interactive\Hearts of Iron IV\save games\autosave.hoi4'
}
$root = $env:WATCH_ROOT
if (!$root) { $root = Join-Path $env:USERPROFILE 'HOI4-Timelapse' }
$source = [IO.Path]::GetFullPath($source)
$session = [IO.Path]::Combine([IO.Path]::GetFullPath($root), ([DateTime]::UtcNow.ToString('yyyyMMdd-HHmmssZ') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8)))
[void][IO.Directory]::CreateDirectory($session)
$temp = Join-Path $session '.frame.part'
function Stamp {
    $f = [IO.FileInfo]::new($source)
    if (!$f.Exists -or !$f.Length) { return 'missing' }
    return "$($f.LastWriteTimeUtc.Ticks):$($f.Length):$($f.CreationTimeUtc.Ticks)"
}
function WriterActive {
    # A handle opened for writing conflicts even if the writer allows readers.
    # Release the probe immediately so compression never blocks the game.
    try {
        $probe = [IO.File]::Open($source, 'Open', 'Read', 'Read, Delete')
        $probe.Dispose()
        return $false
    } catch [IO.IOException] {
        if (($_.Exception.HResult -band 65535) -eq 32) { return $true }
        throw
    }
}
function Snapshot {
    # Let the game replace or rewrite the file even during this short read.
    $stream = [IO.File]::Open($source, 'Open', 'Read', 'ReadWrite, Delete')
    try {
        $reader = [IO.BinaryReader]::new($stream)
        $size = $stream.Length
        $data = $reader.ReadBytes($size)
        if ($data.Length -ne $size -or !$size) { throw 'Save changed during read' }
        return ,$data
    } finally { $stream.Dispose() }
}
function Store($name, $bytes) {
    $file = [IO.File]::Create($temp)
    try {
        $zip = [IO.Compression.ZipArchive]::new($file, 'Create')
        try {
            $entry = $zip.CreateEntry("$name.hoi4", 'Fastest').Open()
            try { $entry.Write($bytes, 0, $bytes.Length) } finally { $entry.Dispose() }
        } finally { $zip.Dispose() }
    } finally { $file.Dispose() }
    [IO.File]::Move($temp, (Join-Path $session "$name.zip"))
}
$sha = [Security.Cryptography.SHA256]::Create()
$last = Stamp
$previousHash = ''
$count = 0
Write-Host "Watching: $source`nOutput: $session`nWaiting for the NEXT save. Ctrl+C to stop."
try {
    while ($true) {
        Start-Sleep -Milliseconds 200
        try {
            $current = Stamp
            if ($current -eq 'missing') { $last = 'missing'; continue }
            if ($current -eq $last) { continue }
            Start-Sleep -Milliseconds 400
            if ((Stamp) -ne $current) { continue }
            if (WriterActive) { continue }
            $bytes = Snapshot
            if ((Stamp) -ne $current) { continue }
            $hash = [Convert]::ToBase64String($sha.ComputeHash($bytes))
            if ($hash -ne $previousHash) {
                $name = '{0:D6}_{1:yyyyMMdd-HHmmssfff}Z' -f ($count+1), [DateTime]::UtcNow
                Store $name $bytes
                $previousHash = $hash
                $count++
                Write-Host "Saved $name.zip"
            }
            $last = $current
        } catch {
            Write-Warning "Retrying: $_"
            Start-Sleep -Seconds 1
        } finally { $bytes = $null }
    }
} finally {
    $sha.Dispose()
    [IO.File]::Delete($temp)
}

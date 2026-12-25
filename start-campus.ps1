$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Test-Course {
    try {
        $r = Invoke-RestMethod -Uri 'http://127.0.0.1:12345/getDevices?page=1&pageSize=1' -TimeoutSec 2
        return ($null -ne $r)
    } catch { return $false }
}
if (-not (Test-Course)) {
    $folder = Join-Path $PSScriptRoot 'course-server'
    $exe = Get-ChildItem -LiteralPath $folder -Filter '*.exe' -Recurse -ErrorAction SilentlyContinue | Where-Object { $_.BaseName -eq ([string][char]0x6A21 + [char]0x62DF + [char]0x670D + [char]0x52A1 + [char]0x7AEF) } | Select-Object -First 1
    if (-not $exe) { throw 'Extract the original instructor server ZIP into course-server first.' }
    Start-Process -FilePath $exe.FullName -WorkingDirectory $exe.DirectoryName
    for ($i=0; $i -lt 20; $i++) {
        if (Test-Course) { break }
        Start-Sleep -Seconds 1
    }
    if (-not (Test-Course)) { throw 'Instructor service unavailable on port 12345. Check its window and official startup instructions.' }
}
Write-Host 'Instructor API ready. Open http://127.0.0.1:5500 after frontend starts.'
py dev-server.py

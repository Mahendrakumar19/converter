param(
  [string]$BackupDir = "$PSScriptRoot\..\backups\postgres",
  [string]$EnvFile = "$PSScriptRoot\..\.env"
)

$ErrorActionPreference = "Stop"

$pgDump = Join-Path $env:USERPROFILE ".local\localization-infra\postgresql\pgsql\bin\pg_dump.exe"
$pgRestore = Join-Path $env:USERPROFILE ".local\localization-infra\postgresql\pgsql\bin\pg_restore.exe"

if (-not (Test-Path $pgDump)) {
  throw "pg_dump.exe not found at $pgDump"
}

$dbLine = Get-Content $EnvFile | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1
if (-not $dbLine) {
  throw "DATABASE_URL not found in $EnvFile"
}

$rawUrl = ($dbLine -split '=', 2)[1].Trim().Trim('"')
$cleanUrl = $rawUrl -replace '\?.*$', ''

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$backupFile = Join-Path $BackupDir "video_localization_$timestamp.dump"

& $pgDump -Fc --no-owner --no-acl -d $cleanUrl -f $backupFile
if ($LASTEXITCODE -ne 0) {
  throw "pg_dump failed with exit code $LASTEXITCODE"
}

# Verify archive table of contents is readable
$toc = & $pgRestore -l $backupFile
if ($LASTEXITCODE -ne 0) {
  throw "pg_restore verification failed with exit code $LASTEXITCODE"
}

$sizeBytes = (Get-Item $backupFile).Length
Write-Host "BACKUP_OK file=$backupFile sizeBytes=$sizeBytes tocEntries=$($toc.Count)"

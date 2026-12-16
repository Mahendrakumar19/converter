param(
  [Parameter(Mandatory = $true)]
  [string]$BackupFile,
  [Parameter(Mandatory = $true)]
  [string]$TargetDatabase,
  [string]$EnvFile = "$PSScriptRoot\..\.env",
  [switch]$AllowPrimaryOverwrite
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $BackupFile)) {
  throw "Backup file not found: $BackupFile"
}

if ($TargetDatabase -eq "video_localization" -and -not $AllowPrimaryOverwrite) {
  throw "Refusing to overwrite primary database 'video_localization' without -AllowPrimaryOverwrite."
}

$pgBin = Join-Path $env:USERPROFILE ".local\localization-infra\postgresql\pgsql\bin"
$psql = Join-Path $pgBin "psql.exe"
$pgRestore = Join-Path $pgBin "pg_restore.exe"

$dbLine = Get-Content $EnvFile | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1
$rawUrl = ($dbLine -split '=', 2)[1].Trim().Trim('"')
$adminUrl = ($rawUrl -replace '/video_localization(\?.*)?$', '/postgres')

# Drop & recreate target scratch DB safely when restoring into non-primary DB
if (-not $AllowPrimaryOverwrite) {
  & $psql -d $adminUrl -c "DROP DATABASE IF EXISTS `"$TargetDatabase`";"
  if ($LASTEXITCODE -ne 0) { throw "DROP DATABASE failed" }
  & $psql -d $adminUrl -c "CREATE DATABASE `"$TargetDatabase`";"
  if ($LASTEXITCODE -ne 0) { throw "CREATE DATABASE failed" }
}

$targetUrl = ($rawUrl -replace '/video_localization(\?.*)?$', "/$TargetDatabase")
& $pgRestore --no-owner --no-acl -d $targetUrl $BackupFile
if ($LASTEXITCODE -ne 0) {
  throw "pg_restore failed with exit code $LASTEXITCODE"
}

$rowCheck = & $psql -d $targetUrl -t -A -c "SELECT (SELECT count(*) FROM organizations) || ':' || (SELECT count(*) FROM translations) || ':' || (SELECT count(*) FROM translation_segments);"
if ($LASTEXITCODE -ne 0) {
  throw "Verification query failed on restored DB"
}

Write-Host "RESTORE_OK targetDb=$TargetDatabase counts(orgs:translations:segments)=$rowCheck"

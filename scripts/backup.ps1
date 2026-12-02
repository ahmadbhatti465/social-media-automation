param(
  [string]$OutRoot = "backups",
  [int]$Keep = 14,
  [switch]$SkipMedia,
  [switch]$SkipWorkflows
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-RepoRoot
Set-Location $root

$values = Read-DotEnv
$project = Get-ComposeValue -Values $values -Key "COMPOSE_PROJECT_NAME" -Default "rea"
$dbUser = Get-ComposeValue -Values $values -Key "POSTGRES_USER" -Default "n8n"
$dbName = Get-ComposeValue -Values $values -Key "POSTGRES_DB" -Default "n8n"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"

if (-not [System.IO.Path]::IsPathRooted($OutRoot)) {
  $OutRoot = Join-Path $root $OutRoot
}
New-Item -ItemType Directory -Path $OutRoot -Force | Out-Null
$dest = Join-Path $OutRoot $stamp
New-Item -ItemType Directory -Path $dest -Force | Out-Null
$destAbs = (Resolve-Path -LiteralPath $dest).Path

Write-Host "`n=== Backup $stamp ===" -ForegroundColor Cyan
Write-Host "Target: $destAbs`n"

$notes = @()
$pgId = (docker compose ps -q postgres 2>$null | Out-String).Trim()
if (-not $pgId) { throw "postgres container is not running - start the stack first" }

# 1. Postgres ----------------------------------------------------------------
Write-Host "[1/3] Dumping Postgres..." -ForegroundColor Cyan
$remoteDump = "/tmp/rea-backup-$stamp.dump"
docker compose exec -T postgres pg_dump -U $dbUser -d $dbName -Fc -f $remoteDump
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }

$dumpPath = Join-Path $dest "postgres.dump"
docker cp "${pgId}:$remoteDump" $dumpPath
if ($LASTEXITCODE -ne 0) { throw "docker cp of postgres.dump failed" }
docker compose exec -T postgres rm -f $remoteDump 2>$null | Out-Null

$magic = New-Object byte[] 5
$stream = [System.IO.File]::OpenRead($dumpPath)
try { $read = $stream.Read($magic, 0, 5) } finally { $stream.Dispose() }
if ($read -ne 5 -or [System.Text.Encoding]::ASCII.GetString($magic, 0, 5) -ne "PGDMP") {
  throw "postgres.dump does not look like a pg_dump custom-format archive"
}
Write-Host "      postgres.dump ($([Math]::Round((Get-Item $dumpPath).Length / 1MB, 1)) MB)" -ForegroundColor Green

# 2. Media -------------------------------------------------------------------
if (-not $SkipMedia) {
  Write-Host "[2/3] Archiving media..." -ForegroundColor Cyan
  $mediaPath = Join-Path $dest "media.tar.gz"
  $studioId = (docker compose ps -q studio 2>$null | Out-String).Trim()
  $remoteMedia = "/tmp/rea-media-$stamp.tar.gz"
  $mediaOk = $false

  if ($studioId) {
    docker compose exec -T studio tar czf $remoteMedia -C /app/media .
    if ($LASTEXITCODE -eq 0) {
      docker cp "${studioId}:$remoteMedia" $mediaPath
      $mediaOk = ($LASTEXITCODE -eq 0)
      docker exec $studioId rm -f $remoteMedia 2>$null | Out-Null
    }
  }

  if (-not $mediaOk) {
    # The media volume exists even when Studio is stopped. Fall back to a
    # throwaway container so a backup does not depend on app uptime.
    $volume = (docker volume ls -q `
      --filter "label=com.docker.compose.project=$project" `
      --filter "label=com.docker.compose.volume=media" 2>$null | Select-Object -First 1)
    if (-not $volume) {
      # A brand-new install may not have created the volume yet.
      $notes += "media volume not found for project '$project'"
      Write-Host "      media volume not found (no media yet)" -ForegroundColor Yellow
    } else {
      docker run --rm --user root `
        -v "${volume}:/data:ro" `
        -v "${destAbs}:/backup" `
        alpine sh -c "tar czf /backup/media.tar.gz -C /data ."
      if ($LASTEXITCODE -ne 0) { throw "media archive failed" }
      $mediaOk = $true
    }
  }

  if ($mediaOk -and (Test-Path -LiteralPath $mediaPath)) {
    Write-Host "      media.tar.gz ($([Math]::Round((Get-Item $mediaPath).Length / 1MB, 1)) MB)" -ForegroundColor Green
  } elseif (-not ($notes -contains "media volume not found for project '$project'")) {
    $notes += "media archive skipped or empty"
    Write-Host "      media archive skipped" -ForegroundColor Yellow
  }
} else {
  Write-Host "[2/3] Skipping media (-SkipMedia)" -ForegroundColor Yellow
}

# 3. n8n workflows -----------------------------------------------------------
if (-not $SkipWorkflows) {
  Write-Host "[3/3] Exporting n8n workflows..." -ForegroundColor Cyan
  $wfDir = Join-Path $dest "n8n-workflows"
  New-Item -ItemType Directory -Path $wfDir -Force | Out-Null
  $n8nId = (docker compose ps -q n8n 2>$null | Out-String).Trim()
  $exported = $false

  if ($n8nId) {
    $remoteWf = "/tmp/rea-workflows-$stamp"
    docker compose exec -T n8n sh -c "rm -rf $remoteWf && mkdir -p $remoteWf && n8n export:workflow --all --separate --output=$remoteWf" 2>$null
    if ($LASTEXITCODE -eq 0) {
      docker cp "${n8nId}:$remoteWf/." $wfDir
      $exported = ($LASTEXITCODE -eq 0)
      docker exec $n8nId rm -rf $remoteWf 2>$null | Out-Null
    }
  }

  if (-not $exported) {
    # Best effort: keep the versioned JSON in the repo even if n8n is down.
    Copy-Item -Path (Join-Path $root "n8n/workflows/*.json") -Destination $wfDir -Force
    $notes += "n8n was not reachable; copied repo workflow JSON instead"
    Write-Host "      n8n unavailable; copied repo JSON" -ForegroundColor Yellow
  } else {
    Write-Host "      n8n-workflows/ ($((Get-ChildItem $wfDir -File).Count) files)" -ForegroundColor Green
  }
} else {
  Write-Host "[3/3] Skipping workflow export (-SkipWorkflows)" -ForegroundColor Yellow
}

# Manifest -------------------------------------------------------------------
$gitHead = "unknown"
try { $gitHead = (git rev-parse --short HEAD 2>$null | Out-String).Trim() } catch { }

$manifest = @(
  "created_utc=$((Get-Date).ToUniversalTime().ToString('o'))",
  "host=$([Environment]::MachineName)",
  "project=$project",
  "git_head=$gitHead",
  "postgres_user=$dbUser",
  "postgres_db=$dbName",
  "powershell=$($PSVersionTable.PSVersion)",
  ""
)
foreach ($note in $notes) { $manifest += "note=$note" }
if ($notes.Count -gt 0) { $manifest += "" }
$manifest += "files:"
foreach ($file in Get-ChildItem -Path $dest -Recurse -File | Sort-Object FullName) {
  $rel = $file.FullName.Substring($destAbs.Length).TrimStart('\', '/')
  $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
  $manifest += ("{0}  {1}  {2}" -f $hash, $file.Length, $rel)
}
$utf8 = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllLines((Join-Path $dest "manifest.txt"), $manifest, $utf8)

# Retention ------------------------------------------------------------------
$all = @(Get-ChildItem -Path $OutRoot -Directory |
  Where-Object { $_.Name -match '^\d{8}-\d{6}$' } |
  Sort-Object Name -Descending)
$stale = @($all | Select-Object -Skip $Keep)
foreach ($old in $stale) {
  Remove-Item -LiteralPath $old.FullName -Recurse -Force
  Write-Host "Pruned $($old.Name)" -ForegroundColor Yellow
}

$totalMb = [Math]::Round(((Get-ChildItem -Path $dest -Recurse -File | Measure-Object Length -Sum).Sum) / 1MB, 1)
Write-Host "`nBackup complete: $destAbs ($totalMb MB)" -ForegroundColor Green
Write-Host "Copy this folder off the machine. An untested backup is a rumor.`n" -ForegroundColor Cyan

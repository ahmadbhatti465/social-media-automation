$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-RepoRoot
Set-Location $root

if (-not (Test-Path ".env")) {
  throw ".env is missing. Run ./scripts/bootstrap.ps1 (or ./scripts/setup.ps1) first."
}

Sync-StudioEnv -Root $root | Out-Null
docker compose up -d postgres redis
if ($LASTEXITCODE -ne 0) { throw "could not start postgres/redis" }
if (-not (Wait-Postgres -TimeoutSeconds 60)) { throw "postgres did not become ready" }
Write-Host "db ready" -ForegroundColor Green

Push-Location (Join-Path $root "studio")
try {
  npm run dev
} finally {
  Pop-Location
}

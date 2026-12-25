param(
  [switch]$SkipInstall,
  [switch]$SkipSeed
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-RepoRoot
Set-Location $root

Write-Host "`n=== Real Estate Automation - setup ===`n" -ForegroundColor Cyan

# 1. env
if (Initialize-DotEnv -Root $root) {
  Write-Host "[1/5] Created .env from .env.example with generated secrets" -ForegroundColor Green
} else {
  Write-Host "[1/5] .env already exists" -ForegroundColor Yellow
}

# Next.js only reads env files inside studio/, so mirror the shared values.
$studioEnv = Sync-StudioEnv -Root $root
Write-Host "[1/5] Wrote studio/.env.local" -ForegroundColor Green

# 2. core services
Write-Host "[2/5] Starting postgres and redis..." -ForegroundColor Cyan
docker compose up -d postgres redis
if ($LASTEXITCODE -ne 0) { throw "docker compose up failed" }

Write-Host "      waiting for postgres..."
if (-not (Wait-Postgres -TimeoutSeconds 90)) { throw "postgres did not become ready" }

Write-Host "[2/5] Core services healthy" -ForegroundColor Green

# 3. deps
if (-not $SkipInstall) {
  Write-Host "[3/5] Installing studio dependencies..." -ForegroundColor Cyan
  Push-Location studio
  npm install
  if ($LASTEXITCODE -ne 0) { Pop-Location; throw "npm install failed" }
  Pop-Location
  Write-Host "[3/5] Dependencies installed" -ForegroundColor Green
} else {
  Write-Host "[3/5] Skipping npm install" -ForegroundColor Yellow
}

# 4. schema + seed
if (-not $SkipSeed) {
  Write-Host "[4/5] Applying schema and seeding demo data..." -ForegroundColor Cyan
  Push-Location studio
  npm run db:reset
  if ($LASTEXITCODE -ne 0) { Pop-Location; throw "db:reset failed" }
  # db:reset only loads the baseline schema; billing, RLS etc. live in db/migrations.
  npm run db:migrate
  if ($LASTEXITCODE -ne 0) { Pop-Location; throw "db:migrate failed" }
  Pop-Location
  Write-Host "[4/5] Database ready" -ForegroundColor Green
} else {
  Write-Host "[4/5] Skipping database reset" -ForegroundColor Yellow
}

# 5. done
Write-Host "[5/5] Done" -ForegroundColor Green
Write-Host @"

  Studio   http://localhost:3000
  n8n      http://localhost:5678   (docker compose up -d n8n n8n-worker n8n-task-runner)

  Start the app:  cd studio; npm run dev
"@ -ForegroundColor Cyan

param(
  [switch]$Reset,
  [switch]$Start,
  [switch]$Open
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-RepoRoot
Set-Location $root

Write-Host "`n=== Demo data ===" -ForegroundColor Cyan

if (-not (Test-Path -LiteralPath (Join-Path $root ".env"))) {
  throw ".env is missing. Run ./scripts/bootstrap.ps1 first."
}
$values = Read-DotEnv
$dbUser = Get-ComposeValue -Values $values -Key "POSTGRES_USER" -Default "n8n"
$dbName = Get-ComposeValue -Values $values -Key "POSTGRES_DB" -Default "n8n"
$appUrl = (Get-ComposeValue -Values $values -Key "APP_URL" -Default "http://localhost:3000").TrimEnd("/")
$mode = Get-ComposeValue -Values $values -Key "MOCK_MODE" -Default "true"
$devEmail = Get-ComposeValue -Values $values -Key "DEV_LOGIN_EMAIL" -Default "owner@example.com"

Sync-StudioEnv -Root $root | Out-Null

docker compose up -d postgres redis
if ($LASTEXITCODE -ne 0) { throw "could not start postgres/redis" }
if (-not (Wait-Postgres -TimeoutSeconds 60)) { throw "postgres did not become ready" }

function PsqlScalar {
  param([string]$Query)
  $out = docker compose exec -T postgres psql -U $dbUser -d $dbName -t -A -c $Query
  if ($LASTEXITCODE -ne 0) { throw "psql failed: $Query" }
  return ($out | Out-String).Trim()
}

$schema = PsqlScalar "SELECT to_regclass('app.clients') IS NOT NULL"
if ($Reset -or $schema -eq "f") {
  if ($Reset) {
    Write-Host "Rebuilding schema and loading demo data (-Reset)..." -ForegroundColor Yellow
  } else {
    Write-Host "Schema not found - creating it and loading demo data..." -ForegroundColor Cyan
  }
  Push-Location (Join-Path $root "studio")
  try {
    npm run db:reset
    if ($LASTEXITCODE -ne 0) { throw "db:reset failed" }
  } finally {
    Pop-Location
  }
} else {
  $contentCount = [int](PsqlScalar "SELECT count(*) FROM app.content_items")
  $leadCount = [int](PsqlScalar "SELECT count(*) FROM app.leads")

  if ($contentCount -eq 0 -and $leadCount -eq 0) {
    Write-Host "Database is empty - applying base seed + demo rows..." -ForegroundColor Cyan
    Get-Content -LiteralPath (Join-Path $root "studio/db/seed.sql") -Raw -Encoding UTF8 |
      docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U $dbUser -d $dbName
    if ($LASTEXITCODE -ne 0) { throw "seed.sql failed" }
    Get-Content -LiteralPath (Join-Path $root "studio/db/demo.sql") -Raw -Encoding UTF8 |
      docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U $dbUser -d $dbName
    if ($LASTEXITCODE -ne 0) { throw "demo.sql failed" }
  } else {
    Write-Host "Existing data found - leaving it alone." -ForegroundColor Yellow
    Write-Host "Use ./scripts/demo.ps1 -Reset to rebuild the demo database." -ForegroundColor Yellow
  }
}

# db:reset only loads the baseline schema; billing, RLS etc. live in db/migrations.
Push-Location (Join-Path $root "studio")
try {
  npm run db:migrate
  if ($LASTEXITCODE -ne 0) { throw "db:migrate failed" }
} finally {
  Pop-Location
}

$counts = PsqlScalar @"
SELECT
  (SELECT count(*) FROM app.clients) || ' clients, ' ||
  (SELECT count(*) FROM app.users) || ' users, ' ||
  (SELECT count(*) FROM app.content_items) || ' content items, ' ||
  (SELECT count(*) FROM app.leads) || ' leads, ' ||
  (SELECT count(*) FROM app.appointments) || ' appointments'
"@
Write-Host "Data: $counts" -ForegroundColor Green

if ($Start) {
  Write-Host "Starting Studio in Docker..." -ForegroundColor Cyan
  docker compose up -d --build studio
  if ($LASTEXITCODE -ne 0) { throw "docker compose up studio failed" }
  if (-not (Wait-Http -Url "$appUrl/api/v1/health" -TimeoutSeconds 300)) {
    docker compose logs --tail=80 studio | Out-Host
    throw "Studio did not become healthy at $appUrl"
  }
  Write-Host "Studio healthy at $appUrl" -ForegroundColor Green
}

if ($Open) {
  try {
    if ($PSVersionTable.PSEdition -eq "Desktop" -or $env:OS -eq "Windows_NT") {
      Start-Process $appUrl | Out-Null
    } else {
      Start-Process "xdg-open" -ArgumentList $appUrl | Out-Null
    }
  } catch {
    Write-Host "Open $appUrl in your browser." -ForegroundColor Yellow
  }
}

Write-Host @"

Demo accounts (passwordless):
  $devEmail       owner - sees every client
  agent@example.com   client user - scoped to demo-agent

Mock mode: $mode
  If mock mode is on (or ALLOW_DEV_LOGIN=true), entering an email signs you in
  immediately and no message is sent.

  Studio: $appUrl
  Login:  $appUrl/login

"@ -ForegroundColor Cyan

if (-not $Start) {
  Write-Host "Start it with:  docker compose up -d studio" -ForegroundColor Cyan
  Write-Host "or for local dev: cd studio; npm run dev`n" -ForegroundColor Cyan
}

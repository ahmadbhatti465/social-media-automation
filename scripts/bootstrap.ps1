param(
  [switch]$SkipInstall,
  [switch]$SkipSeed,
  [switch]$SkipStart,
  [switch]$SkipWorkflows,
  [switch]$ForceWorkflows,
  [switch]$Reset
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$root = Get-RepoRoot
Set-Location $root

Write-Host "`n=== Real Estate Automation - bootstrap ===`n" -ForegroundColor Cyan

# 1. Environment -------------------------------------------------------------
$envPath = Join-Path $root ".env"
$createdEnv = $false
if (-not (Test-Path -LiteralPath $envPath)) {
  Copy-Item -LiteralPath (Join-Path $root ".env.example") -Destination $envPath
  $createdEnv = $true
  Write-Host "[1/6] Created .env from .env.example" -ForegroundColor Green
} else {
  Write-Host "[1/6] Using existing .env" -ForegroundColor Yellow
}

if ($createdEnv) {
  # Only generate on a brand-new env file. Existing databases keep their
  # passwords, so rotating values here would break the running stack.
  $dbPassword = New-HexSecret 24
  $appPassword = New-HexSecret 24
  $dbUser = "n8n"
  $dbName = "n8n"

  Set-DotEnvValue -Path $envPath -Key "POSTGRES_PASSWORD" -Value $dbPassword
  Set-DotEnvValue -Path $envPath -Key "APP_DB_PASSWORD" -Value $appPassword
  Set-DotEnvValue -Path $envPath -Key "DATABASE_URL" -Value "postgres://app:$appPassword@localhost:5432/$dbName?schema=app"
  Set-DotEnvValue -Path $envPath -Key "MIGRATION_DATABASE_URL" -Value "postgres://$dbUser`:$dbPassword@localhost:5432/$dbName"
  Set-DotEnvValue -Path $envPath -Key "AUTH_SECRET" -Value (New-HexSecret 32)
  Set-DotEnvValue -Path $envPath -Key "N8N_ENCRYPTION_KEY" -Value (New-HexSecret 32)
  Set-DotEnvValue -Path $envPath -Key "STUDIO_API_KEY" -Value (New-HexSecret 32)
  Set-DotEnvValue -Path $envPath -Key "N8N_RUNNERS_AUTH_TOKEN" -Value (New-HexSecret 32)
  Write-Host "      Generated database and application secrets" -ForegroundColor Green
}

# docker compose refuses to start without it.
if (-not (Read-DotEnv -Path $envPath)["TOKEN_ENC_KEY"]) {
  Set-DotEnvValue -Path $envPath -Key "TOKEN_ENC_KEY" -Value (New-HexSecret 32)
  Write-Host "      Generated TOKEN_ENC_KEY" -ForegroundColor Green
}

$values = Read-DotEnv -Path $envPath
$dbUser = Get-ComposeValue -Values $values -Key "POSTGRES_USER" -Default "n8n"
$dbName = Get-ComposeValue -Values $values -Key "POSTGRES_DB" -Default "n8n"
$appUrl = (Get-ComposeValue -Values $values -Key "APP_URL" -Default "http://localhost:3000").TrimEnd("/")

$studioEnv = Sync-StudioEnv -Root $root
Write-Host "[1/6] Wrote studio/.env.local" -ForegroundColor Green

if ($values["AUTH_SECRET"] -eq "change_me_to_a_long_random_string" -or
    $values["STUDIO_API_KEY"] -eq "change_me_studio_api_key") {
  Write-Host "      NOTE: .env still contains example secrets. Fine for local mock mode;" -ForegroundColor Yellow
  Write-Host "            replace them before exposing this stack to the internet." -ForegroundColor Yellow
}

# 2. Core services -----------------------------------------------------------
Write-Host "[2/6] Starting postgres and redis..." -ForegroundColor Cyan
docker compose up -d postgres redis
if ($LASTEXITCODE -ne 0) { throw "docker compose up failed" }

if (-not (Wait-Postgres -TimeoutSeconds 90)) {
  throw "postgres did not become ready - run: docker compose logs postgres"
}
Write-Host "[2/6] Core services healthy" -ForegroundColor Green

# 3. Dependencies ------------------------------------------------------------
if (-not $SkipInstall) {
  Write-Host "[3/6] Installing Studio dependencies (npm ci)..." -ForegroundColor Cyan
  Push-Location (Join-Path $root "studio")
  try {
    npm ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
  } finally {
    Pop-Location
  }
  Write-Host "[3/6] Dependencies installed" -ForegroundColor Green
} else {
  Write-Host "[3/6] Skipping npm ci" -ForegroundColor Yellow
}

# 4. Schema + demo data ------------------------------------------------------
if (-not $SkipSeed) {
  $out = docker compose exec -T postgres psql -U $dbUser -d $dbName -t -A `
    -c "SELECT to_regclass('app.clients') IS NOT NULL" 2>$null
  # db:reset drops the schema, so never guess when the check itself failed.
  if ($LASTEXITCODE -ne 0) { throw "could not check the database schema - run: docker compose logs postgres" }
  $schemaReady = ($out | Out-String).Trim()

  if ($Reset -or $schemaReady -eq "f") {
    Write-Host "[4/6] Applying schema and seed data..." -ForegroundColor Cyan
    Push-Location (Join-Path $root "studio")
    try {
      $resetTask = if ($values["SEED_DEMO"] -eq "false") { "db:reset:clean" } else { "db:reset" }
      npm run $resetTask
      if ($LASTEXITCODE -ne 0) { throw "npm run $resetTask failed" }
    } finally {
      Pop-Location
    }
  } else {
    Write-Host "[4/6] Database already initialized - keeping data (use -Reset to rebuild)" -ForegroundColor Yellow
  }

  # db:reset only loads the baseline schema; billing, RLS etc. live in db/migrations.
  Write-Host "[4/6] Applying migrations..." -ForegroundColor Cyan
  Push-Location (Join-Path $root "studio")
  try {
    npm run db:migrate
    if ($LASTEXITCODE -ne 0) { throw "npm run db:migrate failed" }
  } finally {
    Pop-Location
  }
  Write-Host "[4/6] Database ready" -ForegroundColor Green
} else {
  Write-Host "[4/6] Skipping database reset" -ForegroundColor Yellow
}

# 5. Application containers --------------------------------------------------
$studioHealthy = $false
if (-not $SkipStart) {
  Write-Host "[5/6] Building and starting Studio + n8n..." -ForegroundColor Cyan
  docker compose up -d --build studio worker n8n n8n-worker n8n-task-runner
  if ($LASTEXITCODE -ne 0) { throw "docker compose up failed" }

  $studioHealthy = Wait-Http -Url "$appUrl/api/v1/health" -TimeoutSeconds 300
  if (-not $studioHealthy) {
    docker compose logs --tail=80 studio | Out-Host
    throw "Studio did not become healthy at $appUrl - see logs above"
  }
  Write-Host "[5/6] Studio healthy at $appUrl" -ForegroundColor Green

  if (-not (Wait-ContainerHealthy -Service "n8n" -TimeoutSeconds 240)) {
    Write-Host "      n8n is not healthy yet; workflow import may fail." -ForegroundColor Yellow
  }
} else {
  Write-Host "[5/6] Skipping application containers" -ForegroundColor Yellow
}

# 6. Workflow import ---------------------------------------------------------
if (-not $SkipWorkflows) {
  if ($SkipStart) {
    Write-Host "[6/6] Skipping workflow import because -SkipStart was used" -ForegroundColor Yellow
  } else {
    $n8nId = (docker compose ps -q n8n 2>$null | Out-String).Trim()
    if (-not $n8nId) {
      Write-Host "[6/6] n8n container not running - workflows not imported" -ForegroundColor Yellow
    } else {
      # `n8n list:workflow` is unreliable in 2.x (it can print only warnings).
      # Query the workflow table directly so we never duplicate 14 workflows on
      # a second bootstrap run.
      $workflowCount = "0"
      $out = docker compose exec -T postgres psql -U $dbUser -d $dbName -t -A `
        -c "SELECT CASE WHEN to_regclass('public.workflow_entity') IS NULL THEN 0 ELSE (SELECT count(*) FROM public.workflow_entity) END" 2>$null
      if ($LASTEXITCODE -eq 0) { $workflowCount = ($out | Out-String).Trim() }

      if ($ForceWorkflows -or $workflowCount -eq "0") {
        Write-Host "[6/6] Importing workflows from n8n/workflows..." -ForegroundColor Cyan
        docker compose exec -T n8n n8n import:workflow --separate --input=/workflows
        if ($LASTEXITCODE -ne 0) {
          Write-Host "      Import failed. Open n8n and import n8n/workflows manually." -ForegroundColor Yellow
        } else {
          Write-Host "[6/6] Workflows imported (inactive until you activate them)" -ForegroundColor Green
        }
      } else {
        Write-Host "[6/6] $workflowCount workflow(s) already present - skipped (use -ForceWorkflows to re-import)" -ForegroundColor Yellow
      }
    }
  }
} else {
  Write-Host "[6/6] Skipping workflow import" -ForegroundColor Yellow
}

# Done -----------------------------------------------------------------------
$n8nUrl = Get-ComposeValue -Values $values -Key "WEBHOOK_URL" -Default "http://localhost:5678/"
$devEmail = Get-ComposeValue -Values $values -Key "DEV_LOGIN_EMAIL" -Default "owner@example.com"
$mode = Get-ComposeValue -Values $values -Key "MOCK_MODE" -Default "true"

Write-Host @"

Bootstrap complete.

  Studio      $appUrl
  n8n         $n8nUrl
  Health      $appUrl/api/v1/health
  Dev login   $devEmail (mock mode: $mode)
  Studio env  $studioEnv

Next:
  1. Open n8n, create the owner account, and activate workflows 01, 02, 04,
     08, 10, 14, 20, 23, and 28.
  2. Run ./scripts/smoke.ps1 for API checks.
  3. Run ./scripts/ui-smoke.ps1 for authenticated page checks.
  4. Keep MOCK_MODE=true until every provider key is configured.
"@ -ForegroundColor Cyan

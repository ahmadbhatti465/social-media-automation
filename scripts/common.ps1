# Shared helpers for the PowerShell scripts in this folder.
# Dot-source this file; it does not change the working directory or start anything.

$script:RepoRoot = Split-Path $PSScriptRoot -Parent

# Windows PowerShell 5.1 turns native stderr into a terminating error when
# $ErrorActionPreference = "Stop". Docker Compose writes normal progress
# ("Container ... Running") to stderr, so route every docker call through this
# small wrapper and keep the real exit code available in $LASTEXITCODE.
$script:DockerExe = $null
$dockerCommand = Get-Command docker -CommandType Application -ErrorAction SilentlyContinue |
  Select-Object -First 1
if ($dockerCommand) { $script:DockerExe = $dockerCommand.Source }

function docker {
  if (-not $script:DockerExe) {
    throw "docker was not found on PATH."
  }

  $previous = $ErrorActionPreference
  # SilentlyContinue keeps native stderr out of PowerShell's error stream (and
  # avoids NativeCommandError noise) while still passing the text through.
  # Callers must check $LASTEXITCODE.
  $ErrorActionPreference = "SilentlyContinue"
  try {
    if ($MyInvocation.ExpectingInput) {
      # Forward piped input (e.g. a .sql file). PowerShell 5.1 sends it as ASCII
      # unless the global encoding says otherwise.
      $previousEncoding = $global:OutputEncoding
      $global:OutputEncoding = New-Object System.Text.UTF8Encoding($false)
      try {
        $input | & $script:DockerExe @args
      } finally {
        $global:OutputEncoding = $previousEncoding
      }
    } else {
      & $script:DockerExe @args
    }
  } finally {
    $ErrorActionPreference = $previous
  }
}


function Get-RepoRoot {
  return $script:RepoRoot
}

function Read-DotEnv {
  param(
    [string]$Path = (Join-Path $script:RepoRoot ".env")
  )

  $values = @{}
  if (-not (Test-Path -LiteralPath $Path)) { return $values }

  foreach ($line in Get-Content -LiteralPath $Path) {
    $trimmed = $line.Trim()
    if (-not $trimmed -or $trimmed.StartsWith("#")) { continue }
    $idx = $trimmed.IndexOf("=")
    if ($idx -lt 1) { continue }

    $key = $trimmed.Substring(0, $idx).Trim()
    $value = $trimmed.Substring($idx + 1).Trim()
    if ($value -match '^"(.*)"$') { $value = $Matches[1] }
    elseif ($value -match "^'(.*)'$") { $value = $Matches[1] }
    $values[$key] = $value
  }

  return $values
}

function Set-DotEnvValue {
  param(
    [Parameter(Mandatory = $true)][string]$Path,
    [Parameter(Mandatory = $true)][string]$Key,
    [Parameter(Mandatory = $true)][string]$Value
  )

  $lines = @()
  if (Test-Path -LiteralPath $Path) {
    $lines = @(Get-Content -LiteralPath $Path)
  }

  $found = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match ("^" + [Regex]::Escape($Key) + "=")) {
      $lines[$i] = "$Key=$Value"
      $found = $true
      break
    }
  }
  if (-not $found) { $lines += "$Key=$Value" }

  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllLines($Path, $lines, $utf8)
}

function New-HexSecret {
  param([int]$Bytes = 32)

  $buffer = New-Object byte[] $Bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $rng.GetBytes($buffer)
  } finally {
    $rng.Dispose()
  }
  return (($buffer | ForEach-Object { $_.ToString("x2") }) -join "")
}

# Creates .env with generated secrets if it is missing. Returns $true when created.
function Initialize-DotEnv {
  param(
    [string]$Root = $script:RepoRoot
  )

  $path = Join-Path $Root ".env"
  $created = $false
  if (-not (Test-Path -LiteralPath $path)) {
    Copy-Item -LiteralPath (Join-Path $Root ".env.example") -Destination $path
    $created = $true

    # Only generate on a brand-new env file. Existing databases keep their
    # passwords, so rotating values here would break the running stack.
    $dbPassword = New-HexSecret 24
    $appPassword = New-HexSecret 24
    Set-DotEnvValue -Path $path -Key "POSTGRES_PASSWORD" -Value $dbPassword
    Set-DotEnvValue -Path $path -Key "APP_DB_PASSWORD" -Value $appPassword
    Set-DotEnvValue -Path $path -Key "DATABASE_URL" -Value "postgres://app:$appPassword@localhost:5432/n8n?schema=app"
    Set-DotEnvValue -Path $path -Key "MIGRATION_DATABASE_URL" -Value "postgres://n8n:$dbPassword@localhost:5432/n8n"
    foreach ($key in "AUTH_SECRET", "N8N_ENCRYPTION_KEY", "STUDIO_API_KEY", "N8N_RUNNERS_AUTH_TOKEN") {
      Set-DotEnvValue -Path $path -Key $key -Value (New-HexSecret 32)
    }
  }

  # docker compose refuses to start without it.
  if (-not (Read-DotEnv -Path $path)["TOKEN_ENC_KEY"]) {
    Set-DotEnvValue -Path $path -Key "TOKEN_ENC_KEY" -Value (New-HexSecret 32)
  }

  return $created
}

function Sync-StudioEnv {
  param(
    [string]$Root = $script:RepoRoot
  )

  $envPath = Join-Path $Root ".env"
  $studioDir = Join-Path $Root "studio"
  if (-not (Test-Path -LiteralPath $envPath)) {
    throw ".env is missing - copy .env.example to .env first."
  }
  if (-not (Test-Path -LiteralPath $studioDir)) {
    throw "studio/ is missing."
  }

  $values = Read-DotEnv -Path $envPath
  $keys = @(
    "DATABASE_URL",
    "MIGRATION_DATABASE_URL",
    "APP_URL",
    "AUTH_SECRET",
    "DEV_LOGIN_EMAIL",
    "ALLOW_DEV_LOGIN",
    "STUDIO_API_KEY",
    "MOCK_MODE",
    "STORAGE_DRIVER",
    "S3_ENDPOINT",
    "S3_BUCKET",
    "S3_REGION",
    "S3_ACCESS_KEY",
    "S3_SECRET_KEY",
    "S3_PUBLIC_URL",
    "DEFAULT_CLIENT_SLUG",
    "SEED_DEMO",
    "REPORT_TO",
    "MONTHLY_COST_CAP_USD",
    "OPS_ALERT_WEBHOOK",
    "OPENAI_API_KEY",
    "OPENAI_TEXT_MODEL",
    "OPENAI_IMAGE_MODEL",
    "VAPI_API_KEY",
    "VAPI_ASSISTANT_ID",
    "VAPI_PHONE_NUMBER_ID",
    "VAPI_WEBHOOK_SECRET",
    "TWILIO_ACCOUNT_SID",
    "TWILIO_AUTH_TOKEN",
    "TWILIO_PHONE_NUMBER",
    "POSTIZ_API_URL",
    "POSTIZ_API_KEY",
    "POSTIZ_WEBHOOK_SECRET",
    "RESEND_API_KEY",
    "RESEND_FROM",
    "CALCOM_API_KEY",
    "CALCOM_EVENT_TYPE_ID",
    "CALCOM_BOOKING_URL"
  )

  $lines = @(
    "# Local development env for `next dev` / `next start` (gitignored).",
    "# Generated by scripts/common.ps1. Docker injects the same values directly.",
    ""
  )
  foreach ($key in $keys) {
    if ($values.ContainsKey($key)) {
      $lines += "$key=$($values[$key])"
    }
  }
  # Host-side Studio uses a local folder; the Docker image uses /app/media.
  $lines += "MEDIA_DIR=./.data/media"

  $target = Join-Path $studioDir ".env.local"
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllLines($target, $lines, $utf8)
  return $target
}

function Wait-Postgres {
  param(
    [int]$TimeoutSeconds = 60
  )

  $values = Read-DotEnv
  $user = if ($values.ContainsKey("POSTGRES_USER") -and $values["POSTGRES_USER"]) { $values["POSTGRES_USER"] } else { "n8n" }
  $db = if ($values.ContainsKey("POSTGRES_DB") -and $values["POSTGRES_DB"]) { $values["POSTGRES_DB"] } else { "n8n" }

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    docker compose exec -T postgres pg_isready -h 127.0.0.1 -U $user -d $db 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { return $true }
    Start-Sleep -Seconds 1
  }
  return $false
}

function Wait-Http {
  param(
    [Parameter(Mandatory = $true)][string]$Url,
    [int]$TimeoutSeconds = 180
  )

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 5
      if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 300) { return $true }
    } catch {
      # Not up yet.
    }
    Start-Sleep -Seconds 2
  }
  return $false
}

function Wait-ContainerHealthy {
  param(
    [Parameter(Mandatory = $true)][string]$Service,
    [int]$TimeoutSeconds = 180
  )

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $id = (docker compose ps -q $Service 2>$null | Out-String).Trim()
    if ($id) {
      $status = (docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' $id 2>$null | Out-String).Trim()
      if ($status -eq "healthy" -or $status -eq "running") { return $true }
      if ($status -eq "unhealthy" -or $status -eq "exited" -or $status -eq "dead") { return $false }
    }
    Start-Sleep -Seconds 2
  }
  return $false
}

function Get-ComposeValue {
  param(
    [Parameter(Mandatory = $true)][hashtable]$Values,
    [Parameter(Mandatory = $true)][string]$Key,
    [string]$Default = ""
  )

  if ($Values.ContainsKey($Key) -and $Values[$Key]) { return $Values[$Key] }
  return $Default
}

param(
  [string]$Base = "http://localhost:3000"
)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

# Read the dev secret the same way Next does.
$secretLine = Get-Content "studio/.env.local" | Where-Object { $_ -match '^AUTH_SECRET=' } | Select-Object -First 1
$secret = if ($secretLine) { ($secretLine -split '=', 2)[1].Trim() } else { "dev-only-secret-change-me" }

function Sql($query) {
  $out = docker compose exec -T postgres psql -U n8n -d n8n -t -A -c $query
  if ($LASTEXITCODE -ne 0) { throw "psql failed: $query" }
  return ($out | Out-String).Trim()
}

$userId = Sql "SELECT id FROM app.users WHERE role = 'owner' LIMIT 1"
$contentId = Sql "SELECT id FROM app.content_items ORDER BY created_at DESC LIMIT 1"
$leadId = Sql "SELECT id FROM app.leads ORDER BY created_at DESC LIMIT 1"
$listingId = Sql "SELECT id FROM app.listings ORDER BY created_at DESC LIMIT 1"
if (-not $userId) { throw "no owner user - run npm run db:reset" }

# HMAC session token, identical to lib/auth.ts
$exp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + 7 * 24 * 60 * 60 * 1000
$payload = "$userId.$exp"
$hmac = [System.Security.Cryptography.HMACSHA256]::new([Text.Encoding]::UTF8.GetBytes($secret))
$sig = [Convert]::ToBase64String($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes($payload)))
$sig = $sig.TrimEnd('=').Replace('+', '-').Replace('/', '_')
$token = "$payload.$sig"

$routes = @(
  "/",
  "/approvals",
  "/approvals/$contentId",
  "/listings",
  "/listings/new",
  "/listings/$listingId",
  "/leads",
  "/leads/$leadId",
  "/calls",
  "/calendar",
  "/analytics",
  "/settings"
)

$failed = 0
foreach ($route in $routes) {
  $tmp = New-TemporaryFile
  try {
    $code = curl.exe -s -o $tmp -w "%{http_code}" -H "Cookie: rea_session=$token" "$Base$route"
    $html = Get-Content $tmp -Raw
    $bad = $html -match "Unhandled Runtime Error|Application error: a server-side exception"
    if ($code -ne "200" -or $bad) {
      $note = if ($bad) { " (error page)" } else { "" }
      Write-Host ("FAIL {0} -> {1}{2}" -f $route, $code, $note) -ForegroundColor Red
      $failed++
    } else {
      Write-Host ("ok   {0} ({1:N0} bytes)" -f $route, $html.Length) -ForegroundColor Green
    }
  } catch {
    Write-Host ("FAIL {0} -> {1}" -f $route, $_.Exception.Message) -ForegroundColor Red
    $failed++
  } finally {
    Remove-Item $tmp -Force -ErrorAction SilentlyContinue
  }
}

# Login page must render without a cookie.
try {
  $tmp = New-TemporaryFile
  $code = curl.exe -s -o $tmp -w "%{http_code}" "$Base/login"
  $login = Get-Content $tmp -Raw
  Remove-Item $tmp -Force -ErrorAction SilentlyContinue
  if ($code -ne "200") { throw "status $code" }
  Write-Host ("ok   /login ({0:N0} bytes)" -f $login.Length) -ForegroundColor Green
} catch {
  Write-Host "FAIL /login -> $($_.Exception.Message)" -ForegroundColor Red
  $failed++
}

if ($failed) { throw "$failed page(s) failed" }
Write-Host "`nAll UI routes render." -ForegroundColor Green

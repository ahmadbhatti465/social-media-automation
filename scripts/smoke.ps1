param(
  [string]$Base = "http://localhost:3000",
  [string]$ApiKey = "",
  [string]$Client = "demo-agent"
)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

if (-not $ApiKey) {
  if (Test-Path ".env") {
    $line = Get-Content ".env" | Where-Object { $_ -match '^STUDIO_API_KEY=' } | Select-Object -First 1
    if ($line) { $ApiKey = ($line -split '=', 2)[1].Trim() }
  }
}
if (-not $ApiKey) { $ApiKey = "change_me_studio_api_key" }

$Headers = @{ "x-api-key" = $ApiKey }
$script:Step = 0

function Step($name) {
  $script:Step++
  Write-Host ("[{0}] {1}" -f $script:Step, $name) -ForegroundColor Cyan
}

function Api($method, $path, $body) {
  # The shared key belongs to no workspace, so every call names one.
  $sep = if ($path.Contains("?")) { "&" } else { "?" }
  $uri = "$Base$path${sep}client=$Client"
  try {
    if ($null -ne $body) {
      return Invoke-RestMethod -Method $method -Uri $uri -Headers $Headers `
        -ContentType "application/json" -Body ($body | ConvertTo-Json -Depth 12) -TimeoutSec 300
    }
    return Invoke-RestMethod -Method $method -Uri $uri -Headers $Headers -TimeoutSec 300
  } catch {
    $resp = $_.Exception.Response
    $text = if ($resp) {
      (New-Object System.IO.StreamReader($resp.GetResponseStream())).ReadToEnd()
    } else { $_.Exception.Message }
    throw "API $method $path failed -> $text"
  }
}

function Assert-True($condition, $message) {
  if (-not $condition) { throw "Assertion failed: $message" }
  Write-Host "     ok  $message" -ForegroundColor Green
}

# ── health ───────────────────────────────────────────────────────────────────
Step "health"
$h = Api GET "/api/v1/health"
Assert-True $h.ok "service healthy (db=$($h.db), mode=$($h.mode), storage=$($h.storage))"

# ── leads: list, ingest, score ───────────────────────────────────────────────
Step "leads list"
$list = Api GET "/api/v1/leads?limit=5"
Assert-True ($list.count -ge 1) "seed leads visible ($($list.count))"

Step "lead ingest + scoring"
$stamp = Get-Date -Format "HHmmss"
$lead = Api POST "/api/v1/leads" @{
  contact_name = "Smoke Test $stamp"
  email        = "smoke.$stamp@example.com"
  phone        = "+1512555$('{0:D4}' -f (Get-Random -Minimum 0 -Maximum 9999))"
  source       = "website"
  city         = "Austin"
  notes        = "Pre-approved, timeline 45 days, wants a showing this weekend."
  consent      = @{ channels = @("call", "sms"); ai_calls = $true; wording = "I agree to automated calls and texts about my enquiry."; source = "smoke test" }
}
Assert-True $lead.created "lead created"
Assert-True ($lead.lead.score -ge 50) "lead scored ($($lead.lead.score)) with reasons"
$leadId = $lead.lead.id
$clientId = $lead.lead.client_id

Step "lead rescore"
$rescore = Api POST "/api/v1/leads/$leadId/score" @{}
Assert-True ($rescore.lead.score -ge 0) "rescore returned $($rescore.lead.score)"

# ── content: ideate → produce → approve ──────────────────────────────────────
Step "content ideate"
$ideas = Api POST "/api/v1/content" @{ count = 2 }
Assert-True ($ideas.count -eq 2) "2 ideas drafted"
$ideaId = $ideas.items[0].id

Step "content produce (copy + compliance + media)"
$produced = Api POST "/api/v1/content/$ideaId/produce" @{}
$item = $produced.item
Assert-True ($item.caption.Length -gt 40) "caption generated ($($item.caption.Length) chars)"
Assert-True ($item.compliance_jsonb.passed -eq $true) "compliance passed ($($item.compliance_jsonb.source))"
Assert-True ([bool]$item.media_key) "media rendered ($($item.media_kind))"

Step "content approve (publishes through Postiz mock)"
$approved = Api POST "/api/v1/content/$ideaId/approve" @{}
Assert-True ([bool]$approved.postizId) "post created ($($approved.mode), $($approved.targets) targets)"

Step "publish webhook marks it published"
$null = Api POST "/api/v1/publish/webhook" @{ postId = $approved.postizId; status = "published" }
$after = Api GET "/api/v1/content/$ideaId"
Assert-True ($after.item.status -eq "published") "status is published"

# ── listings: create → kit ──────────────────────────────────────────────────
Step "listing create"
$listing = Api POST "/api/v1/listings" @{
  address = "88 Maple Ridge Dr $stamp"
  city    = "Austin"
  state   = "TX"
  zip     = "78704"
  price   = 629000
  beds    = 4
  baths   = 2.5
  sqft    = 2450
}
Assert-True ([bool]$listing.listing.id) "listing created"

Step "listing kit (ffmpeg render)"
$kit = Api POST "/api/v1/listings/$($listing.listing.id)/kit" @{}
Assert-True ([bool]$kit.videoUrl) "video rendered: $($kit.videoUrl)"

# ── calls: dial → tools → end-of-call report ────────────────────────────────
Step "call queue"
$queue = Api GET "/api/v1/leads/call-queue?limit=5"
Assert-True ($queue.count -ge 0) "queue returned $($queue.count) leads"

Step "start AI call"
$call = Api POST "/api/v1/leads/$leadId/call" @{}
Assert-True ([bool]$call.providerCallId) "call started ($($call.mode))"

Step "Vapi tool call: get_availability"
$tools = Api POST "/api/v1/calls/webhook" @{
  message = @{
    type = "tool-calls"
    call = @{ metadata = @{ lead_id = $leadId; client_id = $clientId } }
    toolCallList = @(
      @{ id = "tc1"; function = @{ name = "get_availability"; arguments = "{}" } }
    )
  }
}
Assert-True ($tools.results.Count -eq 1) "tool result returned"
Assert-True ($tools.results[0].result -match "Available") "availability text: $($tools.results[0].result.Substring(0, [Math]::Min(60, $tools.results[0].result.Length)))"

Step "Vapi tool call: book_slot"
$slot = (Get-Date).AddDays(3).Date.AddHours(14).ToString("yyyy-MM-ddTHH:mm:00")
$booked = Api POST "/api/v1/calls/webhook" @{
  message = @{
    type = "tool-calls"
    call = @{ metadata = @{ lead_id = $leadId; client_id = $clientId } }
    toolCallList = @(
      @{ id = "tc2"; function = @{ name = "book_slot"; arguments = (@{ slot_start = $slot; notes = "smoke test" } | ConvertTo-Json -Compress) } }
    )
  }
}
Assert-True ($booked.results[0].result -match "Booked for") "appointment booked"

Step "Vapi end-of-call report"
$null = Api POST "/api/v1/calls/webhook" @{
  message = @{
    type = "end-of-call-report"
    call = @{ id = $call.providerCallId }
    artifact = @{ transcript = "User: I want a showing Saturday. Assistant: I booked it." }
    analysis = @{ summary = "Booked a Saturday showing."; structuredData = @{ outcome = "booked" } }
  }
}
Write-Host "     ok  call report stored" -ForegroundColor Green

# ── reports ──────────────────────────────────────────────────────────────────
Step "weekly report"
$report = Api GET "/api/v1/reports/weekly"
Assert-True ($report.report.leads_total -ge 1) "report built ($($report.report.leads_total) leads)"
$sent = Api POST "/api/v1/reports/weekly" @{ to = @("owner@example.com") }
Assert-True ($sent.sent_to.Count -eq 1) "report emailed (mock)"

Write-Host "`nAll smoke checks passed." -ForegroundColor Green

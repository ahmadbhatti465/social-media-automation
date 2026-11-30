$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

docker compose up -d postgres redis minio | Out-Null
Write-Host "db ready" -ForegroundColor Green

Push-Location studio
npm run dev
Pop-Location

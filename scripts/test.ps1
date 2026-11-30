$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

Push-Location studio
npm run test
$code = $LASTEXITCODE
Pop-Location
exit $code

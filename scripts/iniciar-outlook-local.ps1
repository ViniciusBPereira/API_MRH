$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
$raiz = Split-Path -Parent $backend
$programas86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
$chrome = @($env:ProgramFiles, $programas86, $env:LOCALAPPDATA) |
    Where-Object { $_ } |
    ForEach-Object {
        Join-Path $_ 'Google\Chrome\Application\chrome.exe'
        Join-Path $_ 'Microsoft\Edge\Application\msedge.exe'
    } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    Select-Object -First 1
if (-not $chrome) { throw 'Instale o Chrome ou o Edge para conectar o Outlook.' }

$conta = (Read-Host 'E-mail corporativo que vai enviar pelo Outlook').Trim()
if ($conta -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$') { throw 'Informe o e-mail completo.' }
$env:NC_OUTLOOK_WEB = 'true'
$env:NC_OUTLOOK_ACCOUNT = $conta
$env:NC_OUTLOOK_PROFILE = Join-Path $backend '.local\outlook-teste'
$env:NC_OUTLOOK_CHROMIUM = $chrome
$env:VITE_API_BASE = '/api'
$env:PUPPETEER_SKIP_DOWNLOAD = 'true'
$porta = if ($env:LOCAL_PORT) { $env:LOCAL_PORT } else { '8080' }
$env:NC_LINK_BASE_URL = "http://127.0.0.1:$porta"

& (Join-Path $raiz 'iniciar-regulatorio-local.ps1')

param([switch]$Microsoft365)

$ErrorActionPreference = 'Stop'
$backend = Split-Path -Parent $PSScriptRoot
$frontend = Join-Path (Split-Path -Parent $backend) 'frontend'

if ($Microsoft365) {
    $env:NC_SMTP_USER = (Read-Host 'Seu e-mail corporativo (remetente e destino do teste)').Trim()
    $env:NC_MS_TENANT = (Read-Host 'Microsoft Entra - Directory (tenant) ID').Trim()
    $env:NC_MS_CLIENT = (Read-Host 'Microsoft Entra - Application (client) ID').Trim()
    & node (Join-Path $PSScriptRoot 'testar-smtp-microsoft.js')
    exit $LASTEXITCODE
}

function Ler-Telefone([string]$Mensagem) {
    $numero = (Read-Host $Mensagem) -replace '\D', ''
    if ($numero -notmatch '^[1-9]\d{9,14}$') { throw 'Informe o telefone completo com DDI e DDD.' }
    return $numero
}

$programas86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
$chrome = @($env:ProgramFiles, $programas86, $env:LOCALAPPDATA) |
    Where-Object { $_ } |
    ForEach-Object {
        Join-Path $_ 'Google\Chrome\Application\chrome.exe'
        Join-Path $_ 'Microsoft\Edge\Application\msedge.exe'
    } |
    Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
    Select-Object -First 1
if (-not $chrome) { throw 'Instale o Chrome ou o Edge para parear o WhatsApp Web.' }

$env:NC_TESTE_EMAIL = (Read-Host 'Seu e-mail para receber o teste').Trim()
$env:NC_TESTE_WHATSAPP = Ler-Telefone 'Seu WhatsApp para receber o teste (com DDI e DDD)'
$env:NC_WHATSAPP_WEB_NUMBER = Ler-Telefone 'Numero da conta que vai ler o QR Code e enviar (com DDI e DDD)'
$env:NC_SMTP_HOST = (Read-Host 'Servidor SMTP autorizado').Trim()
$porta = (Read-Host 'Porta SMTP (Enter para 587)').Trim()
$env:NC_SMTP_PORT = if ($porta) { $porta } else { '587' }
$env:NC_SMTP_FROM = (Read-Host 'E-mail do remetente autorizado no SMTP').Trim()
$env:NC_SMTP_USER = (Read-Host 'Usuario SMTP (Enter para relay sem autenticacao)').Trim()
if (-not $env:NC_SMTP_HOST -or -not $env:NC_SMTP_FROM -or
    $env:NC_TESTE_EMAIL -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$' -or
    $env:NC_SMTP_PORT -notmatch '^\d{1,5}$' -or [int]$env:NC_SMTP_PORT -lt 1 -or [int]$env:NC_SMTP_PORT -gt 65535) {
    throw 'Confira o endereco de teste, a porta, o servidor SMTP e o remetente.'
}
if ($env:NC_SMTP_USER) {
    $senha = Read-Host 'Senha SMTP ou senha de aplicativo' -AsSecureString
    $env:NC_SMTP_PASS = [Net.NetworkCredential]::new('', $senha).Password
} else {
    Remove-Item Env:NC_SMTP_PASS -ErrorAction SilentlyContinue
}

$env:NC_WHATSAPP_WEB = 'true'
$env:NC_WHATSAPP_AUTO = 'false'
$env:NC_WHATSAPP_WEB_CHROMIUM = $chrome
$env:NC_WHATSAPP_WEB_SESSION = Join-Path $backend '.local\whatsapp-teste'
$env:NC_TESTE_ENVIO = 'true'
$env:VITE_API_BASE = '/api'

Push-Location -LiteralPath $frontend
try {
    & npm.cmd run build -- --configLoader runner --no-emptyOutDir
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao compilar o frontend de teste.' }
    Set-Location -LiteralPath $backend
    & node .\scripts\local.js
    if ($LASTEXITCODE -ne 0) { throw 'Falha ao iniciar o backend local.' }
} finally {
    Remove-Item Env:NC_SMTP_PASS -ErrorAction SilentlyContinue
    Pop-Location
}

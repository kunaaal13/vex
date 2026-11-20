[CmdletBinding()]
param(
    [ValidatePattern('^https://[a-zA-Z0-9.-]+(:[0-9]+)?$')]
    [string] $Origin = 'https://app.tryvex.cc',
    [switch] $Browser,
    [switch] $Headless,
    [switch] $Repair,
    [switch] $Help
)

$ErrorActionPreference = 'Stop'

if ($Help) {
    Write-Output 'Usage: install.ps1 [-Origin https://app.tryvex.cc] [-Browser|-Headless] [-Repair]'
    return
}

if ($Browser -and $Headless) { throw 'Choose -Browser or -Headless.' }

if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw 'Use this installer on Windows.'
}

if ($PSVersionTable.PSVersion -lt [version] '5.1') {
    throw 'Use Windows PowerShell 5.1 or later.'
}

$Architecture = $env:PROCESSOR_ARCHITECTURE

if ($env:PROCESSOR_ARCHITEW6432) { $Architecture = $env:PROCESSOR_ARCHITEW6432 }

if ($Architecture -notin @('AMD64', 'ARM64')) {
    throw 'Vex Runner needs an x86-64 or ARM64 processor.'
}

if ([Security.Principal.WindowsIdentity]::GetCurrent().IsSystem -or -not $env:USERPROFILE) {
    throw 'Run this as the user who will run Vex.'
}

$Digest = 'VEX_RUNNER_ARCHIVE_SHA256'

if ($Digest -notmatch '^[0-9a-f]{64}$') {
    throw 'This installer has no pinned checksum. Download it again from Vex.'
}

$ProfileRoot = $env:USERPROFILE
$RunnerHome = Join-Path $ProfileRoot '.vex\runner'
$Release = Join-Path $RunnerHome $Digest
$Main = Join-Path $Release 'main.js'
$env:Path = (Join-Path $ProfileRoot '.bun\bin') + ';' + $env:Path

foreach ($Name in @('bun.exe', 'node.exe', 'git.exe', 'curl.exe', 'tar.exe')) {
    if (-not (Get-Command $Name -CommandType Application -ErrorAction SilentlyContinue)) {
        throw "Install $Name, then run this installer again."
    }
}

$NodeVersion = & node.exe --version

if ($LASTEXITCODE -ne 0 -or $NodeVersion -notmatch '^v([0-9]+)\.') {
    throw 'Could not read the Node.js version.'
}

if ([int] $Matches[1] -lt 22) { throw 'Install Node.js 22 or later.' }

New-Item -ItemType Directory -Path $RunnerHome -Force | Out-Null

# Windows releases the lock when this console exits, including after an interrupted install.
try {
    $Lock = [IO.File]::Open(
        (Join-Path $RunnerHome 'windows-runner.lock'),
        [IO.FileMode]::OpenOrCreate,
        [IO.FileAccess]::ReadWrite,
        [IO.FileShare]::None
    )
} catch {
    throw 'Vex Runner could not lock its folder. Close another Vex Runner console and try again.'
}

$Staging = $null

try {
    if (-not (Test-Path -LiteralPath $Main -PathType Leaf)) {
        $Staging = Join-Path $RunnerHome ('.install.' + [IO.Path]::GetRandomFileName())
        New-Item -ItemType Directory -Path $Staging | Out-Null
        $Archive = Join-Path $Staging 'runner.tar.gz'

        & curl.exe --proto '=https' -fsS --retry 2 -o $Archive "$Origin/runner/vex-runner.tar.gz"

        if ($LASTEXITCODE -ne 0) { throw 'Could not download Vex Runner.' }

        $Actual = (Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash

        if ($Actual -ine $Digest) { throw 'The runner download did not match its checksum.' }

        $Extracted = Join-Path $Staging 'release'
        New-Item -ItemType Directory -Path $Extracted | Out-Null

        & tar.exe -xzf $Archive -C $Extracted

        if ($LASTEXITCODE -ne 0) { throw 'Could not unpack Vex Runner.' }

        Push-Location -LiteralPath $Extracted

        try {
            & bun.exe --no-env-file install --frozen-lockfile --ignore-scripts

            if ($LASTEXITCODE -ne 0) { throw 'Could not install the runner dependencies.' }
        } finally {
            Pop-Location
        }

        if (Test-Path -LiteralPath $Release) {
            throw "The runner release folder is incomplete. Move it aside and try again: $Release"
        }

        Move-Item -LiteralPath $Extracted -Destination $Release
        Remove-Item -LiteralPath $Staging -Recurse -Force
        $Staging = $null
    }

    $NeedsPairing = $Repair
    if (-not $NeedsPairing) {
        & bun.exe --no-env-file $Main pairing-status --url $Origin

        if ($LASTEXITCODE -eq 10) {
            $NeedsPairing = $true
        } elseif ($LASTEXITCODE -ne 0) {
            throw 'The runner install stopped before changing the pairing.'
        }
    }

    if ($NeedsPairing) {
        $PairArgs = @('--no-env-file', $Main, 'pair', '--device', '--url', $Origin)

        if ($Browser) { $PairArgs += '--browser' }

        if ($Headless) { $PairArgs += '--headless' }

        & bun.exe @PairArgs

        if ($LASTEXITCODE -ne 0) { throw 'Pairing failed. Run the installer again for a new code.' }
    }

    Write-Host 'Starting Vex Runner. Keep this console open. Press Ctrl+C to stop.'
    & bun.exe --no-env-file $Main start --url $Origin

    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne 77) {
        throw "Vex Runner stopped with exit code $LASTEXITCODE."
    }
} finally {
    if ($Staging) {
        Remove-Item -LiteralPath $Staging -Recurse -Force -ErrorAction SilentlyContinue
    }

    $Lock.Dispose()
}

[CmdletBinding()]
param(
    [ValidatePattern('^https://[a-zA-Z0-9.-]+(:[0-9]+)?$')]
    [string] $Origin = 'https://app.tryvex.cc',
    [switch] $Browser,
    [switch] $Headless,
    [switch] $Repair,
    [switch] $RequireSigned,
    [switch] $Help
)

$ErrorActionPreference = 'Stop'

if ($Help) {
    Write-Output 'Usage: install.ps1 [-Origin https://app.tryvex.cc] [-Browser|-Headless] [-Repair] [-RequireSigned]'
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
$ProfileRoot = $env:USERPROFILE
$RunnerHome = Join-Path $ProfileRoot '.vex\runner'
$Trust = Join-Path $RunnerHome 'release-trust.json'
$State = Join-Path $RunnerHome 'signed-release.json'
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
    $Signed = $RequireSigned -or (Test-Path -LiteralPath $Trust) -or (Test-Path -LiteralPath $State)
    $Staging = Join-Path $RunnerHome ('.install.' + [IO.Path]::GetRandomFileName())
    New-Item -ItemType Directory -Path $Staging | Out-Null

    if ($Signed) {
        if (-not (Test-Path -LiteralPath $Trust -PathType Leaf)) {
            throw 'Install the trusted Vex release key independently.'
        }

        $VerifierSource = @'
VEX_RUNNER_RELEASE_AUTH_SOURCE
'@
        if ($VerifierSource -like 'VEX_RUNNER_RELEASE_AUTH_*') {
            if (-not $PSScriptRoot) { throw 'The Vex release verifier is missing.' }

            $Verifier = Join-Path $PSScriptRoot 'release-auth.ts'
            if (-not (Test-Path -LiteralPath $Verifier -PathType Leaf)) {
                throw 'The Vex release verifier is missing.'
            }
        } else {
            $Verifier = Join-Path $Staging 'release-auth.js'
            [IO.File]::WriteAllText($Verifier, $VerifierSource, [Text.Encoding]::UTF8)
        }

        $Manifest = Join-Path $Staging 'release.json'
        $Signature = Join-Path $Staging 'release.sig'
        foreach ($File in @('release.json', 'release.sig')) {
            & curl.exe --disable --proto '=https' -fsS --connect-timeout 10 --max-time 20 --max-filesize 8192 -o (Join-Path $Staging $File) "$Origin/runner/$File"
            if ($LASTEXITCODE -ne 0) { throw 'Could not download the signed Vex release.' }
        }

        $Verified = & bun.exe --no-env-file $Verifier verify $RunnerHome $Manifest $Signature
        if ($LASTEXITCODE -ne 0 -or $Verified -cnotmatch '^([0-9a-f]{64}) ([0-9]+\.[0-9]+\.[0-9]+) (recorded|new)$') {
            throw 'Could not authenticate the Vex runner release.'
        }

        $Digest = $Matches[1]
        $Version = $Matches[2]
        $Recorded = $Matches[3] -eq 'recorded'
    } elseif ($Digest -cnotmatch '^[0-9a-f]{64}$') {
        throw 'This installer needs a trusted Vex release or its built-in checksum.'
    }

    $Release = Join-Path $RunnerHome $Digest
    $Main = Join-Path $Release 'main.js'
    if ($Signed -and -not $Recorded -and (Test-Path -LiteralPath $Release -PathType Container)) {
        foreach ($File in @('release.json', 'release.sig')) {
            $Receipt = Join-Path $Release ('.signed-' + $File)
            if (-not (Test-Path -LiteralPath $Receipt -PathType Leaf)) {
                throw 'This release folder has no matching verified receipt. Move it aside before retrying.'
            }

            $IncomingHash = (Get-FileHash -LiteralPath (Join-Path $Staging $File)).Hash
            if ((Get-FileHash -LiteralPath $Receipt).Hash -ne $IncomingHash) {
                throw 'This release folder has no matching verified receipt. Move it aside before retrying.'
            }
        }
    }

    if (-not (Test-Path -LiteralPath $Main -PathType Leaf)) {
        $Archive = Join-Path $Staging 'runner.tar.gz'

        & curl.exe --disable --proto '=https' -fsS --retry 2 --connect-timeout 10 --max-time 90 --max-filesize 25000000 -o $Archive "$Origin/runner/vex-runner.tar.gz"

        if ($LASTEXITCODE -ne 0) { throw 'Could not download Vex Runner.' }

        $Actual = (Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash

        if ($Actual -ine $Digest) { throw 'The runner download did not match its checksum.' }

        $Extracted = Join-Path $Staging 'release'
        New-Item -ItemType Directory -Path $Extracted | Out-Null

        & tar.exe -xzf $Archive -C $Extracted

        if ($LASTEXITCODE -ne 0) { throw 'Could not unpack Vex Runner.' }

        if (Test-Path -LiteralPath $Release) {
            throw "The runner release folder is incomplete. Move it aside and try again: $Release"
        }

        if ($Signed) {
            $ActualVersion = & bun.exe --no-env-file (Join-Path $Extracted 'main.js') --version
            if ($LASTEXITCODE -ne 0 -or $ActualVersion -cne $Version) {
                throw 'The runner version differs from its signed release.'
            }

            Copy-Item -LiteralPath $Manifest -Destination (Join-Path $Extracted '.signed-release.json')
            Copy-Item -LiteralPath $Signature -Destination (Join-Path $Extracted '.signed-release.sig')
        }

        Move-Item -LiteralPath $Extracted -Destination $Release
    }

    if ($Signed) {
        & bun.exe --no-env-file $Verifier record $RunnerHome $Manifest $Signature (Join-Path $Staging 'accepted.json')
        if ($LASTEXITCODE -ne 0) { throw 'Could not record the verified Vex runner release.' }
    }

    & bun.exe --no-env-file $Main install-adapters

    if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the runner adapters.' }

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

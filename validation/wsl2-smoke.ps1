[CmdletBinding()]
param(
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$Distribution = 'Ubuntu-24.04',
    [ValidatePattern('^[A-Za-z0-9][A-Za-z0-9_.-]*$')][string]$WslUser,
    [string]$OutputDirectory = [IO.Path]::GetTempPath(),
    [ValidateRange(1024,65535)][int]$Port = 8126,
    [string]$LocalZip,
    [switch]$WithDmrg,
    [string]$ChromiumPath
)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'Run this script from PowerShell 7 on the Windows host.' }

$repo = Split-Path $PSScriptRoot -Parent
$releaseVersion = (Get-Content -Raw -LiteralPath (Join-Path $repo 'frontend/package.json') | ConvertFrom-Json).version
if ($releaseVersion -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a stable release version in frontend/package.json.' }
$output = (New-Item -Path $OutputDirectory -ItemType Directory -Force).FullName
$evidence = (New-Item -Path (Join-Path $output ('quantum-lab-wsl2-' + [guid]::NewGuid().ToString('N'))) -ItemType Directory).FullName
$hostWork = (New-Item -Path (Join-Path ([IO.Path]::GetTempPath()) ('quantum-lab-browser-' + [guid]::NewGuid().ToString('N'))) -ItemType Directory).FullName
$wsl = (Get-Command wsl.exe).Source
$wslArgs = @('--distribution', $Distribution)
if ($WslUser) { $wslArgs += @('--user', $WslUser) }
$previousDmrg = $env:QUANTUM_LAB_REAL_DMRG
$previousBrowser = $env:CHROMIUM_PATH
$previousUrl = $env:QUANTUM_LAB_URL
$previousNpmCache = $env:npm_config_cache
$previousWslEncoding = $env:WSL_UTF8
$server = $null
$linuxWork = $null
$base = "http://127.0.0.1:$Port"

function Invoke-GuestScript([string[]]$Arguments, [string]$ScriptText) {
    # Send the script as UTF-8 with LF. A Windows PowerShell pipeline appends CRLF.
    $options = [Diagnostics.ProcessStartInfo]::new($wsl)
    $options.UseShellExecute = $false
    $options.RedirectStandardInput = $true
    $options.StandardInputEncoding = [Text.UTF8Encoding]::new($false)
    foreach ($argument in $Arguments) { $options.ArgumentList.Add($argument) }
    $process = [Diagnostics.Process]::Start($options)
    try {
        $process.StandardInput.Write($ScriptText.Replace("`r", '').TrimEnd("`n") + "`n")
        $process.StandardInput.Close()
        $process.WaitForExit()
        return $process.ExitCode
    } finally {
        $process.Dispose()
    }
}

function Start-TestServer([string]$LogName) {
    $command = 'printf "%s\n" "$$" > "$1/server.pid"; exec "$1/release/.quantum-lab-venv/bin/quantum-lab" serve --host 127.0.0.1 --port "$2" --data-dir "$1/data"'
    $options = [Diagnostics.ProcessStartInfo]::new($wsl)
    $options.UseShellExecute = $false
    $options.RedirectStandardInput = $true
    $options.StandardInputEncoding = [Text.UTF8Encoding]::new($false)
    $options.RedirectStandardOutput = $true
    $options.RedirectStandardError = $true
    $arguments = $wslArgs + $guestEnv + @('bash', '-s', '--', $linuxWork, [string]$Port)
    foreach ($argument in $arguments) { $options.ArgumentList.Add($argument) }
    $process = [Diagnostics.Process]::Start($options)
    $launch = [pscustomobject]@{
        Process = $process
        Output = $process.StandardOutput.ReadToEndAsync()
        Error = $process.StandardError.ReadToEndAsync()
        LogName = $LogName
    }
    $process.StandardInput.Write($command + "`n")
    $process.StandardInput.Close()
    return $launch
}

function Confirm-TestServer($Launch) {
    $health = $null
    $lastError = $null
    for ($attempt = 0; $attempt -lt 40; $attempt++) {
        if ($Launch.Process.HasExited) { throw "The WSL2 application server quit with code $($Launch.Process.ExitCode)." }
        try {
            $health = Invoke-RestMethod "$base/api/health" -TimeoutSec 2
            break
        } catch {
            $lastError = $_.Exception.Message
            Start-Sleep -Milliseconds 500
        }
    }
    if ($health.status -ne 'ok' -or $health.version -ne $releaseVersion) {
        throw "Windows could not contact Quantum Lab $releaseVersion through localhost. $lastError"
    }
    $guestJob = Invoke-RestMethod "$base/api/jobs/$($checkJob.job_id)" -TimeoutSec 4
    if ($guestJob.id -ne $checkJob.job_id -or $guestJob.spec.name -ne $spec.name -or
        $guestJob.status -ne 'succeeded' -or $guestJob.result.energy_hartree -ne $checkJob.energy_hartree) {
        throw 'The Windows loopback response did not match the H₂ job from this WSL2 guest.'
    }
    return $health
}

function Stop-TestServer($Launch) {
    $process = $Launch.Process
    if (-not $process.HasExited) {
        # Signal only the process with this run's unique data path in its arguments.
        $stop = @'
set -e
read -r server_pid < "$1/server.pid"
if [[ $server_pid =~ ^[1-9][0-9]+$ ]] &&
    tr '\0' '\n' < "/proc/$server_pid/cmdline" | grep -Fx -- "$1/data" >/dev/null; then
    kill -TERM "$server_pid"
fi
'@
        $null = Invoke-GuestScript ($wslArgs + @('--exec', 'bash', '-s', '--', $linuxWork)) $stop
        if (-not $process.WaitForExit(10000)) {
            throw 'The owned WSL2 application server did not exit after TERM.'
        }
    }
    ($Launch.Output.GetAwaiter().GetResult() + $Launch.Error.GetAwaiter().GetResult()) |
        Set-Content (Join-Path $evidence $Launch.LogName)
    $process.Dispose()
}

Start-Transcript -Path (Join-Path $evidence 'windows-smoke.txt')
try {
    $env:WSL_UTF8 = '1'
    & $wsl --version
    if ($LASTEXITCODE -ne 0) { throw 'Unable to read the WSL version from Windows.' }
    $distros = (& $wsl --list --verbose | Out-String).Replace([string][char]0, '')
    if ($LASTEXITCODE -ne 0) { throw 'Unable to list the WSL distributions from Windows.' }
    Write-Host $distros
    $distroRow = '(?m)^\s*\*?\s*' + [regex]::Escape($Distribution) + '\s+.+\s+2\s*$'
    if ($distros -notmatch $distroRow) { throw "$Distribution must be registered as WSL version 2." }
    $kernel = (& $wsl @wslArgs --exec uname -r | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $kernel -notmatch 'microsoft-standard-WSL2') {
        throw "Unable to boot the selected WSL2 guest. Kernel reported: $kernel"
    }
    $uid = (& $wsl @wslArgs --exec id -u | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $uid -notmatch '^[1-9][0-9]*$') {
        throw 'Run the release checks with a non-root Ubuntu user.'
    }
    $windows = Get-CimInstance Win32_OperatingSystem
    $memory = (Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory
    Write-Host "Windows: $($windows.Caption), build $($windows.BuildNumber), memory $memory bytes"
    Write-Host "WSL2 guest kernel: $kernel"
    Write-Host "WSL2 process UID: $uid"

    if (-not $ChromiumPath) {
        $browserPaths = @(
            "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
            "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
            "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
            "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
        )
        $ChromiumPath = $browserPaths | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    }
    if (-not $ChromiumPath -or -not (Test-Path -LiteralPath $ChromiumPath -PathType Leaf) -or
        [IO.Path]::GetExtension($ChromiumPath) -ne '.exe') {
        throw 'Install Chrome or Edge, or provide its Windows executable with -ChromiumPath.'
    }
    $browser = Get-Item -LiteralPath $ChromiumPath
    Write-Host "Windows browser: $($browser.Name) $($browser.VersionInfo.ProductVersion)"
    $npm = (Get-Command npm.cmd).Source
    $node = (Get-Command node.exe).Source
    & $node --version
    if ($LASTEXITCODE -ne 0) { throw 'Unable to run Windows Node.js.' }

    if ($LocalZip) {
        $zipPath = (Resolve-Path -LiteralPath $LocalZip).Path
        $digest = (Get-FileHash -Algorithm SHA256 -LiteralPath $zipPath).Hash.ToLowerInvariant()
        $guestZip = (& $wsl @wslArgs --exec wslpath -a -u $zipPath | Out-String).Trim()
        if ($LASTEXITCODE -ne 0 -or $guestZip -notmatch '^/') { throw 'Cannot access installer from WSL.' }
        Write-Host "Local package SHA-256 $digest"
    } else {
        $release = Invoke-RestMethod "https://api.github.com/repos/JMH-Chem/Computer_science_quantum/releases/tags/v$releaseVersion" -TimeoutSec 30
        $assetName = "quantum-lab-$releaseVersion-linux.zip"
        $assets = @($release.assets | Where-Object { $_.name -ceq $assetName -and $_.state -eq 'uploaded' })
        if ($release.tag_name -cne "v$releaseVersion" -or $release.draft -or $assets.Count -ne 1 -or
            $assets[0].digest -cnotmatch '^sha256:[a-f0-9]{64}$') {
            throw "The public v$releaseVersion release does not provide a SHA-256 digest for $assetName."
        }
        $digest = $assets[0].digest.Substring(7)
        Write-Host "Public release: $assetName, SHA-256 $digest"
    }
    $linuxWork = (& $wsl @wslArgs --exec mktemp -d /tmp/quantum-lab-wsl2.XXXXXXXX | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $linuxWork -notmatch '^/tmp/quantum-lab-wsl2\.[A-Za-z0-9]{8}$') {
        throw 'Unable to allocate an isolated directory in the guest Linux filesystem.'
    }
    if ($WithDmrg -and !$LocalZip) { throw 'Use -WithDmrg with a v0.9.0 or newer -LocalZip.' }
    $env:QUANTUM_LAB_REAL_DMRG = if ($WithDmrg) { '1' } else { '0' }
    $installer = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'wsl2/install-release.sh')
    $installArgs = $wslArgs + @('--exec', 'env', "UV_CACHE_DIR=$linuxWork/uv-cache",
                                "QUANTUM_LAB_REAL_DMRG=$env:QUANTUM_LAB_REAL_DMRG",
                                "UV_PYTHON_INSTALL_DIR=$linuxWork/uv-python", 'bash', '-s', '--', $linuxWork, $releaseVersion, $digest)
    if ($LocalZip) { $installArgs += @($guestZip) }
    if ((Invoke-GuestScript $installArgs $installer) -ne 0) { throw 'The checked release failed to install inside WSL2.' }

    # A unique job proves Windows reaches the server using this run's guest data directory.
    $guestEnv = @('--exec', 'env', '-u', 'PYTHONPATH', '-u', 'PYTHONHOME', 'OMP_NUM_THREADS=1',
                  'OPENBLAS_NUM_THREADS=1', 'MKL_NUM_THREADS=1')
    $cli = "$linuxWork/release/.quantum-lab-venv/bin/quantum-lab"
    $example = & $wsl @wslArgs @guestEnv $cli example h2
    if ($LASTEXITCODE -ne 0) { throw 'The installed WSL2 executable could not produce the H₂ example.' }
    $spec = ($example | Out-String) | ConvertFrom-Json
    $spec.name = 'WSL2 loopback check ' + [guid]::NewGuid().ToString('N')
    $spec.threads = 1
    $events = $spec | ConvertTo-Json -Depth 20 -Compress | & $wsl @wslArgs @guestEnv $cli run - `
        --data-dir "$linuxWork/data" --json-events
    if ($LASTEXITCODE -ne 0) { throw 'The installed WSL2 CLI could not run the isolated H₂ check.' }
    $checkJob = ($events | Select-Object -Last 1) | ConvertFrom-Json
    if ($checkJob.type -ne 'result' -or $checkJob.status -ne 'succeeded' -or
        $checkJob.job_id -notmatch '^[a-f0-9-]{36}$') {
        throw 'The installed CLI did not return a successful H₂ job ID.'
    }

    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
    $listener.Start()
    $listener.Stop()
    $server = Start-TestServer 'wsl2-server.log'
    $health = Confirm-TestServer $server
    $health | ConvertTo-Json | Set-Content (Join-Path $evidence 'windows-localhost-health.json')

    # Run the existing browser tests with Windows executables in an isolated checkout of the fixtures.
    $frontend = (New-Item -Path (Join-Path $hostWork 'frontend') -ItemType Directory).FullName
    # Playwright resolves runtime imports (including the camera math) before filtering tests.
    foreach ($entry in 'package.json', 'package-lock.json', 'playwright.config.ts', 'e2e', 'src') {
        Copy-Item -LiteralPath (Join-Path $repo "frontend/$entry") -Destination $frontend -Recurse
    }
    Copy-Item -LiteralPath (Join-Path $repo 'examples') -Destination $hostWork -Recurse
    $env:CHROMIUM_PATH = $browser.FullName
    $env:QUANTUM_LAB_URL = $base
    $env:npm_config_cache = Join-Path $hostWork 'npm-cache'
    & $npm --prefix $frontend ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { throw 'Unable to install the locked Windows browser test dependencies.' }
    $tests = 'actual H2 calculation|actual diamond bands|actual diamond DOS|real three-basis water run|group cancellation|uploads named SDF|downloads ranked SDF|triatomic camera|measures molecular geometry|job recovery:'
    if ($LocalZip) { $tests += "|molecular GW and BSE|molecular real-time|molecular Ehrenfest|molecular internal conversion" }
    if ($WithDmrg) { $tests += "|molecular DMRG" }
    & $npm --prefix $frontend run test:e2e -- e2e/workflows.spec.ts e2e/experiments.spec.ts e2e/advanced.spec.ts `
        e2e/sdf-conformer-batch.spec.ts e2e/geometry-measurement.spec.ts e2e/job-recovery.spec.ts e2e/analysis-emission.spec.ts `
        --grep $tests --output (Join-Path $evidence 'browser-artifacts')
    if ($LASTEXITCODE -ne 0) { throw 'The Windows browser checks failed.' }
    $browserSmoke = Join-Path $PSScriptRoot 'wsl2/browser-smoke.cjs'
    $browserReport = Join-Path $evidence 'windows-browser-smoke.json'
    & $node $browserSmoke $frontend | Tee-Object -FilePath $browserReport
    if ($LASTEXITCODE -ne 0) { throw 'The Windows reconnect and CUBE content checks failed.' }
    $metrics = Get-Content -Raw -LiteralPath $browserReport | ConvertFrom-Json
    if ($metrics.browser_host_platform -ne 'win32') { throw 'The browser test did not use Windows Node.js.' }

    # Restart only this released app process and verify the retained status and exports.
    $exports = @{}
    foreach ($format in 'json', 'csv') {
        $exports[$format] = (Invoke-WebRequest "$base/api/jobs/$($checkJob.job_id)/export?format=$format" -TimeoutSec 5).Content
        if (-not $exports[$format]) { throw "The completed H₂ $format export was empty." }
    }
    $examples = Invoke-RestMethod "$base/api/examples" -TimeoutSec 5
    $diamond = ($examples | Where-Object id -eq 'diamond').spec
    $diamond.name = 'WSL2 restart interruption check'
    $diamond.threads = 1
    $diamond.kmesh = @(3, 3, 3)
    $diamond.mesh = @(27, 27, 27)
    $diamond.memory_mb = 3000
    $restartJob = Invoke-RestMethod "$base/api/jobs" -Method Post -ContentType 'application/json' `
        -Body ($diamond | ConvertTo-Json -Depth 20 -Compress) -TimeoutSec 6
    $restartJobUrl = "$base/api/jobs/$($restartJob.id)"
    for ($attempt = 0; $attempt -lt 30 -and $restartJob.status -eq 'queued'; $attempt++) {
        Start-Sleep -Milliseconds 100
        $restartJob = Invoke-RestMethod $restartJobUrl -TimeoutSec 4
    }
    if ($restartJob.status -ne 'running') { throw 'The diamond job did not enter the running state before restart.' }
    $originalGuestPid = (& $wsl @wslArgs --exec cat "$linuxWork/server.pid" | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $originalGuestPid -notmatch '^[1-9][0-9]+$') {
        throw 'Unable to identify the original WSL2 server PID.'
    }
    Stop-TestServer $server
    $server = $null
    $server = Start-TestServer 'wsl2-server-restarted.log'
    $null = Confirm-TestServer $server
    $newGuestPid = (& $wsl @wslArgs --exec cat "$linuxWork/server.pid" | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $newGuestPid -notmatch '^[1-9][0-9]+$' -or $newGuestPid -eq $originalGuestPid) {
        throw 'The restarted app did not report a new WSL2 server PID.'
    }
    $restored = Invoke-RestMethod $restartJobUrl -TimeoutSec 5
    $history = Invoke-RestMethod "$restartJobUrl/history" -TimeoutSec 5
    if ($restored.status -ne 'interrupted' -or $history[-1].data.status -ne 'interrupted') {
        throw 'The running diamond job was not retained as interrupted after the app restart.'
    }
    foreach ($format in 'json', 'csv') {
        $content = (Invoke-WebRequest "$base/api/jobs/$($checkJob.job_id)/export?format=$format" -TimeoutSec 5).Content
        if ($content -cne $exports[$format]) { throw "The H₂ $format export changed after restarting the app." }
    }
    $restartReport = @{completed_h2_retained = $true; exports_retained = @('json', 'csv'); interrupted_job_status = $restored.status}
    $restartReport | ConvertTo-Json | Set-Content (Join-Path $evidence 'windows-server-restart.json')
    if ($env:GITHUB_STEP_SUMMARY) {
        @(
            "## Quantum Lab $releaseVersion on WSL2",
            '',
            "- Windows browser: $($browser.Name) $($metrics.browser_version), host platform $($metrics.browser_host_platform)",
            "- App ran inside Ubuntu as non-root UID $uid.",
            "- Windows loopback: $base returned version $($health.version) and matched the unique H₂ job created in the guest.",
            '- Browser checks passed for H₂, diamond bands/DOS, water basis comparison, cancellation, SDF result export, molecular geometry measurement, and connection and job recovery.',
            "- H₂ survived a closed tab while $($metrics.hydrogen_reconnect.detached_status) and yielded $($metrics.hydrogen_reconnect.energy_hartree) Eh.",
            "- NH₃ inversion at 298.15 K produced $($metrics.ammonia_rates_s_inverse -join ' and ') s⁻¹ from the two verified IRC endpoints. The rates CSV was downloaded.",
            "- CUBE grid was $($metrics.hydrogen_reconnect.cube_grid -join ' × '). Queued and running jobs ended as $($metrics.cancelled.queued) and $($metrics.cancelled.running).",
            '- After the app server restarted, the completed H₂ result and JSON/CSV exports were preserved. The previously running diamond job was interrupted.'
        ) | Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY
    }
} finally {
    $env:QUANTUM_LAB_REAL_DMRG = $previousDmrg
    $env:CHROMIUM_PATH = $previousBrowser
    $env:QUANTUM_LAB_URL = $previousUrl
    $env:npm_config_cache = $previousNpmCache
    try {
        if ($null -ne $server) { Stop-TestServer $server }
        if ($linuxWork -match '^/tmp/quantum-lab-wsl2\.[A-Za-z0-9]{8}$') {
            & $wsl @wslArgs --exec rm -rf -- $linuxWork
        }
    } finally {
        $env:WSL_UTF8 = $previousWslEncoding
        $screenshots = Join-Path $hostWork 'frontend/test-results'
        if (Test-Path -LiteralPath $screenshots) {
            Get-ChildItem -LiteralPath $screenshots -Filter '*.png' -File | Copy-Item -Destination $evidence
        }
        Remove-Item -Recurse -Force -LiteralPath $hostWork
        Stop-Transcript
        Write-Host "WSL2 validation evidence: $evidence"
    }
}

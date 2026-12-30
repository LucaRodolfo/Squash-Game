# Shared by both batch entry points. Requires only Windows PowerShell 5.1.
param(
    [Parameter(Mandatory, Position=0)][ValidateSet('dev','steam')][string]$Target,
    [switch]$Spacewar
)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
$debugBuild = $Target -eq 'dev'
$preset = if ($debugBuild) { 'Windows Dev' } else { 'Windows Steam' }
$mode = if ($debugBuild) { 'debug' } else { 'release' }
$localTest = $debugBuild -or $Spacewar

function Invoke-GodotStep([string]$Name, [string[]]$Options, [string]$Expected = '') {
    Write-Host "[$Name]"
    $stdout = Join-Path $logs "$Name.out.log"
    $stderr = Join-Path $logs "$Name.err.log"
    # The Windows editor is a GUI executable. Wait for it and capture both
    # streams separately, including GDScript failures reported with exit 0.
    # The headless renderer silently skips Godot's core shader baker.
    # Keep the test suite headless and load Vulkan only for packaging.
    $driver = @('--headless')
    if ($Name -eq 'export') {
        $driver = @('--audio-driver','Dummy','--rendering-driver','vulkan','--windowed','--resolution','1280x720')
        $Expected = 'shader_cache/SceneForwardClusteredShaderRD/.+\.vulkan\.cache'
    }
    $arguments = $driver + @('--path', '.', '--quit') + $Options
    $process = Start-Process -FilePath $godot -ArgumentList $arguments -WorkingDirectory $project -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    $null = $process.Handle
    if (!$process.WaitForExit(900000)) {
        $process.Kill()
        throw "$Name timed out. See $logs"
    }
    $process.WaitForExit()
    # Godot can include console formatting even in redirected output.
    $lines = @(Get-Content -LiteralPath $stdout,$stderr -Encoding UTF8) -replace '\x1b\[[0-9;]*m',''
    # Tests also print measurements such as "max sole error mm".
    $issues = @($lines -cmatch '\b(?:ERROR|WARNING)\b|(?i)\b(?:parse error|shader warning|failed to compile)\b|^\s*FAIL(?:ED)?\b')
    if ($process.ExitCode -ne 0 -or $issues.Count -or ($Expected -and !($lines -match $Expected))) {
        $lines | Select-Object -Last 16 | ForEach-Object { Write-Host $_ }
        $issues | Select-Object -First 8 | ForEach-Object { Write-Host $_ }
        throw "$Name failed (exit $($process.ExitCode)). Inspect $stdout and $stderr"
    }
}

function Initialize-ExtensionList {
    # Godot 4.8 can crash on exit if it discovers GodotSteam halfway through
    # the very first headless import. Load it at startup on a clean checkout.
    $descriptor = 'addons/godotsteam/godotsteam.gdextension'
    if (!(Test-Path -LiteralPath $descriptor -PathType Leaf)) { throw "Missing $descriptor" }
    $list = Join-Path $project '.godot\extension_list.cfg'
    if (!(Test-Path -LiteralPath $list)) {
        $null = New-Item -ItemType Directory -Path "$project\.godot" -Force
        Set-Content -LiteralPath $list -Value "res://$descriptor" -Encoding Ascii
    }
}

function Invoke-Verification {
    Initialize-ExtensionList
    Invoke-GodotStep 'import' @('--import')
    # Require the full suite even if a checkout is missing a test. Also run
    # any new test_*.gd scripts added after this list.
    $markers = @{
        test_balance = 'Balance checks [0-9]+ failed 0'
        test_balance_ui = 'Offline UI checks complete, failures 0'
        test_local_opponents = 'LOCAL_OPPONENTS 15 failures=0'
        test_ranked_menu_only = 'Menu and seed checks complete. Failures 0'
        test_shot_spread = 'Spread checks complete, failures 0'
        test_tournament = 'TOURNAMENT .* models=15 CPU matches=14 .* failures=false'
        test_court_assets = 'Court asset failures 0'
        test_screenshot_ui = 'Choose Sides failures 0'
        test_stage2_physics = 'Stage 2 physics: 0 failures'
        test_stage3_player = 'Stage 3 PASS'
        test_stage4_match = 'Stage 4 PASS'
        test_stage4_5b_ui = 'Stage 4.5B failures 0'
        test_stage4_5c_ui = 'Stage 4.5C PASS'
        test_stage45_ui = 'Stage 4.5 UI failures 0'
        test_stage46b = 'Both rigs passed'
        test_stage4_record = 'Decoded 30 frames'
        test_stage4_report = 'Tiers \(1, 2\) wins'
        test_stage5a_audio = 'Stage 5A audio passed'
        test_stage5b_polish = 'Stage 5B verification passed'
        test_stage6a_netcode = 'Stage 6A PASSED host'
        test_stage6b_steam = 'Stage 6B Steam fallback PASSED'
        test_stage6c_export = 'Stage 6C export PASSED'
    }
    $tests = @(Get-ChildItem -LiteralPath scripts/tests -File -Filter 'test_*.gd' | Sort-Object BaseName)
    foreach ($name in $markers.Keys) {
        if ($name -notin $tests.BaseName) { throw "Missing required test $name.gd" }
    }
    if ('test_tutorial' -in $tests.BaseName) { $markers.test_tutorial = 'Tutorial PASS' }
    if (!$env:BAGELED_FFMPEG -and !(Test-Path -LiteralPath '.encoder/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v7.1.exe')) {
        throw 'Set BAGELED_FFMPEG to the full path of FFmpeg for test_stage4_record.gd.'
    }
    $oldData = $env:APPDATA
    $oldReport = $env:REPORT
    try {
        # Keep even the nested clients away from the player's real preferences.
        $env:APPDATA = (New-Item -ItemType Directory -Path "$logs\user" -Force).FullName
        $env:REPORT = '1'
        foreach ($test in $tests) {
            # Multi-frame SceneTree tests own quit(code). Cancel the one-frame
            # cutoff and require their completion marker even on a clean exit.
            Invoke-GodotStep $test.BaseName @('--quit-after','0','--script',('"res://scripts/tests/' + $test.Name + '"')) $markers[$test.BaseName]
        }
        Write-Host "Passed all $($tests.Count) scripts."
    } finally {
        $env:APPDATA = $oldData
        $env:REPORT = $oldReport
    }
}

function Get-RuntimeDigest([string]$Path) {
    # Get-FileHash can be unavailable under Windows PowerShell RemoteSigned.
    $stream = [IO.File]::OpenRead((Get-Item -LiteralPath $Path).FullName)
    $sha = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($sha.ComputeHash($stream)) }
    finally { $stream.Dispose(); $sha.Dispose() }
}

function Stage-Runtime([string]$Folder) {
    $extension = "libgodotsteam.windows.template_$mode.x86_64.dll"
    foreach ($dll in @($extension, 'steam_api64.dll')) {
        $source = Join-Path 'addons/godotsteam/win64' $dll
        $dest = Join-Path $Folder $dll
        if (!(Test-Path -LiteralPath $dest -PathType Leaf)) { Copy-Item -LiteralPath $source -Destination $dest }
        if ((Get-RuntimeDigest $source) -ne (Get-RuntimeDigest $dest)) {
            throw "Mismatched Steam runtime $dll"
        }
    }
    foreach ($file in @('Bageled.exe','Bageled.pck',$extension,'steam_api64.dll')) {
        if ((Get-Item -LiteralPath (Join-Path $Folder $file)).Length -le 0) { throw "Empty output $file" }
    }
    $helper = Join-Path $Folder 'steam_appid.txt'
    if ($localTest) {
        Set-Content -LiteralPath $helper -Value '480' -Encoding Ascii -NoNewline
        if ((Get-Content -LiteralPath $helper -Raw) -cne '480') { throw 'Invalid Spacewar helper' }
    } elseif (Test-Path -LiteralPath $helper) {
        throw 'Unexpected steam_appid.txt in fresh SteamPipe export'
    }
    if (!$debugBuild -and (Get-ChildItem -LiteralPath $Folder -Recurse -File | Where-Object Name -Match '\.pdb$|\.console\.exe$|template_debug.*\.dll$')) {
        throw 'Unexpected developer files in release package'
    }
}

try {
    $binary = if ($env:GODOT_BIN) { $env:GODOT_BIN.Trim('"') } else { 'godot' }
    $godot = (Get-Command -Name $binary -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (!$godot) { throw "Cannot find '$binary'. Set GODOT_BIN to the Godot 4.8 stable editor executable or put godot.exe on PATH." }
    Set-Location -LiteralPath $project
    $builds = Join-Path $project 'builds'
    $logs = Join-Path $builds "logs\$Target"
    $null = New-Item -ItemType Directory -Path $logs -Force
    Set-Content -LiteralPath "$builds\.gdignore" -Value '' -Encoding Ascii
    $gate = [IO.File]::Open("$builds\.build.lock",'OpenOrCreate','ReadWrite','None')
    Write-Host "$preset | $godot"
    Invoke-GodotStep 'version' @('--version') '^4\.8\.stable\.'
    Invoke-Verification

    # A fresh folder prevents stale DLLs, helper files or last week's EXE
    # from satisfying verification. Publish only after every check passes.
    $stage = Join-Path $builds ('.stage-' + [guid]::NewGuid().ToString('N'))
    $null = New-Item -ItemType Directory -Path $stage
    try {
        Invoke-GodotStep 'export' @("--export-$mode", ('"' + $preset + '"'), ('"' + $stage + '\Bageled.exe"'))
    } catch {
        if (!(Get-ChildItem -LiteralPath $stage -Force)) { [IO.Directory]::Delete($stage) }
        Write-Host 'Check Godot 4.8.stable export templates (windows_debug_x86_64.exe and windows_release_x86_64.exe) under Manage Export Templates.'
        throw
    }
    Stage-Runtime $stage
    $out = Join-Path $builds $Target
    $previous = Join-Path $builds ('.previous-' + $Target + '-' + [guid]::NewGuid().ToString('N'))
    if (Test-Path -LiteralPath $out) { [IO.Directory]::Move($out, $previous) }
    try {
        [IO.Directory]::Move($stage, $out)
    } catch {
        if (Test-Path -LiteralPath $previous) { [IO.Directory]::Move($previous, $out) }
        throw
    }
    if (Test-Path -LiteralPath $previous) { Write-Host "Prior build saved at $previous" }
    $size = (Get-Item -LiteralPath "$out\Bageled.exe").Length
    $pack = (Get-Item -LiteralPath "$out\Bageled.pck").Length
    Write-Host "$preset | $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss K') | EXE $size bytes | PCK $pack bytes | $out"
    if ($localTest) {
        Write-Host "Spacewar 480 test only. Start Steam, then run Bageled.exe from $out on both PCs with different accounts. Do not upload."
    } else {
        Write-Host 'SteamPipe: upload only builds\steam. Launch Bageled.exe via Steam with the real Store AppID. No steam_appid.txt.'
    }
} catch {
    [Console]::Error.WriteLine("Build stopped: $($_.Exception.Message)")
    exit 1
} finally {
    if ($gate) { $gate.Dispose() }
}

param([string]$Mode="scene")
Set-Location $PSScriptRoot
$options = @("--headless","--path",".","--quit")
if ($Mode -eq "import") { $options += "--import" }
if ($Mode -eq "gpu") { $options = @("--path",".","--quit","--rendering-method","forward_plus") }
if ($Mode -ne "import") { $options += @("res://scenes/Stage1LookDev.tscn","--","--verify") }
$p=Start-Process "$HOME/Desktop/Godot_v4.8-stable_win64.exe" -ArgumentList $options -WindowStyle Hidden -RedirectStandardOutput "$Mode.out.log" -RedirectStandardError "$Mode.err.log" -Wait -PassThru
$log=Get-Content "$Mode.out.log","$Mode.err.log"
$log
if ($p.ExitCode -or ($log -match 'ERROR|failed to compile') -or ($Mode -ne 'import' -and !($log -match 'Verified Stage 1'))) { throw "Godot verification failed" }


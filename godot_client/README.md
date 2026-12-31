# Bageled 0.9.0 — The Bagels and Fries Update

The native Godot game includes a 16-player tournament with live CPU scores, Ranked, and a Local Match opponent picker with all 15 trained players. The game runs the included models locally. Training tools and checkpoints are separate.

## Play on Windows

**[Download for Windows x64 (ZIP, 187 MB)](https://github.com/LucaRodolfo/Squash-Game/releases/download/v0.9.0-windows/Bageled-0.9.0-Windows-x64.zip)**

Right-click the ZIP, choose **Extract All**, then open the extracted folder and double-click **Bageled.exe**. Keep the PCK and both DLLs beside the executable. Local play and tournaments work without Steam. This preview is unsigned, so Windows may show a publisher warning.

## Play on Mac

Choose your chip in **Apple menu → About This Mac**.

| Mac | Download | Minimum macOS |
| --- | --- | --- |
| Apple Silicon (M series) | [Apple Silicon ZIP](https://github.com/LucaRodolfo/Squash-Game/releases/download/v0.9.0-macos/Bageled-0.9.0-Mac-Apple-Silicon.zip) | 13 |
| Intel | [Intel ZIP](https://github.com/LucaRodolfo/Squash-Game/releases/download/v0.9.0-macos/Bageled-0.9.0-Mac-Intel.zip) | 11 |

Unzip the download, drag **Bageled.app** to Applications and open it. These builds are ad hoc signed and have no Apple notarization. If macOS blocks an unidentified developer, review [Apple’s instructions](https://support.apple.com/en-us/102445) before choosing **Open Anyway**. Only do this if you trust the download. Local play and tournaments work without Steam.

## Run from source

Open this directory’s `project.godot` in Godot 4.8 Standard, let the imports finish and press F5. The repository includes the assets, CPU policies and GodotSteam 4.24 extension. For recording or the Windows recording test, set `BAGELED_FFMPEG` to the absolute path of a local FFmpeg binary.

Install the matching 4.8 export templates. Run these commands from `godot_client` with the Godot editor on your PATH to export the two independent Mac apps.

```sh
mkdir -p builds/mac-arm64 builds/mac-x86_64
godot --headless --import
godot --headless --export-release "macOS arm64" builds/mac-arm64/Bageled.zip
godot --headless --export-release "macOS x86_64" builds/mac-x86_64/Bageled.zip
```

On Windows, set `GODOT_BIN` to the editor executable and use `build_dev.bat` or `build_steam.bat`. The optional `--spacewar` argument is for Steam test accounts. Windows packaging uses Vulkan for shader precompilation.

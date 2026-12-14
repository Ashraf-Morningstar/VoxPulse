<p align="center">
  <img src="assets/logo.png" alt="VoxPulse Logo" width="120" />
</p>

<h1 align="center">VoxPulse — Ultra-Fast Cross-Platform Voice Typing &amp; Continuous Dictation</h1>

<p align="center">
  <strong>Zero-drop fast-speech dictation, auto-recovering continuous recognition, live waveform visualizer, custom word auto-corrections, and native single-binary builds for Windows, macOS, Linux, and Android.</strong>
</p>

---

## Key Features

- **Zero-Drop Continuous Dictation**: Dual-buffer (`committedText` + `liveInterim`) engine with `120ms` auto-recovery prevents dropped words during rapid speech or brief pauses.
- **Always-On Pulsing Logo Indicator**: Visual orb + live microphone waveform stays active throughout your dictation session until you click Stop.
- **Smart Auto-Punctuation & Dictionary**: Converts spoken commands (`new line`, `period`, `comma`, `question mark`) and applies custom word replacements automatically.
- **Built in Go (`1.22+`)**: Embeds the full UI inside a single fast native executable with zero external runtime dependencies.
- **Runs Everywhere**:
  - **Windows** (`voxpulse-windows-amd64.exe` / `arm64.exe`)
  - **macOS** (`voxpulse-macos-amd64` / `arm64`)
  - **Linux** (`voxpulse-linux-amd64` / `arm64`)
  - **Android** (`VoxPulse-v1.0.0-android.apk` + installable PWA)

## Quick Start

### Run from Source
```bash
go run .
```
Or open the compiled binary for your OS from [Releases](https://github.com/AshrafMorningstar/VoxPulse/releases) — it starts on `http://127.0.0.1:4747` and opens automatically.

### Build All Desktop Binaries
```powershell
./scripts/build_all.ps1 -Version "1.0.0"
```

# GlobalBoost Desktop

A desktop wallet for GlobalBoost (BSTY) with a built-in CPU miner, built with **Tauri 2**: a Rust backend with a web UI in the system's WebView2. It replaces the Qt wallet's front-end. The official `globalboostd` 25.x node and wallet stay untouched underneath.

```
┌──────────── ui/ (HTML/CSS/JS, no build step) ────────────┐
│ Overview · Send · Receive · Transactions · Mining · Node │
└──────────────── invoke() / events ───────────────────────┘
                   │  only the commands in lib.rs
┌──────────── src-tauri/ (Rust) ───────────────────────────┐
│ node_rt   globalboostd start/stop, RPC on 127.0.0.1      │
│           with cookie auth and a method allow-list       │
│ miner_rt  cpuminer process, pipes → session → events,    │
│           kill-on-close job object                       │
│ settings  JSON in the app config dir (no secrets)        │
└────────────── crates/gbcore (std-only, unit-tested) ─────┘
  log parser · state machine · validation/argv · CPU ladder
  BSTY addresses (Base58Check + bech32) · RPC/cookie helpers
```

## Why Tauri rather than Qt
* **The look:** globalboo.st's dark telemetry style is plain CSS here, and the stage is a canvas animation.
* **Size:** an installer of roughly 10 MB versus about 40 MB of Qt DLLs, or about 150 MB for Electron.
* **Safety:** the WebView can't reach the node or the shell directly. Rust exposes 14 commands, and RPC is allow-listed (`dumpprivkey`, `stop` and the like are refused). The miner runs from an argv, never a shell. The wallet passphrase is used once per payment and never stored.
* **Building:** no Qt SDK or WSL needed. GitHub Actions produces the Windows installer, or you can build locally with Rust and Node.

## Mining
* **Build selection:** **Auto** picks the fastest bundled cpuminer build the CPU and OS support: `avx512-sha-vaes → avx512 → avx2-sha-vaes → avx2-sha → avx2 → avx → aes-sse42 → sse2`. Builds the CPU can't run are greyed out, and **Browse…** lets you pick a custom build.
* **Parsing:** cpuminer-opt 26.1's exact output formats are parsed: shares (`Accepted/Stale/Rejected/BLOCK SOLVED`), hashrate (`TTF @`, summary, `Total:`), work (`New Block/New Work`), connection and errors.
* **States:**
  ```
  Idle → Starting → WorkDispatched → Mining ⇄ ShareAccepted (1.8 s)
  Starting --no work for 60 s--> Error; network warning → Error, which recovers on the next Connected or New Work
  Pause → Paused (process killed, totals kept) → Resume
  Stop → Stopped;  crash → Error
  ```
* **Stage:** sprite frames come from `ui/assets/stage/manifest.json`, else the procedural canvas scene is drawn. With animations off, `prefers-reduced-motion`, or a hidden window, it falls back to a static frame. States cross-fade over 420 ms, and the loop sleeps while hidden.
* **Validation (inline):**
  * The URL needs a scheme and an explicit port.
  * The address is checked with the node's `validateaddress`, or offline with Base58Check / bech32 `gb`.
  * Threads must be between 1 and the core count.
  * Extra args can't override the URL, login, threads or algorithm, and can't detach the miner.
  * Solo mode rejects P2SH addresses, because cpuminer would encode them wrongly and the block reward would be unspendable.
* **Solo** mines against this app's own node. Credentials come from the node's cookie at launch and never reach the UI or disk.

## Build the Windows installer

**A. GitHub Actions (nothing to install).** Push this folder to a GitHub repo and run the **build** workflow from the Actions tab. It runs the core and UI tests, downloads cpuminer 26.1 and the Core 25.x installer, checks both SHA-256 hashes, pulls `globalboostd.exe` out of the installer, and builds the NSIS and MSI installers. They appear as the `GlobalBoost-windows-x64` artifact. If the Core installer URL differs from the default, enter it when you run the workflow; the hash check catches a wrong file.

**B. Local.** Install Rust (rustup, MSVC), Visual Studio 2022 Build Tools with *Desktop development with C++*, Node.js LTS and 7-Zip. Then run `scripts\build-windows.bat`. It uses `cpuminer-opt-26.1-windows.zip` and `globalboost-25.0.0-win64-setup.exe` from the parent folder if they're there, and logs to `build-desktop.log`.

## Develop
```
python -m http.server -d ui 8765        # UI in any browser, with the built-in simulator
python tests/ui_test.py                 # 30 end-to-end UI checks + screenshots
cd crates/gbcore && cargo test          # parser / state machine / validation / addresses
npx tauri dev                           # the real app (needs vendor/ filled: scripts/fetch-vendor.ps1)
```

## Verification status
* ✅ `gbcore` passes all unit tests and clippy with `-D warnings`.
* ✅ The UI passes 30/30 browser tests: every view, send validation, the passphrase flow, and the full mining cycle (start → dispatch → mining → share → pause → resume → stop), plus the error, crash, solo-P2SH and static-animation cases.
* ✅ The Rust sources parse (rustfmt), and the JSON configs are valid.
* ⚠️ **The Tauri shell (`src-tauri`) has not been compiled yet.** crates.io was unreachable from the build sandbox. The first CI or local build is where any API mismatches will show up.

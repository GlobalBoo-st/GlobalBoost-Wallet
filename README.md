# GlobalBoost Desktop

A desktop wallet for GlobalBoost (BSTY) with a built-in CPU miner, built with **Tauri 2**: a Rust backend with a web UI in the system's WebView2. It replaces the Qt wallet's front-end. The official `globalboostd` 25.x node and wallet stay untouched underneath.

```
┌──────────── ui/ (HTML/CSS/JS, no build step) ────────────┐
│ Wallet: Overview · Send · Receive · Transactions · Book  │
│ Mining · Tools: Sign/Verify · PSBT · Debug console/peers │
│ System: Wallets · Node · Settings · Links                │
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
* **Safety:** the WebView can't reach the node or the shell directly. RPC from the pages is allow-listed; the Debug console (off by default) asks for confirmation before anything that reveals keys, spends or stops the node. The miner runs from an argv, never a shell. The wallet passphrase is used once per payment and never stored.
* **Building:** no Qt SDK or WSL needed. GitHub Actions produces the Windows installer, or you can build locally with Rust and Node.

## What's new in 0.2
* **Larger, adjustable text** (Settings → Display, 90–150 %), a BSTY / mBSTY / µBSTY unit, and a privacy mask (eye button or Ctrl+H).
* **Friendlier mining page:** a 4-step quick start, a plain-language line for every miner state, tooltips on every number, and an odds card (network hashrate, your share, expected time to a solo block).
* **Reward celebration:** when a block is solved or a mined/pool payout lands, a success overlay with confetti and a bell chime (volume and on/off in settings, *Test* button on the mining page). It notes that mined coins mature after 100 confirmations.
* **Links:** boostr.live, globalboo.st and the four explorers (XXplorer, GlobalBoost-Y explorer, Xplorer, eIquidus) in the sidebar, on the Links page and as explorer buttons on transactions and addresses.
* **Qt wallet parity:** see the table below. The brainstorm of 24 improvements is in [docs/IMPROVEMENTS.md](docs/IMPROVEMENTS.md).

### Qt wallet parity
| Qt wallet | Here |
|---|---|
| Overview (balances, recent tx) | Overview, with pending/immature explained |
| Send: multiple recipients, labels, subtract fee, fee target/custom fee, RBF, coin control, custom change, PSBT | Send (coin control and PSBT switch on in Settings → Wallet) |
| Receive: payment requests, QR, URI, request history | Receive |
| Transactions: filters, details, export CSV, bump fee, abandon, edit label | Transactions |
| Address book (sending/receiving), export | Address book |
| Sign / verify message | Tools → Sign / Verify |
| Load / sign / broadcast PSBT | Tools → PSBT |
| Debug window: information, console, network traffic, peers (ban/unban) | Tools → Debug |
| File: create/open/close/restore wallet, backup; encrypt, change passphrase, lock | System → Wallets |
| Options: main (startup, prune, dbcache, threads), wallet (coin control, PSBT, spend unconfirmed change), network (UPnP, NAT-PMP, listen, proxy, Tor), window (tray, minimize on close), display (unit, explorer URLs) | System → Settings |
| `globalboost:` URIs | Paste into Send |
| Tray icon, start on login, start minimized | Yes |

Not carried over: the Qt *Options → Reset to defaults* window layout (there's a Reset button instead), translations (English only for now), and `dumpwallet`-style key export outside the guarded console.

**Explorer note:** XXplorer was still syncing when this was written, so its transaction/address URL paths are unverified. Default links use eIquidus first; edit them in Settings → Display.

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
python tests/ui_test.py                 # 68 end-to-end UI checks + screenshots
node tests/qr_smoke.mjs                 # vendored QR encoder
cd crates/gbcore && cargo test          # parser / state machine / validation / addresses
npx tauri dev                           # the real app (needs vendor/ filled: scripts/fetch-vendor.ps1)
```

## Verification status
* ✅ `gbcore` passes all unit tests and clippy with `-D warnings`.
* ✅ The UI passes 68/68 browser tests (stable over repeated runs): every page, multi-recipient send with passphrase, QR payment requests, coin control, the PSBT flow, the guarded console, peers, wallets, settings, links, the privacy mask, celebrations with the chime, and the full mining cycle.
* ✅ The Tauri shell is built by CI on Windows; see the Actions tab for the latest run.
* ⚠️ Not yet tried by hand on a real Windows PC against a synced node.

## Third-party code
`ui/js/vendor/qrcode.js` is Kazuhiko Arase's QR Code Generator (MIT), converted to an ES module; licence in `ui/js/vendor/QRCODE-LICENSE.txt`.

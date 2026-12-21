# Windows warnings when installing GlobalBoost Wallet

**Expect a warning on Windows. It is a false flag, and here is how to get past it safely.**

When you download or open the GlobalBoost Wallet installer, Windows may warn you, and Windows Security may flag the optional miner. Neither means the wallet is harmful:

- **The installer isn't code-signed yet.** Windows shows "Unknown publisher", and Microsoft Defender SmartScreen warns about any new program that few people have downloaded yet.
- **Antivirus tools flag every crypto-mining program,** whatever it is, as "CoinMiner" or "potentially unwanted". The miner package is the official [cpuminer-opt](https://github.com/JayDDee/cpuminer-opt) release, checked by its SHA-256 fingerprint. It is a separate, optional download; the wallet installer has no miner inside.

The pictures below are illustrations. Your screens may look slightly different. The button to click is marked in orange.

## 1. "Windows protected your PC" (SmartScreen)

When you open the installer, click **More info**:

![SmartScreen: Windows protected your PC. Click More info.](windows-warning/windows-warning-1.png)

Check that the app is the `GlobalBoost_…_x64-setup.exe` you downloaded, then click **Run anyway**:

![SmartScreen after More info: App and Unknown publisher. Click Run anyway.](windows-warning/windows-warning-2.png)

## 2. The browser holds the download

Edge or Chrome may say the file "isn't commonly downloaded".
- **Edge:** open the ⋯ menu next to the file, choose **Keep**, then **Show more → Keep anyway**.
- **Chrome:** choose **Keep**.

![Browser: the installer isn't commonly downloaded. Keep, then Keep anyway.](windows-warning/windows-warning-3.png)

## 3. Windows Security quarantines the miner

If you install the optional miner package, Windows Security may remove cpuminer. To allow it:
1. Open **Windows Security → Virus & threat protection → Protection history**.
2. Pick the cpuminer entry.
3. Choose **Actions → Allow on device** (or **Restore**).

The app's Mining page explains this too.

![Windows Security protection history: Actions, Allow on device.](windows-warning/windows-warning-4.png)

## Only do this for the real file

- Download only from **[github.com/GlobalBoo-st/GlobalBoost-Wallet/releases](https://github.com/GlobalBoo-st/GlobalBoost-Wallet/releases)** or the download link on globalboo.st.
- **Check the fingerprint.** Each release lists `SHA256SUMS.txt` (from version 0.8.3). In PowerShell, run:

  ```powershell
  Get-FileHash .\GlobalBoost_0.8.3_x64-setup.exe
  ```

  The `Hash` it prints must match the line for that file in `SHA256SUMS.txt` (letter case doesn't matter).
- **Never click "Run anyway" on a "GlobalBoost" file sent to you** in a DM, a Telegram group or on another website. Scammers copy popular wallets.

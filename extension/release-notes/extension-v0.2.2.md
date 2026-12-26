Fixes creating a new wallet.

- Setting your password after writing down a new wallet's 12 words could fail with "Start again: the recovery words were cleared." Chrome stops an extension's background worker when it's idle, and the words were only kept there. The screen that shows you the words now passes them along itself. Restoring a wallet wasn't affected.
- A new automated test creates a wallet while Chrome stops the background worker, and checks that the saved words are the ones shown.

## Update

Download `GlobalBoost-Wallet-Extension-0.2.2.zip` below and unzip it over your extension folder. Then click the reload arrow on the extension's card in `chrome://extensions` (Brave: `brave://extensions`), and create your wallet again.

Checksum: `GlobalBoost-Wallet-Extension-0.2.2.zip.sha256`.

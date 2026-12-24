## GlobalBoost Wallet for Android 0.1.0

The first Android version of the GlobalBoost wallet: a light wallet that keeps your keys on your phone.

### What it does
- **Create a wallet** with 12 recovery words. The app checks three of them, then you set a password that unlocks it on this phone.
- **Balance and activity:** available BSTY, payments still confirming, and the value in USD.
- **Receive:** an address with a QR code, plus Copy, Share and **Use a new address**.
- **Send:** paste an address, enter an amount or tap **Max**, choose Economy, Normal or Fast, review the fee and total, then send.
- **Markets:** the BSTY price and exchanges.
- **Settings:** show your recovery words (password needed), lock now, choose the wallet server, remove the wallet.
- **Auto-lock** after 2 minutes in the background.

### How it works
- Your recovery words are stored encrypted with your password, and transactions are signed on the phone.
- The app reads balances and relays signed transactions through the BSTY Ordinals server (ordinals.globalboo.st), which never sees your keys.
- Wallets use standard Taproot (gb1p…) addresses with the BIP86 layout, the same as bsty-ord. The 12 words work in either.
- Coins that hold inscriptions are never spent as fees, even with **Max**.
- Activity is shown from the block where the wallet server started indexing. Your balance always includes everything.

### Install
Download the `.apk` below on your phone and open it. Android asks you to allow installs from your browser or file manager the first time.

Coming next: an inscriptions gallery with transfers, then inscribing.

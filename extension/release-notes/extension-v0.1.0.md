The first GlobalBoost Wallet for Chrome and Brave. Send and receive BSTY from your browser, and let GlobalBoost websites ask for payments that you approve one by one.

## What it does

- **Your wallet in the toolbar.** Create a wallet with 12 recovery words, or restore the one you use on Android. The same words give the same addresses and balance in both apps.
- **Send and receive BSTY.** Receive shows your address as a QR code. Send checks the address (it stops Bitcoin addresses and typos), shows the fee before you confirm, and offers Slow, Normal and Fast fees.
- **Inscriptions stay put.** Coins holding inscriptions or runes, and everything in the inscription vault, are never used to pay, even when you choose "Send all".
- **Locked by a password.** Your words are encrypted in the browser (AES-256-GCM, with the key made from your password by 600,000 rounds of PBKDF2) and never leave it. The wallet locks itself after 15 minutes; you can pick 5 minutes, 1 hour or never.
- **Websites can ask, never take.** Sites use `window.globalboost` to connect, read your main address and balance, and request a payment. Each one opens a GlobalBoost window where you see the site, the amount, the address and the fee, and choose Send or Reject. You can disconnect any site under More.

## Install on Chrome or Brave

1. Download `GlobalBoost-Wallet-Extension-0.1.0.zip` below and unzip it into a folder you'll keep (the browser loads it from there).
2. Open `chrome://extensions` (in Brave, `brave://extensions`).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the unzipped folder.
5. Pin GlobalBoost Wallet from the puzzle-piece menu so it sits in your toolbar.

To update later, unzip the new version over the same folder and click the reload arrow on the extension's card. Your wallet stays.

Chrome may show a note about developer-mode extensions when it starts. That's expected for extensions installed outside the Chrome Web Store.

## For website builders

```js
const gb = window.globalboost;               // also fires a "globalboost#initialized" event
const [address] = await gb.requestAccounts(); // asks the user to connect
const { confirmed, unconfirmed } = await gb.getBalance(); // in sats
const txid = await gb.sendBSTY('gb1p…', 25_000_000);      // 0.25 BSTY, the user approves it
gb.on('accountsChanged', (accounts) => { /* [] after a disconnect */ });
```

Errors carry codes: 4001 the user rejected, 4100 not connected, -32002 a request is already waiting, -32602 bad parameters.

## Checked before release

- The standard test vectors for BIP39, BIP32, BIP86, BIP340 and BIP341 signing all pass.
- A real Chromium with the extension loaded restores a wallet, sends, locks, and runs a test website through connect, balance, an approved payment and a rejected one.
- On a private GlobalBoost Core chain, the extension's wallet code derives the same addresses and balance as the Android wallet for the same words, sends BSTY, and sends everything while both vault inscriptions stay where they are.

Checksum: `GlobalBoost-Wallet-Extension-0.1.0.zip.sha256`.

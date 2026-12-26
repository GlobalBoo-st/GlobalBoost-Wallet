GlobalBoost Wallet for Chrome and Brave 0.2.0 brings the features of the leading Bitcoin ordinals wallets (UniSat, Xverse, Leather, OKX and Magic Eden) to BSTY.

## New

**Inscriptions**
- A gallery of every inscription in your wallet and vault, with previews and filters for images, text and BRC-20.
- Send an inscription to anyone. It keeps its own value, and the fee is paid from your BSTY.
- Inscribe text or a file (up to 389 KB) right from the extension. It lands in your vault. If the second of the two transactions doesn't go out, "Finish inscribing" completes it.
- Move stray inscriptions into the vault, and move plain BSTY that landed in the vault back to your wallet.

**Tokens**
- BRC-20 balances, available and ready to send. BSTY's `bst` ticker shows as BSTY.
- Send BRC-20 the UniSat way: inscribe a transfer for the amount, then send it once it confirms.
- Rune balances. Runes switch on at block 625,000.

**Accounts**
- Several accounts from the same 12 words. Account 1 is the same as your Android wallet.
- Add more wallets from other recovery words, or import a single private key (64 hex characters or WIF).
- Rename accounts and switch between them. Connected sites are told when you switch.

**Payments**
- Speed up a payment that's stuck, or cancel it and get your BSTY back. This uses a BIP125 replacement and works while it's waiting for a block.
- An address book: pick a contact when you send, and save new addresses after sending.
- Coins: see every output, and mark any coin "Don't spend".
- The value in US dollars, from Biconomy (or FreiExchange with Biconomy's BTC price). You can hide your balance with the eye button.
- Tap any transaction to see its details.

**Signing**
- Sign a message with your address (standard Bitcoin-style or BIP-322), and check signatures from anyone.
- Export an account's private key.

## For website builders

`window.globalboost` now follows UniSat's `window.unisat`, so sites built for UniSat need few changes:

| Method | Returns |
|---|---|
| `requestAccounts()`, `getAccounts()` | `[address]` |
| `getNetwork()` / `getChain()` | `"livenet"` / `{ enum: "GLOBALBOOST_MAINNET", name, network }` |
| `getPublicKey()` | 33-byte public key, hex |
| `getBalance()` | `{ confirmed, unconfirmed, total }` in sats |
| `getInscriptions(cursor, size)` | `{ total, list: [{ inscriptionId, inscriptionNumber, address, outputValue, content, preview, contentType, contentLength, timestamp, location, offset }] }` |
| `sendBitcoin(to, sats, { feeRate })` (also `sendBSTY`) | txid |
| `sendInscription(to, inscriptionId, { feeRate })` | `{ txid }` |
| `inscribeTransfer(ticker, amount)` | `{ inscriptionId, commitTxid, revealTxid }` |
| `signMessage(message, "ecdsa" \| "bip322-simple")` | base64 signature |
| `signPsbt(hex, { autoFinalized, toSignInputs })`, `signPsbts([hex], options)` | signed PSBT hex |
| `pushPsbt(hex)`, `pushTx({ rawtx })` | txid |

Events: `accountsChanged`, which also fires when the user switches account. Every request that sends, signs or inscribes opens a GlobalBoost window. The PSBT window shows the balance change and the fee, and says when you're signing coins that hold inscriptions or a marketplace-style listing (SINGLE|ANYONECANPAY).

Changed since 0.1.0: `getNetwork()` now returns `"livenet"` (it was `"mainnet"`), to match UniSat.

## Left out on purpose

- Lightning, Stacks and other layer 2s, swaps, staking and card purchases: BSTY doesn't have them.
- Ledger and Keystone: there's no BSTY app for those devices.
- Sending runes: runes aren't active until block 625,000.
- Legacy and SegWit receive addresses: the wallet stays Taproot-only so your words give the same addresses as on your phone. You can still send to any GlobalBoost address.

## Install or update

Download `GlobalBoost-Wallet-Extension-0.2.0.zip` below.
- **Updating from 0.1.0:** unzip it over the same folder, then click the reload arrow on the extension's card in `chrome://extensions` (Brave: `brave://extensions`). Your wallet stays. The first unlock moves it to the new multi-account format.
- **New install:** unzip it into a folder you'll keep. Open the extensions page, turn on **Developer mode**, click **Load unpacked**, choose the folder, then pin GlobalBoost Wallet.

## Checked before release

- The standard test vectors pass for BIP39, BIP32, BIP86, BIP340, BIP341 and BIP-322. Unit tests cover inscribing, PSBT signing, speed-up and cancel, coin locks and imported keys.
- A real Chromium with the extension loaded went through every screen against a stand-in server: restore, send, speed up, move to vault, inscribe, send an inscription, BRC-20 transfer, accounts, signing, coins and lock. A test website ran connect, public key, balance, inscriptions, payments, message signing, PSBT signing and broadcast, and sending an inscription.
- On a private GlobalBoost Core chain, the extension's code gave the same addresses and balance as the Android wallet. It also inscribed into the vault (the Android wallet sees the new inscription), had a sped-up payment accepted by the node, signed and broadcast a PSBT, and sent everything while all three vault inscriptions stayed put.

Checksum: `GlobalBoost-Wallet-Extension-0.2.0.zip.sha256`.

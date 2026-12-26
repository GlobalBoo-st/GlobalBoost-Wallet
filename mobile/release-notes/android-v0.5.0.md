## GlobalBoost Wallet for Android 0.5.0: the inscription vault

Leading Bitcoin Ordinals wallets keep collectibles apart from spending money, and now GlobalBoost Wallet does too.

### The inscription vault
- **Your inscriptions get their own vault.** It's a separate account made from the same 12 words, path `m/86'/0'/1'`, so your recovery phrase backs up both. The wallet never uses anything in the vault to pay for a payment or a fee, so an inscription can't be spent by mistake.
- **Receive → Inscriptions** shows your vault address, for inscriptions, BRC-20 and runes. Use **Receive → BSTY** for payments as before.
- **New inscriptions go straight to the vault.**
- **Already have inscriptions?** If any are still in your payment wallet, the Wallet and Inscriptions tabs say so. **Move to vault** moves them all in one transaction. Each keeps its postage, and the network fee comes from your BSTY.
- **BSTY sent to your vault by mistake** shows on the Wallet tab. **Move to wallet** makes it spendable again, and your inscriptions stay where they are.

### Gallery
- **Filters:** All, Images, Text, BRC-20 and Other, with counts.
- **Select several and transfer them in one transaction**, with one fee instead of one per inscription.
- **Hide spam.** Hidden inscriptions stay yours, under **Hidden**, and you can show them again any time.
- Each inscription shows where it's kept (vault or payment wallet).

### Safer transfers
- If an inscription shares an output with others, the wallet says so before you send, because those move together.
- Sending to an address that isn't `gb1p…` (taproot) shows a warning, since some wallets don't show inscriptions sent there.
- Transfers can now pick a recipient with **Paste**, **Scan** or **Contacts**.

### Good to know
- The vault is checked end to end on a real GlobalBoost Core test chain on every build: moving into the vault, transfers out of it, sending several at once, and moving BSTY back out.
- The desktop wallet doesn't show the vault account yet. If you restore your 12 words there, move inscriptions back first, or keep using the phone for them.

Signed with the same key as earlier versions, so it installs over them as an update.

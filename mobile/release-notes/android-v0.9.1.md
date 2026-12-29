Fixes found by our QA team in the Coins screen.

- **Coins set aside are now never spent, in any flow.** In 0.9.0 they could still be used as the fee for Move to vault, inscribing or sending an inscription. Now every payment and fee leaves them alone, including Send all.
- **Available balance** no longer counts coins set aside. Home shows how much is set aside, with a link to Coins.
- The Coins screen now sorts coins by the same rules as the wallet. Coins the index hasn't checked yet show "Not checked yet", and a brand-new inscription on its way to the vault shows "New, waiting to be indexed".
- Coins set aside are only forgotten once a fresh refresh shows they were spent.
- Tapping Move to vault twice no longer opens two sheets.
- The Coins screen has a Try again button if it can't load, and it needs the wallet unlocked.

## Update

Download `GlobalBoost-Wallet-Android-0.9.1.apk` below and install it over your current app. Your wallet stays as it is.

Checksum: `GlobalBoost-Wallet-Android-0.9.1.apk.sha256`.

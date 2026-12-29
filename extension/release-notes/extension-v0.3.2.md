# GlobalBoost browser extension 0.3.2

Fixes found by our QA team in the Coins screen:

- Coins are sorted by the same rule the wallet uses to pay. Coins the index hasn't checked yet show "Not checked yet" and aren't counted as spendable. A brand-new inscription on its way to the vault shows "New, waiting to be indexed".
- The "With inscriptions or runes" total no longer includes plain BSTY in the vault.
- If "Don't spend" fails (for example because the wallet locked itself), you now see why.
- The screen refreshes after you change a coin.
- Coins marked "Don't spend" are forgotten once they've been spent.

## Install or update
Download `GlobalBoost-Wallet-Extension-0.3.2.zip` from this release and unzip it. In Chrome or Brave, open the extensions page, turn on Developer mode, then either click Reload on the existing GlobalBoost card or click Load unpacked and choose the unzipped folder.

Security and reliability fixes from a QA and design review of the extension. Please update.

## Security

- **Signatures that would let someone else redirect your coins are now refused.** A website could ask the wallet to sign a PSBT with a "sign anything" signature type (SIGHASH_NONE). Anyone holding that signature could change where the coin goes, and the approval window wrongly called it safe. The wallet now signs only types that lock in the outputs: the default, ALL, ALL|ANYONECANPAY, and SINGLE|ANYONECANPAY (marketplace listings). The same applies when the type comes from the site's `toSignInputs` options.
- **The transaction approval now shows exactly what gets signed.** The screen and the signer use one plan. It covers which inputs you sign, script-path signing, `toSignInputs`, and the signature type on each input. Inputs that aren't yours, or problems, are reported before you click Sign.
- **Coins whose contents can't be confirmed are flagged** before you sign them.
- **A previous transaction that doesn't match the coin it claims to describe is refused**, so a site can't show a false amount.
- **Each approval is tied to the account it showed.** If you switch account before approving, the window asks you to switch back. Every approval names the account that pays.
- **Clicking Send several times sends only once.**
- **Messages to sign show hidden characters**, such as direction-changing Unicode marks. You must scroll to the end of a long message before you can sign it.

## Reliability

- **Website requests survive Chrome putting the background to sleep.** Pending approvals are kept in session storage and answered straight to the website's tab. A slow approval no longer ends in "Reload the page".
- **Errors after you approve reach the website as errors**, not as "user rejected". Bad addresses are refused before any window opens.
- **A site that keeps polling a locked wallet no longer opens window after window.** After you close one unlock window, it gets a "wallet is locked" answer for a minute.
- Locking and unlocking now tell connected sites, as UniSat does.
- The Tokens tab no longer shows the previous account's balances after switching account.
- **Amounts with a comma, like "1,5", are refused** instead of being read as 15. Use a dot for decimals.
- **New recovery words stay the same if the popup closes** before the wallet is created.
- Coins marked "Don't spend" no longer count as available to send. The wallet shows them separately.
- Hide balance also hides amounts in transaction details and on Send.
- An open popup notices when the wallet auto-locks.
- Small fixes: going back to the default server works even when it's briefly offline, wrong server addresses get a clear message, and a failed "Move to vault" can be retried.

## Design

- All text fields share one style, and control borders are easier to see.
- Large balances stay on one line.
- Long names and amounts truncate cleanly.
- Send, Receive, Inscribe and other drill-in screens hide the tab bar, so their buttons are never covered.
- Sheets take keyboard focus, and Escape and Tab work in them.
- A wrong password shows inside the sheet.
- "Send all" shows what it will send.
- Errors sit under their field, and the field turns red.
- Other small fixes: a styled file picker, a preview of the inscription a website asks you to send, fee speed first in approval windows, and a clearer gallery and checkbox.

## Update

Download `GlobalBoost-Wallet-Extension-0.2.3.zip` below and unzip it over your extension folder. Then click the reload arrow on its card in `chrome://extensions` (Brave: `brave://extensions`). Reload any open website tabs that use the wallet.

Checksum: `GlobalBoost-Wallet-Extension-0.2.3.zip.sha256`.

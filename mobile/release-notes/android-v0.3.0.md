## GlobalBoost Wallet for Android 0.3.0: inscribe from your phone

### New: Inscribe
Tap **＋ Inscribe** on the Inscriptions tab.

1. **Choose** a file (images get a preview) or type text, up to 389 KB. A BRC-20 deploy, mint or transfer is just text, like `{"p":"brc-20","op":"mint","tick":"bst","amt":"1000"}`.
2. **Pick a fee:** Economy, Normal or Fast.
3. **Review the exact cost:** network fees, the 0.0001 BSTY postage that stays with the inscription, and the total. Then confirm that inscriptions are permanent and public.
4. **Done:** the inscription goes to your own wallet and appears in the gallery and on BSTY Ordinals after the next block.

### How it works
- The phone builds and signs both inscription transactions itself (commit and reveal), the same way bsty-ord does. The server only relays them.
- The key that unlocks the reveal comes from your 12 recovery words, so an unfinished inscription can always be completed.
- If the first transaction goes out but the second doesn't, the Inscriptions tab shows **Finish inscribing**. Your BSTY stays safe until it does.
- Tested end to end against a real GlobalBoost Core node: a BRC-20 deploy made on the phone was picked up by the indexer as a token, and an image inscription arrived intact.

Also includes everything from 0.2.0 (gallery and transfers) and 0.1.0 (core wallet).

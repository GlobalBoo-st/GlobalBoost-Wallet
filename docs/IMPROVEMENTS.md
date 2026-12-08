# 24 wallet improvements (design review, v0.2)

A design pass from four angles: a newcomer who just wants to mine, a holder who sends and receives, a power user coming from the Qt wallet, and someone checking it is safe. ✅ = built in 0.2, 🔜 = proposed next.

## Readability and comfort
1. ✅ **Larger text everywhere**, plus a text-size slider (90–150 %) in Settings → Display.
2. ✅ **Privacy mask**: eye button or Ctrl+H hides every amount, for screen sharing and streams.
3. ✅ **Units**: BSTY, mBSTY or µBSTY, applied to every amount.
4. ✅ **Keyboard shortcuts**: Alt+1…5 for the main pages, Ctrl+H for privacy, Esc/Enter in dialogs.
5. 🔜 **Light theme and high-contrast theme** for daytime use and low vision.
6. 🔜 **Translations**, starting with the languages the community uses most.

## Mining that explains itself
7. ✅ **Quick start in four steps** (address → pool or solo → threads → Start); it disappears once shares come in.
8. ✅ **Plain-language status line** for every miner state, and a tooltip on every number.
9. ✅ **Odds card**: network hashrate, your share of it and the expected time to a solo block.
10. ✅ **Reward celebration**: success overlay, confetti and a bell chime when a block is solved or a mined or pool payout arrives, with a note about the 100-confirmation maturity.
11. 🔜 **Mining schedules and profiles** (for example, only at night, only on AC power, "quiet" with fewer threads).
12. 🔜 **Temperature and throttle guard**: pause automatically if the CPU gets too hot or the PC is in use.
13. 🔜 **Earnings history chart**: mined rewards per day, with immature versus mature.

## Sending and receiving
14. ✅ **Several recipients in one payment**, with labels and "subtract fee".
15. ✅ **Fee control**: confirmation target or custom sat/vB, live fee estimate, Replace-By-Fee on by default, bump fee later.
16. ✅ **Payment requests with QR codes** and `globalboost:` links, saved in a request history.
17. ✅ **Address book** for sending and receiving, with CSV export and one-click Send.
18. ✅ **Review screen** before every payment, with the total including fee.
19. 🔜 **Fiat value** next to balances (opt-in, with a price source you choose).
20. 🔜 **Scan a QR code** with the webcam to fill in Send.

## Power users (Qt parity)
21. ✅ **Coin control, custom change address and PSBT** (create, inspect, sign, finalize, broadcast; file load/save).
22. ✅ **Debug tools**: node information, an RPC console that asks before dangerous commands, network traffic and peers with ban/unban.
23. ✅ **Wallet management**: create (encrypted, watch-only, blank, external signer), open/close, restore, backup, encrypt, change passphrase, lock, rescan.

## Safety and peace of mind
24. 🔜 **Backup reminder and restore test**: nudge after the first receive or reward if no backup has been made, and offer to verify a backup file opens.

Also built because they fit naturally: tray icon with minimize-to-tray and close-to-tray, start on login (optionally minimized), first-run onboarding, sync ETA and lock state in the status bar, and links to boostr.live, globalboo.st and the four explorers in the sidebar.

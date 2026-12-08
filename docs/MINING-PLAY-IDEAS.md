# Making the miner educational, fun and amazing to watch (design review, v0.3)

✅ = built in 0.3, 🔜 = proposed.

## Learn by watching
1. ✅ **Hash lab.** A live sample of nonces and hashes, with the leading zeros lit up green. Real shares (purple) and blocks (gold) drop into the stream the moment they happen. It's labelled as an illustration and says how many real hashes each line stands for.
2. ✅ **Live chain.** The newest blocks slide in as your node accepts them, each showing its height, transaction count and age. A block your miner solved glows purple.
3. ✅ **"Did you know?" cards.** Ten short, accurate facts (hashes as fingerprints, 16× per zero, yescrypt, difficulty, maturity…), rotating every 20 seconds.
4. ✅ **Plain-language status hero.** Each miner state explains itself over the circuit-board artwork.
5. 🔜 **"Find a hash yourself."** Type a sentence, hash it, then change one letter and watch the hash change completely. Next, try nonces by hand until one starts with "0".
6. 🔜 **Difficulty slider sandbox.** Choose 1–6 leading zeros and see how long a simulated CPU takes, which makes "16× per zero" tangible.
7. 🔜 **Guided first-run tour.** Spotlight the pool, address, threads and Start controls in turn, ending with the first share.
8. 🔜 **Block anatomy explorer.** Click a block in the live chain to see its header fields (previous hash, time, nonce, difficulty), each with a short explanation.

## Play and progress
9. ✅ **Achievements.** Eight badges with progress bars: first share, 100 and 1,000 shares, 1 h and 24 h mined, a billion hashes, first block, and reading the guide. An unlock shows a popup and a soft chime, and achievements survive a settings reset.
10. ✅ **Lifetime totals.** Total shares, blocks, time mined and hashes computed.
11. ✅ **Reward celebration.** Confetti and a bell for blocks and payouts (0.2).
12. 🔜 **Daily streaks.** Count days in a row with at least one share, with a gentle reminder that is easy to turn off.
13. 🔜 **Personal records.** Best session hashrate, longest session and most shares in an hour, each with a "new record!" flash.
14. 🔜 **Seasonal stage themes.** Unlockable colour schemes for the mining stage, earned through achievements.
15. 🔜 **Team or pool leaderboard.** Opt-in, using public pool statistics only, never the user's wallet.

## Amazing to watch
16. ✅ **Live price ticker in the title bar.** It flashes green or red as the price moves.
17. 🔜 **Fullscreen "screensaver" mode.** The stage, hash lab and chain feed fill the screen with large type, for a second monitor or a stream.
18. 🔜 **Thread lanes.** One lane per CPU thread on the stage, each pulsing at that thread's hashrate (cpuminer reports per-thread rates with `-D`).
19. 🔜 **Network globe.** Peers shown as glowing points, using the country from each peer's IP (needs an offline GeoIP table, so no lookups).
20. 🔜 **Hashrate and temperature chart.** The last hour, with pauses and shares marked.
21. 🔜 **Sound design.** Optional soft tones for shares, scaled to share difficulty, plus quiet hours.
22. 🔜 **OBS overlay.** A small transparent always-on-top window with hashrate, shares and price, for streamers.
23. 🔜 **Earnings estimator.** Hashrate × network share × reward × price gives a rough BSTY and USD per day, clearly marked as an estimate.
24. 🔜 **Block-found replay.** After a solved block, replay the last minute of the stage as a short clip the user can save.

Fixes Chain stats and Network not loading.

- If your wallet server can't provide network stats (it's down, unreachable, or an older version), the app now gets them straight from the public GlobalBoost explorer: xplorer.globalboo.st, the API behind XXplorer, with explorer.globalboo.st as a backup.
- From the explorer you get the block height, hash rate, difficulty, supply, a hash rate chart estimated from difficulty, the block reward, the last day's activity, the latest blocks, the rich-list breakdown and the software versions on the network. Market numbers still come from the wallet's price feed.
- When your wallet server works but is an older version, the explorer fills in whatever it's missing.
- The screen says where the numbers came from, and if a refresh fails it tells you and keeps the last numbers it had.
- The few stats only a full node can provide (the halving schedule, your server's peers and its node details) show a dash until your server shares stats again.

## Update

Download `GlobalBoost-Wallet-Android-0.8.1.apk` below and install it over your current app. Your wallet stays as it is.

Checksum: `GlobalBoost-Wallet-Android-0.8.1.apk.sha256`.

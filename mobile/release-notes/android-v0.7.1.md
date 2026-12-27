Fixes the border spark not showing on some phones.

- The spark was hidden, with no explanation, on phones where animations are turned off. That includes the "Remove animations" accessibility setting, some battery saver modes, and animation scale 0 in developer options. Android tells the app to reduce motion in all of these cases.
- When animations are off, More > Appearance now says so, and a new switch, "Show it while animations are off", brings the spark back.
- An automated test now runs the app on an Android emulator and checks that the spark is drawn at the screen's edges, both normally and with that switch on.

## Update

Download `GlobalBoost-Wallet-Android-0.7.1.apk` below and install it over your current app. Your wallet stays as it is.

Checksum: `GlobalBoost-Wallet-Android-0.7.1.apk.sha256`.

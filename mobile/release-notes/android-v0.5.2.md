Fixes the app closing when you tap Scan.

- Opening the QR scanner (on Send, Transfer inscription or Contacts) made the app close straight away. The release build's code shrinker had removed parts of Google's barcode reader that it loads by name, so it crashed as soon as the camera started. Those parts are now kept, and scanning works again.
- An automated test now runs this build on an Android emulator. It opens the scanner, cancels it, and fails the build if the app crashes.

## Update

Download `GlobalBoost-Wallet-Android-0.5.2.apk` below and install it over your current app. Your wallet stays as it is.

Checksum: `GlobalBoost-Wallet-Android-0.5.2.apk.sha256`.

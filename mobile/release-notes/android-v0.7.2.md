Fixes the border spark not showing on Android.

- On many Android phones the spark was there but almost invisible. Its light and trail were sized in a way that older Android web views don't support, so they shrank to faint specks a pixel or two long. The app now measures the edge of your screen and sizes the light in pixels, so it looks the same on every phone.
- Also in 0.7.1: when animations are turned off on your phone (Remove animations, some battery savers, or developer settings), More > Appearance says so, and the "Show it while animations are off" switch brings the spark back.
- The automated emulator test now checks that the spark's colors actually show at the screen's edges.

## Update

Download `GlobalBoost-Wallet-Android-0.7.2.apk` below and install it over your current app. Your wallet stays as it is.

Checksum: `GlobalBoost-Wallet-Android-0.7.2.apk.sha256`.

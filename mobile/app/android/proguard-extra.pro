# Added to the generated app/proguard-rules.pro by CI (after `tauri android init`).
# The QR scanner (tauri-plugin-barcode-scanner) uses ML Kit and CameraX, which find parts of
# themselves by reflection. R8 renamed or removed them in release builds, and the app crashed
# with a NullPointerException as soon as the camera opened. Keep them whole.
-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_barcode.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_barcode_bundled.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_common.** { *; }
-keep class com.google.android.gms.internal.mlkit_common.** { *; }
-keep class com.google.android.gms.vision.** { *; }
-keep class com.google.firebase.components.** { *; }
-keep class * implements com.google.firebase.components.ComponentRegistrar { *; }
-keep class androidx.camera.** { *; }
-keep class app.tauri.barcodescanner.** { *; }
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

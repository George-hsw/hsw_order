# Keep rules for release builds (R8).
# Add rules for reflection-based SDKs and serializers you actually ship.
# Documentation: https://developer.android.com/build/shrink-code

# Kotlin metadata used by reflection-based libraries.
-keepattributes *Annotation*, InnerClasses, Signature

# Keep line numbers for readable crash reports, hide the original source file.
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile

# Strip verbose Android logging in release.
-assumenosideeffects class android.util.Log {
    public static *** d(...);
    public static *** v(...);
}

# pdfbox-android can decode JPEG 2000 images with an optional library we do not ship; procedures read as text only.
-dontwarn com.gemalto.jp2.**

# WorkManager (George's reminders) creates its Room database by reflection through the no-argument constructor.
-keep class * extends androidx.room.RoomDatabase { <init>(); }

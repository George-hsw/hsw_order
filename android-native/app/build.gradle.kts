import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
    alias(libs.plugins.kotlin.serialization)
}

// Push (Firebase Cloud Messaging): the google-services plugin needs app/google-services.json, so it is applied only when that file is there.
// Without it the app builds the same and push stays off (NoPush).
if (file("google-services.json").exists()) apply(plugin = "com.google.gms.google-services")

// The Supabase URL and public (anon) key come from local.properties or the environment, never from source.
val localProps = Properties().apply { rootProject.file("local.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) } }
fun setting(name: String) = localProps.getProperty(name) ?: System.getenv(name) ?: ""

// The release key lives outside the repo. keystore.properties is found through HSW_KEYSTORE_PROPERTIES (or local.properties' entry of
// that name), else HSW_ORDERS_SIGNING/keystore.properties beside the repo (one or two folders up, as the app sits in android-native/).
// Without it, a release build is left unsigned.
val keystoreFile = setting("HSW_KEYSTORE_PROPERTIES").ifEmpty {
    listOf("${rootDir}/../HSW_ORDERS_SIGNING", "${rootDir}/../../HSW_ORDERS_SIGNING").map { "$it/keystore.properties" }
        .firstOrNull { file(it).exists() } ?: ""
}.takeIf { it.isNotEmpty() }?.let { file(it) } // none found (as on CI): no file, and the release build is left unsigned
val keystoreProps = Properties().apply { keystoreFile?.takeIf { it.isFile }?.inputStream()?.use { load(it) } }


android {
    namespace = "au.com.hsw.orders"
    compileSdk = libs.versions.compileSdk.get().toInt()

    defaultConfig {
        applicationId = "au.com.hswadmin.app"
        minSdk = libs.versions.minSdk.get().toInt()
        targetSdk = libs.versions.targetSdk.get().toInt()
        versionCode = 17
        versionName = "0.1.16"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables { useSupportLibrary = true }
        buildConfigField("String", "SUPABASE_URL", "\"${setting("SUPABASE_URL")}\"")
        buildConfigField("String", "SUPABASE_ANON_KEY", "\"${setting("SUPABASE_ANON_KEY")}\"")
    }

    signingConfigs {
        if (keystoreProps.getProperty("storeFile") != null) create("release") {
            storeFile = file(keystoreProps.getProperty("storeFile"))
            storePassword = keystoreProps.getProperty("storePassword")
            keyAlias = keystoreProps.getProperty("keyAlias")
            keyPassword = keystoreProps.getProperty("keyPassword")
        }
    }

    buildTypes {
        release {
            signingConfig = signingConfigs.findByName("release")
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    testOptions {
        // Screenshot tests (Roborazzi on Robolectric) draw the real resources: the font, the wordmark.
        unitTests.isIncludeAndroidResources = true
        unitTests.all { test ->
            // -Proborazzi.record=true writes the reference images in app/src/test/screenshots; -Proborazzi.verify=true compares against them.
            listOf("record", "verify", "compare").forEach { mode ->
                providers.gradleProperty("roborazzi.$mode").orNull?.let { test.systemProperty("roborazzi.test.$mode", it) }
            }
            test.maxHeapSize = "2g"
        }
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

// jvmTarget follows compileOptions.targetCompatibility, so it is not repeated here.


dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.core.splashscreen) // the launch screen: the "h" drawn in while the session is checked
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    // The icon set is frozen at 1.7.8 but the Compose BOM still manages it; two icons
    // from core (Home, Settings) are all the shell needs.
    implementation(libs.androidx.material.icons.core)
    implementation(libs.androidx.navigation.compose)

    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
    implementation(libs.androidx.hilt.lifecycle.viewmodel.compose)

    implementation(platform(libs.supabase.bom))
    implementation(libs.supabase.auth)
    implementation(libs.supabase.postgrest)
    implementation(libs.supabase.realtime)
    implementation(libs.ktor.client.okhttp)
    implementation(libs.kotlinx.serialization.json)
    // The in-app barcode scanner; the bundled model, so a first scan works without a download
    implementation(libs.androidx.camera.camera2)
    implementation(libs.androidx.camera.view)
    implementation(libs.androidx.camera.mlkit)
    implementation(libs.mlkit.barcode.scanning)
    implementation(libs.androidx.work.runtime.ktx) // George's reminders, shown as notifications when they fall due
    implementation(libs.play.services.mlkit.text.recognition) // reads item codes off a label photo on the phone (the web uses tesseract)
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging) // push; inert until google-services.json is added
    implementation(libs.pdfbox.android) // reads the text of a PDF procedure on the phone (the web uses pdf.js)


    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.ktor.client.mock) // a fake ai-chat server for George's tests
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation(libs.androidx.ui.test.junit4) // screenshot tests of the shell (ShellScreenshotTest)
    testImplementation(libs.robolectric)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)


    debugImplementation(libs.androidx.ui.tooling)
    debugImplementation(libs.androidx.ui.test.manifest)
}

// The Android app "Sleutel client" (DESIGN device-control §6.5). Its decisions are the core module's; this module is the
// Android layer that hands the core what the phone finds and does what the core decided. Sideloaded from the release,
// never on Google Play (§6.5), so it carries no Google services.
plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The client version: a release's (SLEUTEL_VERSION, the tag's x.y.z, which clients/build.sh passes), else the one the
// checkout carries (clients/VERSION), "none" before the first release.
val clientVersion = (System.getenv("SLEUTEL_VERSION")?.takeIf { it.isNotBlank() } ?: rootDir.resolve("../VERSION").readText().trim())
    .let { if (it == "none") "0.0.0" else it }

// Android orders an app's versions by versionCode and installs an APK over the app only when its code is higher: with
// major*10000 + minor*100 + patch, a minor or patch above 99 would give a newer version a lower or equal code, and a code
// above 2100000000 is none Android takes. So such a version is no build at all (clients/build.sh refuses it too).
val versionParts = clientVersion.split(".").map { it.toIntOrNull() ?: -1 }
require(versionParts.size == 3 && versionParts.all { it >= 0 } && versionParts[1] <= 99 && versionParts[2] <= 99 && versionParts[0] <= 209999) {
    "The Android app of version $clientVersion cannot be ordered by Android, whose versionCode is major*10000 + minor*100 + patch: " +
        "a minor and a patch of at most 99 and a major of at most 209999 keep every newer version installable over the app"
}

android {
    namespace = "io.github.ivenge.sleutel"
    compileSdk = 36
    defaultConfig {
        // One name on every platform: the same reverse-domain name as the Linux app id (open question 3).
        applicationId = "io.github.ivenge.sleutel"
        minSdk = 30 // Android 11: the accessibility service's takeScreenshot
        targetSdk = 36
        versionName = clientVersion
        versionCode = versionParts.let { (a, b, c) -> a * 10000 + b * 100 + c }.coerceAtLeast(1)
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }
    buildTypes {
        release {
            // Not shrunk: the APK is what the source says, and two builds of one checkout are the same (clients/build.sh).
            isMinifyEnabled = false
            // Signed after the build with apksigner (clients/build.sh): with a key made for the build and thrown away,
            // or with the owner's release key where the owner keeps it, never one in the repository.
            signingConfig = null
            vcsInfo { include = false }
        }
    }
    // The blob Google Play reads is not for a sideloaded app, and it would differ from build to build.
    dependenciesInfo { includeInApk = false; includeInBundle = false }
    lint {
        abortOnError = true
        checkDependencies = true
    }
}

kotlin { jvmToolchain(21) }

dependencies {
    implementation(project(":core"))
    testImplementation("junit:junit:4.13.2")
}

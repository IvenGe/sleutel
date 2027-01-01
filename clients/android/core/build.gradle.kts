// The core of the Android client: every decision of the app in plain Kotlin on the JVM, with no android.* class on its
// classpath at all, so that a JVM test here runs exactly the code the phone runs (DESIGN device-control §8). The shared
// lists of clients/protocol are its resources as they are, not copies, and its tests read clients/protocol/vectors
// from the repository at test time, so a list or a vector that changes is tested at once.
plugins {
    id("org.jetbrains.kotlin.jvm")
    id("com.android.lint")
}

val protocol = rootDir.resolve("../protocol")

kotlin { jvmToolchain(21) }

sourceSets {
    main {
        resources {
            srcDir(protocol)
            include("risk.json", "runs-anything.json", "redact.json", "terminals.json", "files-deny.json")
        }
    }
}

// The release key's public half, read at build time from the one place every client's is written,
// clients/desktop/internal/proto/releasekey.go (DESIGN device-control §6.6, P12): the app holds the very string the
// desktop clients hold, and a build whose file has no one line `const ReleaseKey = "…"` stops here (UpdateTest reads the
// file again and compares).
val releaseKeyGo = rootDir.resolve("../desktop/internal/proto/releasekey.go")
val releaseKeySource = tasks.register("releaseKeySource") {
    val out = layout.buildDirectory.dir("generated/releasekey/kotlin")
    inputs.file(releaseKeyGo).withPropertyName("releaseKey").withPathSensitivity(PathSensitivity.RELATIVE)
    outputs.dir(out)
    doLast {
        val key = releaseKeyGo.readLines().filter { it.startsWith("const ReleaseKey = ") }.singleOrNull()
            ?.let { Regex("^const ReleaseKey = \"([A-Za-z0-9+/=]*)\"$").matchEntire(it)?.groupValues?.get(1) }
            ?: throw GradleException("$releaseKeyGo holds no one line const ReleaseKey = \"…\"")
        val f = out.get().file("io/github/ivenge/sleutel/core/ReleaseKey.kt").asFile
        f.parentFile.mkdirs()
        f.writeText(
            "// Written by the build from clients/desktop/internal/proto/releasekey.go (core/build.gradle.kts): the release key's\n" +
                "// public half, the same string in every client. Never edited by hand, never in the repository.\n" +
                "package io.github.ivenge.sleutel.core\n\n" +
                "/** The public half of the project's client release key (Ed25519, base64); empty until the owner makes it. */\n" +
                "object ReleaseKey { const val KEY = \"$key\" }\n",
        )
    }
}
kotlin.sourceSets["main"].kotlin.srcDir(releaseKeySource)

dependencies {
    testImplementation("junit:junit:4.13.2")
}

lint {
    warningsAsErrors = false
    abortOnError = true
    // TrulyRandom warns of SecureRandom on Android 4.3 and older, whose seeding was weak; the app needs Android 11
    // (minSdk 30), which seeds it from the kernel. An @Suppress on the field does not reach this check.
    disable += "TrulyRandom"
}

tasks.test {
    // The vectors are read where they are, in the repository: a test run sees every change to them.
    systemProperty("sleutel.protocol", protocol.absolutePath)
    inputs.dir(protocol).withPropertyName("protocol").withPathSensitivity(PathSensitivity.RELATIVE)
    testLogging { events("failed"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}

// The classpath of the core with its tests, for test/client/android-proto.test.js: that test runs ProtoCheck (a test
// source, never in the APK) with java against a real API, so the server that reads the phone's protocol checks it.
tasks.register("protoCheckClasspath") {
    dependsOn("testClasses")
    val cp = sourceSets["test"].runtimeClasspath
    doLast { println("CLASSPATH=" + cp.asPath) }
}

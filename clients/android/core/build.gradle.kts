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

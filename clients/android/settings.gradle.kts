// The Sleutel client for Android (DESIGN device-control §6.5): the app, and the pure core every decision lives in.
// Maven Central is read through Google's mirror first: the plain host answers 429 Too Many Requests under load.
pluginManagement { repositories { google(); maven("https://maven-central.storage-download.googleapis.com/maven2/"); mavenCentral(); gradlePluginPortal() } }
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories { google(); maven("https://maven-central.storage-download.googleapis.com/maven2/"); mavenCentral() }
}
rootProject.name = "sleutel-android"
include(":core", ":app")

// Lets the plugin build on its own (for example `gradle assembleDebug` in CI).
// Inside an app, the app's Gradle project includes this module instead.
// `.tauri/tauri-api` is copied here by the plugin's build script when cargo
// builds it for Android.
pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
    plugins {
        id("com.android.library") version "8.11.2"
        id("org.jetbrains.kotlin.android") version "2.1.21"
    }
}

dependencyResolutionManagement {
    repositories {
        google()
        mavenCentral()
    }
}

rootProject.name = "tauri-plugin-webbridge"
include(":tauri-android")
project(":tauri-android").projectDir = file(".tauri/tauri-api")

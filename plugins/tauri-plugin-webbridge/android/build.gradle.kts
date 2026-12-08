import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dev.niessen.webbridge"
    compileSdk = 36

    defaultConfig {
        // WebMessageListener and profiles are feature-detected at runtime.
        minSdk = 24
        consumerProguardFiles("consumer-rules.pro")
    }

    lint {
        // Plugin and dependency versions are decided by the app's Gradle
        // project that includes this module, not here.
        disable += setOf("AndroidGradlePluginVersion", "NewerVersionAvailable", "GradleDependency")
        warningsAsErrors = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.19.1")
    implementation("androidx.webkit:webkit:1.18.0")
    implementation(project(":tauri-android"))
}

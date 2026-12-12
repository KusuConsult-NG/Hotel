plugins {
    id("com.android.application") version "8.7.3"
    id("org.jetbrains.kotlin.android") version "2.0.21"
}

android {
    namespace = "com.smarthoteltv.kiosk"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.smarthoteltv.kiosk"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    buildFeatures {
        buildConfig = true
    }

    // The kiosk loads exactly one server (AUD-041). Pass it at build time:
    //   ./gradlew assembleRelease -PkioskServerUrl=https://tv.example-hotel.com
    // Debug builds default to the Android emulator's host loopback.
    val kioskServerUrl = (project.findProperty("kioskServerUrl") as String?)?.trimEnd('/')

    buildTypes {
        debug {
            buildConfigField("String", "KIOSK_SERVER_URL", "\"${kioskServerUrl ?: "http://10.0.2.2:3001"}\"")
        }
        release {
            // Checked in preReleaseBuild below, so debug builds configure without it.
            buildConfigField("String", "KIOSK_SERVER_URL", "\"${kioskServerUrl ?: ""}\"")
            isMinifyEnabled = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt")
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}

// Release APKs must point at an HTTPS server (AUD-041).
tasks.configureEach {
    if (name == "preReleaseBuild") {
        doFirst {
            val url = (project.findProperty("kioskServerUrl") as String?)
                ?: throw GradleException("Release builds need -PkioskServerUrl=https://<your server>")
            if (!url.startsWith("https://")) {
                throw GradleException("kioskServerUrl must use https:// for release builds (got $url)")
            }
        }
    }
}

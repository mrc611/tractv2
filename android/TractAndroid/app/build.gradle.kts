plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "su.tract611.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "su.tract611.app"
        minSdk = 26
        targetSdk = 33
        versionCode = 2
        versionName = "1.0.1"

        buildConfigField("String", "BASE_URL", "\"https://tract.611.su\"")
        // Адрес манифеста обновлений. Можно отдавать статикой из public/ или из API.
        buildConfigField("String", "UPDATE_URL", "\"https://tract.611.su/api/android/latest\"")
        buildConfigField("String", "UPDATE_URL_FALLBACK", "\"https://tract.611.su/android/latest.json\"")
    }

    signingConfigs {
        create("release") {
            val store = System.getenv("TRACT_KEYSTORE")
            if (store != null && store.isNotBlank()) {
                storeFile = file(store)
                storePassword = System.getenv("TRACT_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("TRACT_KEY_ALIAS") ?: "tract"
                keyPassword = System.getenv("TRACT_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Без своего ключа подписываем отладочным, чтобы APK ставился и обновлялся.
            signingConfig = if (System.getenv("TRACT_KEYSTORE") != null)
                signingConfigs.getByName("release")
            else
                signingConfigs.getByName("debug")
        }
        debug {
            applicationIdSuffix = ""
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        resources {
            excludes += setOf("META-INF/*.kotlin_module")
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.11.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.4")
}

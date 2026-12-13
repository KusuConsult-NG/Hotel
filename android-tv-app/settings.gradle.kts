pluginManagement {
    repositories {
        google()
        // Google's official mirror of Maven Central, tried first: CI runners get HTTP 429
        // from repo.maven.apache.org (the plugin portal redirects there too).
        maven("https://maven-central.storage-download.googleapis.com/maven2/")
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        // Google's official mirror of Maven Central, tried first: CI runners get HTTP 429
        // from repo.maven.apache.org (the plugin portal redirects there too).
        maven("https://maven-central.storage-download.googleapis.com/maven2/")
        mavenCentral()
    }
}
rootProject.name = "SmartHotelTvKiosk"
include(":app")

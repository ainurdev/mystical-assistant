// The Kotlin core and its checks on a plain JVM: no Android SDK, emulator or app shell.
// The app's own build compiles the same files through ../../android.
plugins { kotlin("jvm") version "2.2.0" }

repositories { mavenCentral() }

kotlin { jvmToolchain(17) }

sourceSets {
  main { kotlin.srcDir("../../android/src/main/java/expo/modules/nodelink/core") }
  test { kotlin.srcDir("../../android/src/test/java") }
}

dependencies {
  implementation("org.json:json:20240303")
  implementation("com.squareup.okhttp3:okhttp:4.9.2")
  testImplementation("junit:junit:4.13.2")
}

// Written outside the module, so the app never packages it.
layout.buildDirectory = file(System.getenv("NODE_LINK_BUILD") ?: "build")

tasks.test {
  testLogging { events("passed", "failed", "skipped"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
  outputs.upToDateWhen { false }
}

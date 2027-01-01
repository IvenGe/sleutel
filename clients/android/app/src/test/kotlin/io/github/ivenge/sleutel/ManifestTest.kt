// Checks of the Android layer that need no phone (DESIGN device-control §2.8, §6.5): the manifest asks for the permissions
// the design names and no more, only the launcher screen is open to other apps, nothing shows over the lock screen, the
// connection is a specialUse foreground service with the design's words, every screen is a SecureActivity (FLAG_SECURE),
// and no notification can say Allow. The Gradle test runs in the app module's folder, so the paths are relative to it.
package io.github.ivenge.sleutel

import io.github.ivenge.sleutel.core.Texts
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import javax.xml.parsers.DocumentBuilderFactory

class ManifestTest {
    private val ns = "http://schemas.android.com/apk/res/android"
    private val sources = File("src/main/kotlin/io/github/ivenge/sleutel")
    private val manifest: Element by lazy {
        val f = DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }
        f.newDocumentBuilder().parse(File("src/main/AndroidManifest.xml")).documentElement
    }

    private fun Element.all(tag: String): List<Element> = getElementsByTagName(tag).let { l -> (0 until l.length).map { l.item(it) as Element } }
    private fun Element.a(name: String): String = getAttributeNS(ns, name)
    private fun source(name: String) = File(sources, "$name.kt").readText()
    private fun className(e: Element) = e.a("name").removePrefix(".")

    @Test fun thePermissionsAreTheDesignsAndNoMore() {
        val asked = manifest.all("uses-permission").map { it.a("name") }.toSet()
        assertEquals(
            setOf(
                "android.permission.INTERNET", // the connection to the user's own Sleutel server
                "android.permission.FOREGROUND_SERVICE", "android.permission.FOREGROUND_SERVICE_SPECIAL_USE", // the connection, shown as a notification
                "android.permission.RECEIVE_BOOT_COMPLETED", // Stay connected after a restart
                "android.permission.POST_NOTIFICATIONS", // the indicator and the questions
                "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS", // Setup checks: Battery
                "com.termux.permission.RUN_COMMAND", // Run commands through Termux
            ),
            asked,
        )
        assertTrue(manifest.all("uses-permission-sdk-23").isEmpty())
        assertEquals(listOf("com.termux"), manifest.all("queries").flatMap { it.all("package") }.map { it.a("name") })
    }

    @Test fun onlyTheLauncherIsOpenToOtherAppsAndNothingShowsOverTheLockScreen() {
        val app = manifest.all("application").single()
        assertEquals("false", app.a("allowBackup"))
        assertEquals(".SleutelApp", app.a("name"))
        val parts = listOf("activity", "service", "receiver", "provider").flatMap { manifest.all(it) }
        assertTrue(parts.isNotEmpty())
        for (p in parts) {
            val open = p.a("exported")
            if (className(p) == "MainActivity") {
                assertEquals("true", open)
                assertTrue(p.all("category").any { it.a("name") == "android.intent.category.LAUNCHER" })
            } else assertEquals("${className(p)} is open to other apps", "false", open)
            assertEquals("", p.a("showWhenLocked"))
            assertEquals("", p.a("turnScreenOn"))
        }
        val all = sources.listFiles()!!.joinToString("\n") { it.readText() }
        assertFalse(all.contains("setShowWhenLocked") || all.contains("setTurnScreenOn") || all.contains("FLAG_SHOW_WHEN_LOCKED"))
    }

    @Test fun theConnectionIsASpecialUseServiceWithTheDesignsWords() {
        val s = manifest.all("service").single { className(it) == "ConnectionService" }
        assertEquals("specialUse", s.a("foregroundServiceType"))
        val p = s.all("property").single()
        assertEquals("android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE", p.a("name"))
        assertEquals(Texts.SERVICE_PURPOSE, p.a("value"))
        assertEquals("Keeps the connection to the user's own Sleutel server, which asks to use this phone.", Texts.SERVICE_PURPOSE)
        val boot = manifest.all("receiver").single { className(it) == "BootReceiver" }
        assertEquals(listOf("android.intent.action.BOOT_COMPLETED"), boot.all("action").map { it.a("name") })
    }

    @Test fun everyScreenIsSecure() {
        val activities = manifest.all("activity").map(::className)
        assertEquals(setOf("MainActivity", "FirstRunActivity", "PairActivity", "SetupActivity", "QuestionActivity", "ConfirmActivity", "LogActivity", "AboutActivity"), activities.toSet())
        for (a in activities) assertTrue("$a is no SecureActivity", Regex("class $a\\s*:\\s*SecureActivity\\(\\)").containsMatchIn(source(a)))
        val secure = source("SecureActivity")
        assertTrue(Regex("onCreate[\\s\\S]*?FLAG_SECURE").containsMatchIn(secure))
        // No screen is made any other way.
        for (f in sources.listFiles()!!) if (f.name != "SecureActivity.kt") assertFalse(f.name, Regex(":\\s*(android\\.app\\.)?Activity\\(\\)").containsMatchIn(f.readText()))
    }

    @Test fun noNotificationCanAllowAndNoButtonIsPressedByCode() {
        for (name in listOf("Notices", "PhoneAsker")) {
            val s = source(name)
            for (bad in listOf("Answer.ONCE", "Answer.CHAT", "answerOf", "Allow once", "Allow this chat")) assertFalse("$name holds $bad", s.contains(bad))
        }
        // The question's notification carries one action: Don't allow.
        val notices = source("Notices")
        val question = notices.substringAfter("fun question(").substringBefore("\n    fun ")
        assertEquals(1, Regex("addAction\\(").findAll(question).count())
        assertTrue(question.contains("DONT_ALLOW"))
        val gate = source("GateButton")
        assertTrue(gate.contains("override fun performClick(): Boolean = false"))
        for (f in sources.listFiles()!!) assertFalse(f.name, Regex("\\.performClick\\(").containsMatchIn(f.readText()))
        for (f in listOf("QuestionActivity", "ConfirmActivity")) assertFalse(f, Regex("setOnClickListener|Button\\(").containsMatchIn(source(f).replace("GateButton(", "")))
    }

    @Test fun everyFileSaysWhatItIsFor() {
        for (f in sources.listFiles()!! + File("src/test/kotlin/io/github/ivenge/sleutel").listFiles()!!) assertTrue(f.name, f.readText().startsWith("// "))
        for (f in sources.listFiles()!!) assertFalse(f.name, f.readText().contains("!\""))
    }
}

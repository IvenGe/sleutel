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
                "android.permission.QUERY_ADVANCED_PROTECTION_MODE", // Setup checks: whether Advanced Protection keeps the service off (§2.7)
            ),
            asked,
        )
        assertTrue(manifest.all("uses-permission-sdk-23").isEmpty())
        assertFalse("the frame is the accessibility service's own overlay: no SYSTEM_ALERT_WINDOW", asked.contains("android.permission.SYSTEM_ALERT_WINDOW"))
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
            } else if (className(p) == "SleutelAccessibility") {
                // Only Android binds it: the permission is the system's own.
                assertEquals("true", open)
                assertEquals("android.permission.BIND_ACCESSIBILITY_SERVICE", p.a("permission"))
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

    @Test fun theAccessibilityServiceAsksForTheScreenTheTreeAndGesturesAndDrawsItsOwnFrame() {
        val s = manifest.all("service").single { className(it) == "SleutelAccessibility" }
        assertEquals(listOf("android.accessibilityservice.AccessibilityService"), s.all("action").map { it.a("name") })
        val meta = s.all("meta-data").single()
        assertEquals("android.accessibilityservice" to "@xml/accessibility", meta.a("name") to meta.a("resource"))
        val f = DocumentBuilderFactory.newInstance().apply { isNamespaceAware = true }
        val cfg = f.newDocumentBuilder().parse(File("src/main/res/xml/accessibility.xml")).documentElement
        assertEquals("accessibility-service", cfg.tagName)
        for (cap in listOf("canTakeScreenshot", "canRetrieveWindowContent", "canPerformGestures")) assertEquals(cap, "true", cfg.a(cap))
        val flags = cfg.a("accessibilityFlags").split('|').toSet()
        assertTrue(flags.toString(), flags.containsAll(listOf("flagRetrieveInteractiveWindows", "flagInputMethodEditor")))
        assertFalse("never an accessibility tool: Sleutel is none (Play's rule, research-platforms 1.3)", cfg.hasAttributeNS(ns, "isAccessibilityTool"))
        assertFalse("no key filtering: Sleutel reads no keys of the person's", flags.contains("flagRequestFilterKeyEvents") || cfg.hasAttributeNS(ns, "canRequestFilterKeyEvents"))
        assertEquals("@string/service_description", cfg.a("description"))
        val strings = f.newDocumentBuilder().parse(File("src/main/res/values/strings.xml")).documentElement.all("string").associate { it.getAttribute("name") to it.textContent }
        assertEquals(Texts.SERVICE_DESCRIPTION, strings["service_description"])
        assertEquals("Sleutel client", strings["service_label"])
        assertEquals("@string/service_label", s.a("label"))
        val src = source("SleutelAccessibility")
        assertTrue(src.contains("TYPE_ACCESSIBILITY_OVERLAY") && !src.contains("TYPE_APPLICATION_OVERLAY"))
        assertTrue("the frame's windows are secure too", src.contains("FLAG_SECURE"))
        assertEquals("gestures are sent in one place, the hands the core's guard checks", 1, Regex("\\bdispatchGesture\\(").findAll(src).count())
        assertEquals(1, Regex("\\bperformGlobalAction\\(").findAll(src).count())
        for (f2 in sources.listFiles()!!) if (f2.name != "SleutelAccessibility.kt") assertFalse(f2.name, Regex("dispatchGesture|performGlobalAction|ACTION_SET_TEXT").containsMatchIn(f2.readText()))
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

    // Android shows a notification's own text on the lock screen unless the person chose to hide sensitive content, which
    // is not the default (LOCK_SCREEN_ALLOW_PRIVATE_NOTIFICATIONS is on), and it resets the lockscreenVisibility an app sets
    // on a channel it makes. So what keeps the command and the chat off a locked phone is what each notification says.
    @Test fun aLockedPhoneShowsNoCommandAndNoChatInAnyNotification() {
        val n = source("Notices")
        val channels = n.substringAfter("fun channels(").substringBefore("\n    }")
        assertEquals("the connection, the questions, what Sleutel did, and updates", 4, Regex("\\bNotificationChannel\\(").findAll(channels).count())
        assertFalse("no channel setting that Android resets and that would only seem to hide anything", channels.contains("lockscreenVisibility ="))
        val say = n.substringAfter("fun say(").substringBefore("\n    }")
        assertTrue("a notice (Sleutel ran “…” for “…”) is hidden on a locked phone whatever the person's setting", say.contains("setVisibility(Notification.VISIBILITY_SECRET)"))
        assertFalse(say.contains("VISIBILITY_PRIVATE"))
        val question = n.substringAfter("fun question(").substringBefore("\n    }")
        assertTrue("the question's text is the core's, which names no chat (QuestionTest)", question.contains(".setContentText(n.text)") && !question.contains("chatTitle"))
        val connection = n.substringAfter("fun connection(").substringBefore("\n    }")
        assertTrue("the indicator's line leaves the chat out while the lock screen could show it", connection.contains("LockScreen.line(") && connection.contains("LockScreen.hides(PhoneFacts.interactive(c), PhoneFacts.locked(c))"))
        assertTrue("its public version has that line too", Regex("setPublicVersion\\([^)]*safe").containsMatchIn(connection))
        val service = source("ConnectionService")
        for (a in listOf("ACTION_SCREEN_OFF", "ACTION_SCREEN_ON", "ACTION_USER_PRESENT")) assertTrue("the line is written anew at $a", service.contains("Intent.$a"))
        assertTrue(service.contains("registerReceiver(") && service.contains("unregisterReceiver(") && service.contains("notify.repost()"))
        // SystemUI sends USER_PRESENT with its own uid, which an unexported receiver never hears from; the three actions
        // are protected broadcasts, so exporting the receiver lets no other app send them.
        assertTrue("USER_PRESENT reaches the receiver", service.contains("Context.RECEIVER_EXPORTED") && !service.contains("RECEIVER_NOT_EXPORTED"))
        // The persistent notification's state and line are one value, read and written under one lock: a repost at a
        // screen change in the middle of a status change never pairs the new state with the old line (a chat's title).
        val notices = source("Notices")
        assertTrue("state and line are one value", notices.contains("var now: Pair<State, String>") && !notices.contains("@Volatile var line"))
        assertTrue("status and repost share one lock", Regex("@Synchronized\\s+override fun status\\(").containsMatchIn(notices) && Regex("@Synchronized\\s+fun repost\\(").containsMatchIn(notices))
        assertTrue(source("PhoneFacts").contains("isInteractive"))
    }

    @Test fun termuxsResultComesBackOnlyToTheCallItWasMadeFor() {
        val t = source("TermuxLink")
        assertFalse("no result PendingIntent has its extras replaced by a later one", t.contains("FLAG_UPDATE_CURRENT"))
        assertTrue("one result each, and a PendingIntent of its own per call", t.contains("FLAG_ONE_SHOT") && t.contains(".setIdentifier("))
        assertFalse("no request code of a count that starts again with the process", t.contains("getAndIncrement"))
        assertTrue("the receiver reads the call from the identifier, which Termux cannot change", t.substringAfter("class TermuxResultReceiver").contains("intent.identifier"))
    }

    @Test fun theQuestionsButtonsReadWhereTheFingerIsAndHowMany() {
        val g = source("GateButton")
        assertTrue(g, g.contains("QuestionGate.touchOf(") && g.contains("e.pointerCount") && g.contains("width") && g.contains("height"))
        for (f in listOf("QuestionActivity", "ConfirmActivity")) assertTrue("$f leaves only its No to a touch Android 11 cannot tell", source(f).contains("OtherTaps.unmarked("))
    }

    @Test fun theServiceSaysWhatTheCoreNeedsOfTheScreen() {
        val a = source("SleutelAccessibility")
        assertTrue("the soft keyboard is named as such", a.contains("TYPE_INPUT_METHOD"))
        assertTrue("the person's touch-and-hold delay", a.contains("ViewConfiguration.getLongPressTimeout()"))
        assertTrue("a scroll ends with the finger held still", a.contains("continueStroke("))
        assertTrue("the frame's width is the core's", a.contains("FrameEdge.PX") && !a.contains("FRAME_PX = 4"))
        val p = source("PhoneFacts")
        assertTrue("Advanced Protection is read for Setup checks", p.contains("isAdvancedProtectionEnabled") && p.substringAfter("fun setup(").contains("advancedProtection(c)"))
        assertTrue("a channel turned off counts as no notifications", p.contains("IMPORTANCE_NONE"))
        assertTrue("the other services that can tap", p.contains("CAPABILITY_CAN_PERFORM_GESTURES"))
        assertTrue(manifest.all("uses-permission").any { it.a("name") == "android.permission.QUERY_ADVANCED_PROTECTION_MODE" })
    }

    // Files (DESIGN device-control P11, §6.5): folders are chosen only through the system's folder picker, with the access
    // Android persists for the tree the person picked, and read, listed and written through DocumentsContract and
    // ContentResolver only. The app asks for no storage permission and opens no file path, so it reaches nothing of the
    // phone's storage but the trees the person gave it; a folder taken away, or a pairing ended, gives its access back.
    @Test fun filesAreChosenThroughTheFolderPickerWithNoStoragePermission() {
        val asked = manifest.all("uses-permission").map { it.a("name") }
        for (p in listOf("READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE", "MANAGE_EXTERNAL_STORAGE", "READ_MEDIA_IMAGES", "READ_MEDIA_VIDEO", "READ_MEDIA_AUDIO", "ACCESS_MEDIA_LOCATION", "MANAGE_DOCUMENTS"))
            assertFalse(p, "android.permission.$p" in asked)
        assertFalse("no legacy storage either", manifest.all("application").single().a("requestLegacyExternalStorage") == "true")
        val docs = source("PhoneDocs")
        for (call in listOf("DocumentsContract.getTreeDocumentId", "DocumentsContract.buildDocumentUriUsingTree", "DocumentsContract.buildChildDocumentsUriUsingTree",
            "DocumentsContract.createDocument", "DocumentsContract.renameDocument", "DocumentsContract.deleteDocument", ".openInputStream(", ".openOutputStream(",
            "persistedUriPermissions", "Document.FLAG_VIRTUAL_DOCUMENT", "Document.MIME_TYPE_DIR", ": Docs"))
            assertTrue(call, docs.contains(call))
        for (no in listOf("java\\.io\\.File\\b", "\\bFile\\(", "Environment\\.", "getExternalStorage", "/storage/", "MediaStore", "\\.path\\b"))
            assertFalse("no file path: $no", Regex(no).containsMatchIn(docs))
        assertTrue("a write replaces the whole content", docs.contains("\"wt\""))
        val main = source("MainActivity")
        assertTrue(main.contains("Intent.ACTION_OPEN_DOCUMENT_TREE"))
        assertTrue("the picked tree's access is kept, for reading and writing",
            Regex("takePersistableUriPermission\\([^)]*FLAG_GRANT_READ_URI_PERMISSION[^)]*FLAG_GRANT_WRITE_URI_PERMISSION").containsMatchIn(main))
        assertTrue("the home-folder warning comes before the app's confirmation", main.contains("Files.HOME_WARNING") && main.contains("addFolder(uri, true)"))
        assertTrue("Files has its row between Tap and type and See the screen, as §1.9 orders the kinds",
            main.indexOf("kind(this, Kind.INPUT") < main.indexOf("kind(this, Kind.FILES") && main.indexOf("kind(this, Kind.FILES") < main.indexOf("kind(this, Kind.SCREEN"))
        val app = source("SleutelApp")
        assertTrue("the agent gets the phone's documents", app.contains("docs = docs"))
        assertTrue("access to a tree no folder of Files uses is given back", docs.contains("releasePersistableUriPermission") && app.contains("docs.release"))
        assertTrue("an ended pairing gives every folder's access back", app.substringAfter("onForget = {").substringBefore("}").contains("release"))
    }

    // The update notice (DESIGN device-control §6.6, P12, decision 3): once a day the app asks its server and GitHub's list
    // for a newer version, and says so on the Terms screen or, when the app is not open, in a quiet notification of its
    // own channel Updates. It opens the release page in the browser and installs nothing itself: no permission to install
    // or remove packages, no installer, no download of an APK. Android checks the new APK's signing key when the person
    // installs it from the release page.
    @Test fun theUpdateNoticeOpensTheReleasePageAndInstallsNothing() {
        val asked = manifest.all("uses-permission").map { it.a("name") }
        for (p in listOf("REQUEST_INSTALL_PACKAGES", "INSTALL_PACKAGES", "REQUEST_DELETE_PACKAGES", "DELETE_PACKAGES", "UPDATE_PACKAGES_WITHOUT_USER_ACTION", "ENFORCE_UPDATE_OWNERSHIP"))
            assertFalse("the app asks for no $p", "android.permission.$p" in asked)
        val all = sources.listFiles()!!.joinToString("\n") { it.readText() }
        for (no in listOf("PackageInstaller", "ACTION_INSTALL_PACKAGE", "application/vnd.android.package-archive", "DownloadManager", "canRequestPackageInstalls", ".apk"))
            assertFalse("no installing or downloading: $no", all.contains(no))
        val n = source("Notices")
        val channels = n.substringAfter("fun channels(").substringBefore("\n    }")
        assertTrue("a channel of its own, quiet", Regex("NotificationChannel\\(UPDATES, Texts\\.CHANNEL_UPDATES, NotificationManager\\.IMPORTANCE_LOW\\)").containsMatchIn(channels))
        val update = n.substringAfter("fun update(").substringBefore("\n    }")
        assertTrue("on the Updates channel, in the core's words", update.contains("Notification.Builder(c, UPDATES)") && update.contains("Update.text("))
        assertFalse("tapping it opens the app; it has no button of its own", update.contains("addAction("))
        assertTrue(update.contains("MainActivity::class.java"))
        val main = source("MainActivity")
        assertTrue("the Terms screen shows the notice with the design's two buttons", main.contains("core.updates.shown()") && main.contains("Update.OPEN") && main.contains("Update.NOT_NOW"))
        assertTrue("Open the release page opens GitHub's page of that release in the browser", Regex("Intent\\(Intent\\.ACTION_VIEW, Uri\\.parse\\(Update\\.page\\(").containsMatchIn(main))
        assertTrue("Not now puts that version off", main.contains("core.updates.notNow("))
        val service = source("ConnectionService")
        assertTrue("the connection checks once a day, first ten minutes after it starts", service.contains("core.checkUpdate()") && service.contains("10 * 60_000L"))
        val app = source("SleutelApp")
        assertTrue("the check asks the paired server and GitHub through the core", app.contains("UpdateCheck(") && app.contains("Updates("))
        assertTrue("the notification only when the Terms screen is not in front", app.substringAfter("fun checkUpdate(").substringBefore("\n    }").contains("Notices.update("))
    }
}

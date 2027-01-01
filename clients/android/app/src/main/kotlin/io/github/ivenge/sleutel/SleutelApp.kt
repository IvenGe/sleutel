// The app and the one core it holds for its screens, its connection, its receivers and its accessibility service: the
// terms store in the app's private storage under the Keystore's MAC, the log, the question and confirmation boxes,
// Termux, the service's screen while it is on, the agent that decides every job by the terms on this phone (DESIGN
// device-control §2.8, §6.5), and the update notice with what it keeps in the app's preferences (§6.6, P12).
package io.github.ivenge.sleutel

import android.app.Application
import android.content.Context
import android.content.Intent
import io.github.ivenge.sleutel.core.Agent
import io.github.ivenge.sleutel.core.Answer
import io.github.ivenge.sleutel.core.JavaHttp
import io.github.ivenge.sleutel.core.Logbook
import io.github.ivenge.sleutel.core.PhoneScreen
import io.github.ivenge.sleutel.core.QuestionBox
import io.github.ivenge.sleutel.core.TermsStore
import io.github.ivenge.sleutel.core.TermuxRunner
import io.github.ivenge.sleutel.core.UpdateCheck
import io.github.ivenge.sleutel.core.UpdateKept
import io.github.ivenge.sleutel.core.Updates
import java.io.File

class SleutelApp : Application() {
    val core: Core by lazy { Core(this) }

    override fun onCreate() {
        super.onCreate()
        Notices.channels(this)
    }
}

class Core(val app: Context) {
    val store = TermsStore(File(app.filesDir, "terms.json"), File(app.filesDir, "running"), KeystoreSealer())
    val log = Logbook(File(app.filesDir, "log.jsonl"))
    val questions = QuestionBox<Answer>()
    val confirms = QuestionBox<Boolean>()
    val notify = AndroidNotify(app)
    val runner = TermuxRunner(AndroidTermux(app), System::currentTimeMillis)
    val asker = PhoneAsker(app, questions, confirms)
    /** The folders of Files: the trees the person chose with the system's folder picker, through DocumentsContract. */
    val docs = PhoneDocs(app)

    /** The accessibility service's screen, hands and frame while it is on (SleutelAccessibility attaches it). */
    @Volatile var screen: PhoneScreen? = null
        private set
    private val seenApps = LinkedHashSet<String>()

    val agent = Agent(store, runner, asker, notify, log, AndroidPhone(app), System::currentTimeMillis, screen = { screen }, own = app.packageName, docs = docs).also {
        // An ended pairing forgets the terms, so the folders' access goes with them.
        it.onForget = { DeviceKeys.delete(); docs.held().forEach(docs::release) }
        // While a question or a confirmation of the app is open, the service sends nothing (§2.8).
        it.pending = { questions.pendingNow() || confirms.pendingNow() }
        it.start()
        // The app keeps access only to the trees its terms name: a tree whose folder is gone (a confirmation left, terms
        // another program changed) is given back.
        prune(it)
    }

    /** Gives back the access to every tree that no folder of Files uses. */
    fun prune(a: Agent = agent) {
        val used = a.state().terms.settings.folders.map { it.uri }.toSet()
        for (u in docs.held()) if (u !in used) docs.release(u)
    }

    fun attach(s: PhoneScreen) { screen = s }
    fun detach(s: PhoneScreen) { if (screen === s) screen = null }

    /** An app that came to the front, kept in memory only, for the Terms screen to offer for blanking; the app itself never. */
    fun seen(pkg: String) {
        if (pkg == app.packageName || pkg.isBlank()) return
        synchronized(seenApps) {
            seenApps.remove(pkg); seenApps.add(pkg)
            while (seenApps.size > 20) seenApps.iterator().let { it.next(); it.remove() }
        }
    }

    fun seenApps(): List<String> = synchronized(seenApps) { seenApps.toList().asReversed() }

    /** An app's name as the phone shows it; its package name where Android does not say. */
    fun label(pkg: String): String = screen?.label(pkg) ?: pkg

    /** The app's version as the release names it (clients/VERSION; 0.0.0 before the first release). */
    fun version(): String = app.packageManager.getPackageInfo(app.packageName, 0).versionName ?: "0.0.0"

    fun paired() = agent.state().pairing != null && DeviceKeys.load() != null

    /**
     * The update notice (P12): once a day the paired server's word and GitHub's list, each a plain GET that carries
     * nothing of the phone's. The app never downloads or installs an APK; the notice opens the release page.
     */
    val updates = Updates(PrefsKept(app), version(), System::currentTimeMillis) { dismissed ->
        UpdateCheck(JavaHttp(20_000, 30_000), version()).newest(agent.state().pairing?.origin, dismissed)
    }

    /** Whether the Terms screen is in front, and what it does when a check finds a notice (it draws itself anew). */
    @Volatile var termsShown = false
    @Volatile var onUpdate: () -> Unit = {}

    /** The daily check: a notice it finds goes to the Terms screen when that is in front, else to a quiet notification. */
    fun checkUpdate() {
        val v = updates.daily() ?: return
        if (termsShown) onUpdate() else Notices.update(app, v)
    }

    /** Starts the connection: a foreground service of type specialUse while the phone is paired. */
    fun connect() {
        if (paired()) app.startForegroundService(Intent(app, ConnectionService::class.java))
    }

    fun disconnect() { app.stopService(Intent(app, ConnectionService::class.java)) }
}

/** What the update notice keeps between the app's starts, in its own preferences: the last check, Not now, the last notice. */
class PrefsKept(c: Context) : UpdateKept {
    private val p = c.getSharedPreferences("updates", Context.MODE_PRIVATE)
    override var last: Long?
        get() = if (p.contains("last")) p.getLong("last", 0) else null
        set(v) { val e = p.edit(); if (v == null) e.remove("last") else e.putLong("last", v); e.apply() }
    override var dismissed: String?
        get() = p.getString("dismissed", null)
        set(v) { p.edit().putString("dismissed", v).apply() }
    override var notice: String?
        get() = p.getString("notice", null)
        set(v) { p.edit().putString("notice", v).apply() }
}

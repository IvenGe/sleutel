// The app and the one core it holds for its screens, its connection and its receivers: the terms store in the app's
// private storage under the Keystore's MAC, the log, the question and confirmation boxes, Termux, and the agent that
// decides every job by the terms on this phone (DESIGN device-control §2.8, §6.5).
package io.github.ivenge.sleutel

import android.app.Application
import android.content.Context
import android.content.Intent
import io.github.ivenge.sleutel.core.Agent
import io.github.ivenge.sleutel.core.Answer
import io.github.ivenge.sleutel.core.Logbook
import io.github.ivenge.sleutel.core.QuestionBox
import io.github.ivenge.sleutel.core.TermsStore
import io.github.ivenge.sleutel.core.TermuxRunner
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
    val agent = Agent(store, runner, asker, notify, log, AndroidPhone(app), System::currentTimeMillis).also {
        it.onForget = { DeviceKeys.delete() }
        it.start()
    }

    /** The app's version as the release names it (clients/VERSION; 0.0.0 before the first release). */
    fun version(): String = app.packageManager.getPackageInfo(app.packageName, 0).versionName ?: "0.0.0"

    fun paired() = agent.state().pairing != null && DeviceKeys.load() != null

    /** Starts the connection: a foreground service of type specialUse while the phone is paired. */
    fun connect() {
        if (paired()) app.startForegroundService(Intent(app, ConnectionService::class.java))
    }

    fun disconnect() { app.stopService(Intent(app, ConnectionService::class.java)) }
}

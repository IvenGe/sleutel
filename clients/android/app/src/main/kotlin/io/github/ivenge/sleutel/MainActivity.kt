// The Terms screen, the app's main screen (DESIGN device-control §1.9 with the phone words): what Sleutel may do on this
// phone, kind by kind from the widest to the narrowest, the apps to blank, the question's time and the chat grant's, hiding keys, Stay
// connected, Pause and Unpair, with what Setup checks still miss. A narrowing works at once; a widening is asked in the
// app's own confirmation, which takes only a real touch, never while Sleutel works here (the agent decides that, §2.8).
// The first start shows What this app is; an unpaired phone shows Pair.
package io.github.ivenge.sleutel

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Intent
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.Switch
import android.widget.TextView
import io.github.ivenge.sleutel.core.Confirmation
import io.github.ivenge.sleutel.core.Grant
import io.github.ivenge.sleutel.core.Kind
import io.github.ivenge.sleutel.core.Protocol
import io.github.ivenge.sleutel.core.Scope
import io.github.ivenge.sleutel.core.Setup
import io.github.ivenge.sleutel.core.Source
import io.github.ivenge.sleutel.core.TermsChange
import io.github.ivenge.sleutel.core.TermsFile
import io.github.ivenge.sleutel.core.Texts
import java.util.Calendar

class MainActivity : SecureActivity() {
    private var message: String? = null
    private var status: TextView? = null

    override fun onResume() {
        super.onResume()
        if (!getSharedPreferences(FirstRunActivity.PREFS, MODE_PRIVATE).getBoolean(FirstRunActivity.SEEN, false)) {
            startActivityForResult(Intent(this, FirstRunActivity::class.java), FIRST_RUN)
            return
        }
        core.notify.onChange = { runOnUiThread { status?.text = core.agent.status().second } }
        if (core.paired()) core.connect()
        render()
    }

    override fun onPause() {
        core.notify.onChange = {}
        super.onPause()
    }

    @Deprecated("the framework's own Activity result, kept because the app uses no AndroidX")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION") super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == FIRST_RUN && resultCode != RESULT_OK) finish() // Quit on the first-run screen
    }

    private fun change(next: TermsFile) {
        background({ core.agent.changeTerms(next, Source.APP) }) { err -> message = err; render() }
    }

    private fun render() {
        if (!core.paired()) return notPaired()
        val st = core.agent.state()
        val terms = st.terms
        val facts = PhoneFacts.setup(this)
        val now = System.currentTimeMillis()
        page(Texts.TERMS_TITLE) {
            status = text(core.agent.status().second, 14f)
            message?.let { text(it, 15f, AMBER) }
            text(Texts.TERMS_INTRO)
            text(Texts.TERMS_WARNING)
            for (l in Setup.termsLines(facts)) text(l, 15f, AMBER).setOnClickListener { startActivity(Intent(this@MainActivity, SetupActivity::class.java)) }
            kind(this, Kind.COMMANDS, terms, now, listOf(Texts.COMMANDS_LINE))
            kind(this, Kind.INPUT, terms, now, listOfNotNull(Texts.INPUT_LINE, needsService(facts.accessibility)))
            kind(this, Kind.SCREEN, terms, now, listOfNotNull(Texts.SCREEN_LINE, needsService(facts.accessibility)))
            gap()
            blanking(this, terms)
            gap()
            choice(this, Texts.questionTime(terms.settings.questionSeconds), listOf(30, 60, 120, 300), terms.settings.questionSeconds, { "$it s" }) {
                change(terms.copy(settings = terms.settings.copy(questionSeconds = it)))
            }
            choice(this, Texts.chatTime(terms.settings.chatMinutes), listOf(5, 15, 60), terms.settings.chatMinutes, { "$it min" }) {
                change(terms.copy(settings = terms.settings.copy(chatMinutes = it)))
            }
            switch(this, Texts.HIDE_SECRETS, terms.settings.hideSecrets) { change(terms.copy(settings = terms.settings.copy(hideSecrets = it))) }
            text(Texts.SECRETS_NOTE, 14f)
            switch(this, Texts.STAY_CONNECTED, terms.settings.stayConnected) { change(terms.copy(settings = terms.settings.copy(stayConnected = it))) }
            switch(this, Texts.PAUSE, terms.terms.paused) { on ->
                background({ if (on) core.agent.pause(Source.APP) else core.agent.resume() }) { err -> message = err; render() }
            }
            gap()
            button(Texts.SCREENS[3]) { startActivity(Intent(this@MainActivity, SetupActivity::class.java)) }
            button(Texts.SCREENS[4]) { startActivity(Intent(this@MainActivity, LogActivity::class.java)) }
            button(Texts.SCREENS[5]) { startActivity(Intent(this@MainActivity, AboutActivity::class.java)) }
            button(Texts.UNPAIR) { unpair(st.pairing?.origin ?: "") }
        }
    }

    /**
     * Private screen (§1.9, §5.4): the apps that are black in Sleutel's screenshots and never tapped or typed in. Adding
     * one narrows, at once; taking one off widens, so the agent asks the app's own confirmation first. The apps offered
     * are those the accessibility service saw in front, as the app may list no others (Android 11's package visibility).
     */
    private fun blanking(col: LinearLayout, terms: TermsFile) {
        col.heading(Texts.PRIVATE_SCREEN_TITLE, 18f)
        col.text(Texts.PRIVATE_SCREEN, 14f)
        val blanked = terms.settings.blanked
        for (pkg in blanked) col.button(core.label(pkg) + " ×") {
            change(terms.copy(settings = terms.settings.copy(blanked = blanked - pkg)))
        }
        col.button(Texts.ADD_APP) {
            val offered = core.seenApps().filter { it !in blanked }
            if (offered.isEmpty()) { message = Texts.NO_APPS_SEEN; render(); return@button }
            val names = offered.map { core.label(it) }.toTypedArray()
            android.app.AlertDialog.Builder(this).setTitle(Texts.ADD_APP).setItems(names) { _, i ->
                change(terms.copy(settings = terms.settings.copy(blanked = blanked + offered[i])))
            }.create().secure().show()
        }
    }

    private fun needsService(on: Boolean) = if (on) null else Texts.stepWords("no-accessibility").replaceFirstChar { it.uppercase() } + "."

    private fun notPaired() = page(Texts.FIRST_RUN_TITLE) {
        message?.let { text(it, 15f, AMBER) }
        text(Texts.NOT_PAIRED)
        button(Texts.SCREENS[1]) { startActivity(Intent(this@MainActivity, PairActivity::class.java)) }
        button(Texts.SCREENS[3]) { startActivity(Intent(this@MainActivity, SetupActivity::class.java)) }
        button(Texts.SCREENS[5]) { startActivity(Intent(this@MainActivity, AboutActivity::class.java)) }
    }

    /** A kind: Off, Ask every time and, where this phone offers it, Allow without asking until…, with its lines. */
    private fun kind(col: LinearLayout, k: Kind, terms: TermsFile, now: Long, lines: List<String>) {
        col.heading(Texts.kindName(k), 18f)
        val g = terms.terms.of(k)
        val scopes = if (core.agent.standing(k) || g.scope == Scope.ALLOW) Scope.entries else listOf(Scope.OFF, Scope.ASK)
        val group = RadioGroup(this)
        for (s in scopes) group.addView(RadioButton(this).apply {
            id = 1000 + s.ordinal
            text = if (s == Scope.ALLOW && g.scope == Scope.ALLOW) Texts.untilLine(TermsChange.whenText(g.until, now)) else Texts.scopeName(s)
        })
        group.check(1000 + g.scope.ordinal)
        group.setOnCheckedChangeListener { _, id ->
            val s = Scope.entries[id - 1000]
            if (s == g.scope && s != Scope.ALLOW) return@setOnCheckedChangeListener
            if (s == Scope.ALLOW) until(k, terms) else change(terms.copy(terms = terms.terms.with(k, Grant(s))))
        }
        col.addView(group)
        for (l in lines) col.text(l, 14f)
        if (g.scope == Scope.ALLOW) { if (k == Kind.COMMANDS) col.text(Texts.ANY_COMMAND, 14f, AMBER); col.text(Texts.STANDING_NOTE, 14f) }
        if (!core.agent.standing(k)) col.text(core.agent.noStanding(k), 14f)
    }

    /** Allow without asking until…: a date and a time, at most 24 hours ahead for any command (§1.9). */
    private fun until(k: Kind, terms: TermsFile) {
        val c = Calendar.getInstance().apply { add(Calendar.HOUR_OF_DAY, 1) }
        DatePickerDialog(this, { _, y, m, d ->
            TimePickerDialog(this, { _, h, min ->
                val at = Calendar.getInstance().apply { set(y, m, d, h, min, 0) }.timeInMillis
                change(terms.copy(terms = terms.terms.with(k, Grant(Scope.ALLOW, set = System.currentTimeMillis(), until = at))))
            }, c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE), true).apply { setOnCancelListener { render() } }.secure().show()
        }, c.get(Calendar.YEAR), c.get(Calendar.MONTH), c.get(Calendar.DAY_OF_MONTH)).apply { setOnCancelListener { render() } }.secure().show()
    }

    private fun <T> choice(col: LinearLayout, label: String, values: List<T>, current: T, name: (T) -> String, picked: (T) -> Unit) {
        col.text(label, 15f)
        val group = RadioGroup(this).apply { orientation = RadioGroup.HORIZONTAL }
        values.forEachIndexed { i, v -> group.addView(RadioButton(this).apply { id = 2000 + i; text = name(v) }) }
        values.indexOf(current).takeIf { it >= 0 }?.let { group.check(2000 + it) }
        group.setOnCheckedChangeListener { _, id -> values.getOrNull(id - 2000)?.takeIf { it != current }?.let(picked) }
        col.addView(group)
    }

    @Suppress("UseSwitchCompatOrMaterialCode") // the framework's own switch: the app carries no AndroidX
    private fun switch(col: LinearLayout, label: String, on: Boolean, changed: (Boolean) -> Unit) {
        col.addView(Switch(this).apply {
            text = label
            isChecked = on
            setOnCheckedChangeListener { _, v -> if (v != on) changed(v) }
        })
    }

    private fun unpair(origin: String) {
        val host = Protocol.hostOf(origin)
        background({
            if (!core.asker.confirm(Confirmation(Texts.unpairQuestion(host), emptyList(), Texts.UNPAIR_BUTTONS[0], Texts.UNPAIR_BUTTONS[1]))) return@background null
            val said = core.agent.unpair()
            core.disconnect()
            said ?: Texts.UNPAIRED
        }) { m -> message = m; render() }
    }

    companion object { private const val FIRST_RUN = 1 }
}

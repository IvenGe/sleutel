// Which changes of the terms widen what Sleutel may do on the phone (DESIGN device-control §1.9, §2.8), as the Go
// client's internal/terms widen.go and validate.go, with the phone's words: only the app's own confirmation (a real
// touch) may widen; the Terms screen narrows at once; a notification's action is any program's, so it only narrows;
// nothing widens while Sleutel works here or within 30 seconds after; and what the Terms screen refuses.
package io.github.ivenge.sleutel.core

import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Where a change of the terms comes from, as the log says it. Only the app's own screen takes real touches. */
enum class Source(val where: String) {
    APP("in this app"), NOTIFICATION("in the notification"), SWIPE("by closing the notification"), OTHER("by another program")
}

object TermsChange {
    /** The time zone the texts are written in: the phone's. */
    @Volatile var zone: ZoneId = ZoneId.systemDefault()

    const val QUIET_MS = 30_000L
    const val BUSY = "Wait until Sleutel is done here (or stop it in its notification), then change this."
    const val WIDEN_IN_APP = "Widen the terms in the app."

    data class Change(val what: String, val from: String, val to: String, val widens: Boolean, val kind: Kind? = null, val pause: Boolean = false, val folders: Boolean = false) {
        /** The change as the log writes it, with where it was made. */
        fun line(src: Source): String = when {
            pause && to == "paused" -> "Paused (${src.where})"
            pause -> "Resumed (${src.where})"
            else -> "$what: $from → $to (${src.where})"
        }
    }

    private val shortWhen = DateTimeFormatter.ofPattern("EEE HH:mm", Locale.ENGLISH)
    private val longWhen = DateTimeFormatter.ofPattern("EEE d MMM HH:mm", Locale.ENGLISH)

    /** A time as the Terms screen writes it: "Fri 18:00", with the date when it is a week or more away. */
    fun whenText(ms: Long, now: Long, z: ZoneId = zone): String {
        val t = Instant.ofEpochMilli(ms).atZone(z)
        return if (ms - now >= 6 * 86_400_000L || ms < now - 86_400_000L) longWhen.format(t) else shortWhen.format(t)
    }

    private fun quoted(xs: List<String>, join: String): String {
        val q = xs.map { "“$it”" }
        return if (q.size < 2) q.joinToString("") else q.dropLast(1).joinToString(", ") + " $join " + q.last()
    }

    /** A grant in the words of the Terms screen. */
    fun scopeText(kind: Kind, g: Grant, now: Long, z: ZoneId = zone): String = when (g.scope) {
        Scope.ASK -> "Ask every time"
        Scope.ALLOW -> "Allow without asking until " + whenText(g.until, now, z) +
            (if (kind == Kind.COMMANDS && !g.prefixes.isNullOrEmpty()) ", only commands that start with " + quoted(g.prefixes, "or") else "") +
            (if (!g.apps.isNullOrEmpty()) ", only in " + g.apps.joinToString(", ") else "")
        Scope.OFF -> "Off"
    }

    private fun rank(s: Scope) = when (s) { Scope.OFF -> 0; Scope.ASK -> 1; Scope.ALLOW -> 2 }

    // Whether list b allows no more than list a, where a list that is none or empty allows anything.
    private fun narrower(a: List<String>?, b: List<String>?) = a.isNullOrEmpty() || (!b.isNullOrEmpty() && b.all { it in a })

    private fun grantWidens(a: Grant, b: Grant): Boolean {
        if (rank(b.scope) != rank(a.scope)) return rank(b.scope) > rank(a.scope)
        if (b.scope != Scope.ALLOW) return false
        return b.until > a.until || b.set > a.set || !narrower(a.prefixes, b.prefixes) || !narrower(a.apps, b.apps)
    }

    private fun same(a: Grant, b: Grant) = a.scope == b.scope && (a.scope != Scope.ALLOW || (a.until == b.until && a.set == b.set && a.prefixes == b.prefixes && a.apps == b.apps))

    private fun onOff(v: Boolean) = if (v) "on" else "off"

    /**
     * What differs from a to b, each with whether it widens. Only these narrow: a kind lower, an earlier end, fewer
     * prefixes or apps, Pause, a blanked app added, hiding keys turned on, a shorter question or chat grant, a longer log,
     * not staying connected. Everything else widens and needs the app's own confirmation.
     */
    fun changes(a: TermsFile, b: TermsFile, now: Long, z: ZoneId = zone): List<Change> {
        val out = ArrayList<Change>()
        for (k in Kind.all) {
            val ga = a.terms.of(k); val gb = b.terms.of(k)
            if (!same(ga, gb)) out += Change(Texts.kindName(k), scopeText(k, ga, now, z), scopeText(k, gb, now, z), grantWidens(ga, gb), kind = k)
        }
        if (a.terms.paused != b.terms.paused) {
            out += if (b.terms.paused) Change("Sleutel on this phone", "running", "paused", widens = false, pause = true)
            else Change("Sleutel on this phone", "paused", "running", widens = true, pause = true)
        }
        val sa = a.settings; val sb = b.settings
        fun num(what: String, x: Int, y: Int, unit: String, widerWhenMore: Boolean) { if (x != y) out += Change(what, "$x$unit", "$y$unit", (y > x) == widerWhenMore) }
        num("When nobody answers a question, the answer is No after", sa.questionSeconds, sb.questionSeconds, " seconds", true)
        num("“Allow this chat” lasts", sa.chatMinutes, sb.chatMinutes, " minutes", true)
        num("The log is kept", sa.logDays, sb.logDays, " days", false)
        fun flag(what: String, x: Boolean, y: Boolean, widerWhenOn: Boolean) { if (x != y) out += Change(what, onOff(x), onOff(y), y == widerWhenOn) }
        flag(Texts.HIDE_SECRETS, sa.hideSecrets, sb.hideSecrets, false)
        flag(Texts.STAY_CONNECTED, sa.stayConnected, sb.stayConnected, true)
        if (sa.leaveTypedOut != sb.leaveTypedOut) out += Change("Leave typed text out of this log", onOff(sa.leaveTypedOut), onOff(sb.leaveTypedOut), true)
        if (sa.folders != sb.folders) {
            // A folder added widens Files, whatever Files allows now: it is there the next time Files is on.
            fun names(xs: List<Folder>) = if (xs.isEmpty()) "none" else xs.joinToString(", ") { it.name }
            out += Change("Folders of Files", names(sa.folders), names(sb.folders), sb.folders.any { it !in sa.folders }, folders = true)
        }
        if (sa.blanked != sb.blanked) {
            fun list(xs: List<String>) = if (xs.isEmpty()) "none" else xs.joinToString(", ")
            out += Change("Blank these apps", list(sa.blanked), list(sb.blanked), sa.blanked.any { it !in sb.blanked })
        }
        return out
    }

    fun widens(a: TermsFile, b: TermsFile, now: Long) = changes(a, b, now).any { it.widens }

    private val doing = mapOf(Kind.COMMANDS to "run commands", Kind.INPUT to "tap and type", Kind.FILES to "read and write files in the folders you chose", Kind.SCREEN to "see the screen")

    /** The lines of the app's own confirmation before a widening (§1.9), with the phone's words. */
    fun confirmation(a: TermsFile, b: TermsFile, now: Long, z: ZoneId = zone): List<String> {
        val away = "Anyone who can use your Sleutel account can then run them here while you are away."
        val lines = ArrayList<String>()
        for (c in changes(a, b, now, z)) {
            if (!c.widens) continue
            val k = c.kind
            when {
                c.pause -> lines += Texts.RESUME_QUESTION
                c.folders -> {
                    for (f in b.settings.folders) if (f !in a.settings.folders) lines += "Let Sleutel read and write files in the folder “${f.name}” (${f.path}) when Files allows it?"
                    if (b.terms.files.scope == Scope.ALLOW) lines += "Anyone who can use your Sleutel account can then read and write files there while you are away."
                }
                k != null -> {
                    val g = b.terms.of(k)
                    when {
                        g.scope == Scope.ASK -> lines += "Let Sleutel ask you here before it may ${doing[k]}?"
                        k == Kind.COMMANDS && !g.prefixes.isNullOrEmpty() -> lines += listOf("Allow Sleutel to run commands that start with ${quoted(g.prefixes, "or")} without asking, until ${whenText(g.until, now, z)}?", away)
                        k == Kind.COMMANDS -> lines += listOf("Allow Sleutel to run any command without asking, until ${whenText(g.until, now, z)}?", "Any command means anything: Sleutel could also change these terms. $away")
                        else -> lines += listOf("Allow Sleutel to ${doing[k]} without asking, until ${whenText(g.until, now, z)}?", "Anyone who can use your Sleutel account can then do that here while you are away.")
                    }
                }
                else -> lines += "${c.what}: ${c.from} → ${c.to}?"
            }
        }
        return lines
    }

    /** What the Terms screen refuses, in its words, or null: a standing grant past its longest end, a grant of commands set more than a minute after now, a prefix that is no plain words or not its own program, tapping without the screen, settings out of range. */
    fun validate(f: TermsFile, now: Long): String? {
        val shell = "bash"
        for (k in Kind.all) {
            val g = f.terms.of(k)
            if (g.scope != Scope.ALLOW) continue
            if (g.until <= now) return "The end of “Allow without asking” for ${Texts.kindName(k)} has passed. Choose a later one."
            // The Terms screen stamps a grant with the time it is given: a grant of commands set more than a minute later was
            // not given now, and Files' writes, kept by this clock, would not reach it (Decide's wroteSince).
            if (k == Kind.COMMANDS && g.set > now + 60_000) return "“Allow without asking” for ${Texts.kindName(k)} was given at a time that has not come yet on this phone's clock. Give it a new end time."
            if (k == Kind.COMMANDS) for (p in g.prefixes.orEmpty()) {
                val v = Plain.verdictOf(p, shell)
                if (v.verdict == "bad" || v.verdict == "refuse") return v.text
            }
            val max = Decide.maxOf(k, g, shell)
            if (g.until - now > max) {
                if (max == Decide.MAX_STANDING) {
                    if (k == Kind.COMMANDS) g.prefixes.orEmpty().firstOrNull { !Plain.longPrefix(it, shell) }?.let { return Plain.verdictOf(it, shell).text + " At most 24 hours." }
                    if (k == Kind.COMMANDS) return Texts.ANY_COMMAND
                    return "“Allow without asking” for ${Texts.kindName(k)} lasts at most 24 hours."
                }
                return "“Allow without asking” for ${Texts.kindName(k)} lasts at most 30 days."
            }
        }
        if (f.terms.input.scope == Scope.ALLOW && f.terms.screen.scope == Scope.OFF) return Texts.INPUT_NEEDS_SCREEN
        return validateSettings(f.settings)
    }

    /** The settings' ranges: a question's time, a chat grant's, the log's days, and the folders of Files. */
    fun validateSettings(s: Settings): String? = when {
        s.questionSeconds !in 30..300 -> "A question waits 30 to 300 seconds for an answer."
        s.chatMinutes !in listOf(5, 15, 60) -> "“Allow this chat” lasts 5, 15 or 60 minutes."
        s.logDays !in 1..365 -> "The log is kept 1 to 365 days."
        else -> validFolders(s.folders)
    }

    /** How many folders Files may have: enough for a person's own folders, few enough to read in one question (as on every computer). */
    const val MAX_FOLDERS = 20

    // The folders of Files as the terms hold them: a name and a tree the folder picker gave each, no name twice. Whether a
    // tree may be chosen, the agent checks when one is added (Agent.addFolder).
    private fun validFolders(fs: List<Folder>): String? {
        if (fs.size > MAX_FOLDERS) return "Files has at most 20 folders."
        val seen = HashSet<String>()
        for (f in fs) {
            if (f.name.isBlank() || f.name.toByteArray(Charsets.UTF_8).size > 255 || f.name.any { it.isISOControl() }) return "A folder of Files needs a name."
            if (!f.uri.startsWith("content://") || f.path.isEmpty() || f.path.any { it.isISOControl() }) return "The folder “${f.name}” has no whole path."
            if (!seen.add(f.name)) return "Two folders of Files are named “${f.name}”."
        }
        return null
    }

    /** Whether a widening from this source may go on to the app's confirmation: only from the app, and not while a job runs or within 30 seconds after one. */
    fun mayWiden(src: Source, running: Boolean, lastEnd: Long, now: Long): String? = when {
        src != Source.APP -> WIDEN_IN_APP
        running || (lastEnd > 0 && now - lastEnd < QUIET_MS) -> BUSY
        else -> null
    }
}

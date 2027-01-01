// What the person allows on this phone and how every job and step is decided by it (DESIGN device-control §2.3,
// PROTOCOL.md Deciding): the kinds and scopes, the terms and settings, the chat grants, and decide() in the order of
// §2.3, row for row as vectors/decide.json and the Go clients' internal/terms. Pure: no files, no screen, no clock.
package io.github.ivenge.sleutel.core

/** The kinds, from the widest to the narrowest (§2.2). */
enum class Kind(val id: String) {
    COMMANDS("commands"), INPUT("input"), FILES("files"), SCREEN("screen");

    companion object {
        val all = entries.toList()
        fun of(id: String): Kind = entries.firstOrNull { it.id == id } ?: throw IllegalArgumentException("no kind $id")
    }
}

/** The scopes of a kind: Off (the default), Ask every time, Allow without asking until… (a standing grant). */
enum class Scope(val id: String) {
    OFF("off"), ASK("ask"), ALLOW("allow");

    companion object { fun of(id: String?): Scope = entries.firstOrNull { it.id == id } ?: OFF }
}

/** The term of one kind; for Allow when it was set and until when it holds (ms), the prefixes of commands, the apps. */
data class Grant(
    val scope: Scope = Scope.OFF, val set: Long = 0, val until: Long = 0,
    val prefixes: List<String>? = null, val apps: List<String>? = null,
)

data class Terms(
    val commands: Grant = Grant(), val input: Grant = Grant(), val files: Grant = Grant(), val screen: Grant = Grant(),
    val paused: Boolean = false, val cloned: Boolean = false,
) {
    fun of(kind: Kind): Grant = when (kind) { Kind.COMMANDS -> commands; Kind.INPUT -> input; Kind.FILES -> files; Kind.SCREEN -> screen }
    fun with(kind: Kind, g: Grant): Terms = when (kind) {
        Kind.COMMANDS -> copy(commands = g); Kind.INPUT -> copy(input = g); Kind.FILES -> copy(files = g); Kind.SCREEN -> copy(screen = g)
    }
}

/** The rest of the Terms screen, kept with the terms: making most of them wider widens what Sleutel may do (§2.8). */
data class Settings(
    val questionSeconds: Int = 60, val chatMinutes: Int = 15, val hideSecrets: Boolean = true,
    val blanked: List<String> = emptyList(), val stayConnected: Boolean = true, val leaveTypedOut: Boolean = false, val logDays: Int = 30,
    val folders: List<Folder> = emptyList(),
)

data class TermsFile(val terms: Terms, val settings: Settings) {
    /** Every kind Off and paused: what a change the app did not make leaves (§2.8). */
    fun off(): TermsFile = copy(terms = Terms(paused = true))

    companion object {
        /** The terms of a new pairing: everything Off (§1.3), and the settings of §1.9. */
        fun defaults() = TermsFile(Terms(), Settings())
    }
}

/**
 * A job as decide reads it (PROTOCOL.md, Deciding). changeable: the file the command's first word runs is one other commands
 * can change. filesOpen: Files may write on this phone without a question now (a standing grant of Files, or a chat grant of
 * Files in any chat, with a folder chosen). filesWrote: when Files last wrote on this phone without a question (ms; 0: never;
 * the app keeps it with its terms).
 */
data class Job(
    val kind: Kind, val command: String = "", val shell: String = "bash", val chat: String = "",
    val tainted: List<String> = emptyList(), val changeable: Boolean = false, val filesOpen: Boolean = false, val filesWrote: Long = 0,
)

/** What the phone found for one step: the app there, a terminal and the text typed into it, the lock, a blanked app, the app itself. */
data class Step(
    val app: String? = null, val terminal: Boolean = false, val typed: String = "", val locked: Boolean = false,
    val secureDesktop: Boolean = false, val elevated: Boolean = false, val blanked: Boolean = false, val own: Boolean = false,
    val asked: String? = null,
)

/** refuse with its reason, allow by a standing or a chat grant, or ask. */
data class Decision(val result: String, val reason: String? = null, val via: String? = null) {
    companion object {
        val ASK = Decision("ask")
        fun refuse(reason: String) = Decision("refuse", reason)
    }
}

/** "Allow this chat for N minutes", chosen at a question: one chat, one kind, until its end. */
data class ChatGrant(val chat: String, val kind: Kind, val until: Long)

/** The chat grants, in memory only: they end at their time, and earlier at Stop, Pause, unpairing and when the app ends. */
class ChatGrants {
    private val list = ArrayList<ChatGrant>()

    @Synchronized fun add(chat: String, kind: Kind, now: Long, durationMs: Long) {
        if (chat.isEmpty()) return
        list.removeAll { it.until <= now || (it.chat == chat && it.kind == kind) }
        list += ChatGrant(chat, kind, now + durationMs.coerceIn(0, 3_600_000)) // 5, 15 or 60 minutes: never more
    }

    @Synchronized fun list(now: Long): List<ChatGrant> { list.removeAll { it.until <= now }; return list.toList() }
    fun holds(chat: String, kind: Kind, now: Long) = list(now).any { it.chat == chat && it.kind == kind }
    @Synchronized fun endAll() = list.clear()

    /** The grants as decide reads them for a job: for a line typed in Sleutel's terminal, the AI's grant of its chat counts too. */
    fun forJob(chat: String, from: String, now: Long): List<ChatGrant> {
        val key = chatOf(chat, from)
        val all = list(now)
        return if (key == chat) all else all + all.filter { it.chat == chat }.map { it.copy(chat = key) }
    }

    companion object {
        /** The chat a grant counts for: a line typed in Sleutel's terminal names no chat and says nothing of the AI, so its grant is its own. */
        fun chatOf(chat: String, from: String) = if (from == "terminal" && chat.isNotEmpty()) "terminal:$chat" else chat
    }
}

object Decide {
    private const val DAY = 86_400_000L
    const val MAX_STANDING = DAY
    const val MAX_STANDING_LONG = 30 * DAY

    /** The longest a standing grant of this kind may last: 30 days for files and for commands whose every prefix is ok, else 24 hours. */
    fun maxOf(kind: Kind, g: Grant, shell: String): Long = when {
        kind == Kind.FILES -> MAX_STANDING_LONG
        kind == Kind.COMMANDS && !g.prefixes.isNullOrEmpty() && g.prefixes.all { Plain.longPrefix(it, shell) } -> MAX_STANDING_LONG
        else -> MAX_STANDING
    }

    private fun standingHolds(g: Grant, kind: Kind, shell: String, now: Long) = g.scope == Scope.ALLOW && g.until > now && g.until - g.set <= maxOf(kind, g, shell)

    // A command that names its program by a name the shell looks up and finds a file there that commands can change: another
    // command allowed without asking may have put it there, and it is not the program the person listed.
    private fun planted(job: Job): Boolean {
        val words = Plain.words(job.command, job.shell)
        return job.changeable && !words.isNullOrEmpty() && !Plain.hasFolder(words[0], job.shell)
    }

    /** decide(terms, grants, job, step, now) of §2.3, in its order. */
    fun decide(t: Terms, grants: List<ChatGrant>, job: Job, step: Step, now: Long): Decision {
        val g = t.of(job.kind)
        when {
            t.paused -> return Decision.refuse("paused")
            t.cloned -> return Decision.refuse("cloned")
            g.scope == Scope.OFF -> return Decision.refuse("off")
        }
        val cmd = t.of(Kind.COMMANDS)
        if (step.terminal && cmd.scope == Scope.OFF) return Decision.refuse("terminal")
        for ((on, reason) in listOf(step.locked to "locked", step.secureDesktop to "secure-desktop", step.elevated to "elevated", step.blanked to "blanked", step.own to "own")) {
            if (on) return Decision.refuse(reason)
        }
        if (g.scope == Scope.ALLOW && g.apps != null && step.app != null && step.app !in g.apps) return Decision.refuse("not-in-apps")
        if (step.asked != null && (step.app == null || step.app != step.asked)) return Decision.refuse("changed")
        val text = job.command.ifEmpty { step.typed }
        val flagged = (job.kind == Kind.COMMANDS || step.terminal) && Risk.of(text, job.shell).isNotEmpty()
        var standing = standingHolds(g, job.kind, job.shell, now) && job.tainted.isEmpty() && !flagged
        // While Files may write without asking, a file it wrote can change what any granted command does (its Makefile, the
        // script it is given, the program itself in a chosen folder), whatever the first word names: a grant of some
        // commands would then be one of any command, so it allows nothing without a question. So too once Files wrote
        // without a question at or after the grant was set: what it wrote is still there when Files asks again, until the
        // person gives the grant again, which sets it anew, on the app's own screen.
        if (standing && job.kind == Kind.COMMANDS && !g.prefixes.isNullOrEmpty()) {
            val wroteSince = job.filesWrote != 0L && job.filesWrote >= g.set
            standing = g.prefixes.any { Plain.grantable(it, job.shell) && Plain.matches(it, job.command, job.shell) } && !planted(job) && !job.filesOpen && !wroteSince
        }
        if (standing && step.terminal) standing = standingHolds(cmd, Kind.COMMANDS, job.shell, now) && cmd.prefixes.isNullOrEmpty()
        if (standing) return Decision("allow", via = "standing")
        fun chat(kind: Kind) = job.chat.isNotEmpty() && grants.any { it.chat == job.chat && it.kind == kind && it.until > now }
        if (chat(job.kind) && !flagged && (!step.terminal || chat(Kind.COMMANDS))) return Decision("allow", via = "chat")
        return Decision.ASK
    }
}

/** An answer to a question on the phone: once, chat (the chat grant is kept), no, or timeout (nobody answered: a No). */
enum class Answer(val id: String) {
    ONCE("once"), CHAT("chat"), NO("no"), TIMEOUT("timeout");

    fun allows() = this == ONCE || this == CHAT

    companion object { fun of(id: String): Answer? = entries.firstOrNull { it.id == id } }
}

/** The steps the one question of a batch names, and what became of each step: done, denied, timeout, refused:<reason>, not-done. */
data class BatchPlan(val question: List<Int>, val steps: List<String>)

object Batch {
    /** A batch step by step (§2.3, vectors/batch.json): at the first step that asks, one question covers every later step that asks; a No ends it. */
    fun plan(decisions: List<Decision>, answer: Answer?): BatchPlan {
        val question = ArrayList<Int>()
        val steps = ArrayList<String>()
        var stopped = false
        var asked = false
        for ((i, d) in decisions.withIndex()) {
            when {
                stopped -> steps += "not-done"
                d.result == "refuse" -> { steps += "refused:" + d.reason; stopped = true }
                d.result == "allow" -> steps += "done"
                else -> {
                    if (!asked) {
                        asked = true
                        for (k in i until decisions.size) if (decisions[k].result == "ask") question += k
                    }
                    if (answer?.allows() == true) steps += "done" else {
                        steps += if (answer == Answer.TIMEOUT) "timeout" else "denied"
                        stopped = true
                    }
                }
            }
        }
        return BatchPlan(question, steps)
    }
}

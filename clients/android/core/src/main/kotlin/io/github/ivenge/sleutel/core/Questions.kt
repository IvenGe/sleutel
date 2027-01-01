// The question on the phone (DESIGN device-control §1.6, §2.8, §6.5): its texts for a command, the screen and a batch
// of tapping and typing, with its three answers and Don't allow as the default; the heads-up notification that
// announces it, whose only action is Don't allow and whose lock-screen text names nothing; and QuestionGate, the rule by
// which the question screen takes an answer: a real touch only, never performClick, never while covered or in its first
// second. No answer is a No.
package io.github.ivenge.sleutel.core

/** What the question names of a job: the chat's title, where what it brings back goes, who sent it, what the chat has read from outside. */
data class JobInfo(val chatTitle: String, val to: String, val from: String, val tainted: List<String>)

data class Question(
    val title: String, val lines: List<String>, val box: Shown?, val notes: List<String>, val buttons: List<String>,
    val footer: String, val timeoutMs: Long, val defaultButton: Int = 2,
)

/** A step the question names, with the app it meets now (its label) and whether that app is a terminal (Termux). */
data class StepFacts(val step: BatchStep, val app: String? = null, val terminal: Boolean = false)

data class Notice(val title: String, val text: String, val publicText: String, val actions: List<String>)

object Questions {
    const val CHANNEL = "Questions from Sleutel"
    const val PUBLIC_TEXT = "Sleutel asks something on this phone"
    const val DONT_ALLOW = "Don't allow"
    const val STOPS_IF_CHANGED = "Sleutel stops if another app is there by then."

    private val taintWords = mapOf("sandbox" to "the output of a sandbox", "device" to "the output of another device", "web" to "a web page", "files" to "an attached file")

    /** The button's answer: Allow once (or Allow these N), Allow this chat for N minutes, Don't allow. */
    fun answerOf(button: Int): Answer = when (button) { 0 -> Answer.ONCE; 1 -> Answer.CHAT; else -> Answer.NO }

    private fun to(j: JobInfo) = if (j.to.isNotEmpty()) Show.oneLine(j.to) else "the AI of the chat"

    private fun buttons(first: String, s: Settings) = listOf(first, "Allow this chat for ${s.chatMinutes} minutes", DONT_ALLOW)
    private fun footer(s: Settings) = "If you don't answer within ${s.questionSeconds} seconds, the answer is No."

    fun taintLine(j: JobInfo): String {
        if (j.tainted.isEmpty()) return ""
        return "This chat has read text from outside this phone (" + j.tainted.mapNotNull { taintWords[it] }.joinToString(", ") + "). Such text can carry instructions that are not yours."
    }

    /** Why a command that a standing grant with prefixes would allow is asked: Termux's programs are files other commands can change. */
    fun plantedNote(word: String) = "Sleutel asks although you allowed commands that start with “${Show.oneLine(word)}”, because the programs in Termux are files that other commands can change."

    fun command(j: JobInfo, host: String, command: String, s: Settings, planted: String? = null): Question {
        val first = if (j.from == "terminal") "Sleutel says this was typed in its terminal, not by the AI."
        else "For the chat “${Show.oneLine(j.chatTitle)}”, from ${Show.oneLine(host)}. What it prints goes to ${to(j)}."
        val box = Show.show(command)
        val notes = ArrayList(box.warnings)
        Risk.line(Risk.of(command, "bash")).takeIf { it.isNotEmpty() }?.let { notes += it }
        planted?.let { notes += plantedNote(it) }
        taintLine(j).takeIf { it.isNotEmpty() }?.let { notes += it }
        return Question("Sleutel asks to run a command", listOf(first, "Termux, in ~:"), box, notes, buttons("Allow once", s), footer(s), s.questionSeconds * 1000L)
    }

    private fun blankedLine(names: List<String>) = if (names.isEmpty()) "" else "Blanked apps stay black: " + names.joinToString(", ") { Show.oneLine(it) } + "."

    fun screen(j: JobInfo, s: Settings, blankedNames: List<String>): Question {
        val lines = arrayListOf("For the chat “${Show.oneLine(j.chatTitle)}”. A screenshot of the whole screen goes to ${to(j)}.")
        blankedLine(blankedNames).takeIf { it.isNotEmpty() }?.let { lines += it }
        val notes = listOfNotNull(taintLine(j).takeIf { it.isNotEmpty() })
        return Question("Sleutel asks to see your screen", lines, null, notes, buttons("Allow once", s), footer(s), s.questionSeconds * 1000L)
    }

    private fun count(n: Int, one: String) = if (n == 1) "1 $one" else "$n ${one}s"

    /** A step as the question names it, in phone words (§1.6): Tap, Long-press, Swipe, Type, Press. */
    fun describe(f: StepFacts): String {
        val s = f.step
        val app = f.app?.let { Show.oneLine(it) }
        val inApp = app?.let { ", in $it" } ?: ""
        fun at(c: Pair<Int, Int>) = "${c.first}, ${c.second}"
        return when (s.action) {
            "left_click" -> "Tap at ${at(s.coordinate!!)}$inApp"
            "double_click" -> "Double-tap at ${at(s.coordinate!!)}$inApp"
            "triple_click" -> "Triple-tap at ${at(s.coordinate!!)}$inApp"
            "right_click" -> "Long-press at ${at(s.coordinate!!)}$inApp"
            "left_click_drag" -> "Swipe from ${at(s.start!!)} to ${at(s.coordinate!!)}$inApp"
            "scroll" -> "Scroll ${s.direction}" + (if (s.amount > 0) " ${s.amount}" else "") + (s.coordinate?.let { " at ${at(it)}" } ?: "") + inApp
            "type" -> "Type ${count(s.text.codePointCount(0, s.text.length), "character")}" + (app?.let { " into $it" } ?: "") + ": " + s.text.replace("\n", "⟦U+000A⟧") +
                (if (f.terminal) " ⟵ typing into a terminal runs commands" else "")
            "key" -> "Press ${s.keys.joinToString(" ")}" + (if (s.repeat > 1) " ${s.repeat} times" else "") + (app?.let { " in $it" } ?: "")
            "screenshot" -> "Take a screenshot"
            "zoom" -> "Look closer at ${s.region!![0]}, ${s.region[1]} to ${s.region[2]}, ${s.region[3]}"
            "screen_text" -> "Read the text of the screen"
            "wait" -> "Wait " + count(((s.durationMs + 500) / 1000).toInt(), "second")
            else -> s.action
        }
    }

    /** The one question of a batch: each step it covers, numbered as in the batch, with the app it meets now. */
    fun batch(j: JobInfo, steps: List<StepFacts>, asked: List<Int>, s: Settings, blankedNames: List<String>): Question {
        val lines = asked.map { "${it + 1}. ${describe(steps[it])}" }
        val box = Show.show(lines.joinToString("\n"))
        val acts = asked.any { steps[it].step.kind == Kind.INPUT }
        val sees = asked.any { steps[it].step.kind == Kind.SCREEN }
        val flagged = asked.filter { steps[it].terminal && steps[it].step.action == "type" }.flatMap { Risk.of(steps[it].step.text, "bash") }
        if (!acts) {
            val sq = screen(j, s, blankedNames)
            return Question(sq.title, sq.lines, box, box.warnings + listOfNotNull(taintLine(j).takeIf { it.isNotEmpty() }),
                buttons(if (asked.size > 1) "Allow these ${asked.size}" else "Allow once", s), footer(s), s.questionSeconds * 1000L)
        }
        val head = arrayListOf("For the chat “${Show.oneLine(j.chatTitle)}”:")
        if (sees) blankedLine(blankedNames).takeIf { it.isNotEmpty() }?.let { head += it }
        val notes = ArrayList(box.warnings)
        Risk.line(flagged).takeIf { it.isNotEmpty() }?.let { notes += it }
        taintLine(j).takeIf { it.isNotEmpty() }?.let { notes += it }
        notes += STOPS_IF_CHANGED
        return Question("Sleutel asks to tap and type", head, box, notes, buttons(if (asked.size > 1) "Allow these ${asked.size}" else "Allow once", s), footer(s), s.questionSeconds * 1000L)
    }

    /** The heads-up notification that announces a question: tapping it opens the question screen; Allow is never one of its actions. */
    fun notification(j: JobInfo) = Notice("Sleutel asks", "Sleutel asks about the chat “${Show.oneLine(j.chatTitle)}”. Tap to answer.", PUBLIC_TEXT, listOf(DONT_ALLOW))

    /** Every fixed text of the questions, for the test that none shouts. */
    fun all(): List<String> {
        val j = JobInfo("Plan the trip", "Anthropic", "model", listOf("sandbox", "device", "web", "files"))
        val s = Settings()
        val q = listOf(command(j, "sleutel.example.org", "ls", s, planted = "ls"), command(j.copy(from = "terminal"), "h", "ls", s), screen(j, s, listOf("1Password")))
        return q.flatMap { listOf(it.title, it.footer) + it.lines + it.notes + it.buttons } + listOf(CHANNEL, PUBLIC_TEXT, STOPS_IF_CHANGED, notification(j).text, plantedNote("ls"))
    }
}

/**
 * Whether a touch on the question screen answers it (§2.8): only a real touch (a finger, a stylus or a mouse), pressed and
 * let go on the same button, at least a second after the screen came to the front, while nothing covers it
 * (FLAG_WINDOW_IS_OBSCURED, FLAG_WINDOW_IS_PARTIALLY_OBSCURED) and not sent through accessibility. A click that comes
 * through performClick, as another accessibility service would send one, answers nothing. The numbers are Android's
 * MotionEvent constants; the Android layer hands them over as they are.
 */
class QuestionGate(shownAt: Long) {
    data class Touch(val down: Boolean, val atMs: Long, val toolType: Int, val flags: Int, val button: Int)

    private var since = shownAt
    private var visible = true
    private var pressed: Int? = null

    fun click(@Suppress("UNUSED_PARAMETER") button: Int): Answer? = null

    @Synchronized fun hidden(@Suppress("UNUSED_PARAMETER") atMs: Long) { visible = false; pressed = null }
    @Synchronized fun shown(atMs: Long) { visible = true; since = atMs; pressed = null }

    @Synchronized fun touch(t: Touch): Answer? = pressed(t)?.let(Questions::answerOf)

    /**
     * The button a touch pressed, by the rule above, or null: the app's confirmations (Pair, Resume, a widening of the
     * terms, Unpair, clearing the log) take their two buttons by it, as the question screen its three.
     */
    @Synchronized fun pressed(t: Touch): Int? {
        val real = visible && t.flags and (FLAG_OBSCURED or FLAG_PARTLY_OBSCURED or FLAG_FROM_ACCESSIBILITY) == 0 && t.toolType in REAL_TOOLS
        if (!real) { pressed = null; return null }
        if (t.down) { pressed = if (t.atMs - since >= QUIET_MS) t.button else null; return null }
        val p = pressed
        pressed = null
        return if (p != null && p == t.button) p else null
    }

    fun timedOut() = Answer.TIMEOUT

    companion object {
        const val QUIET_MS = 1000L
        const val TOOL_UNKNOWN = 0
        const val TOOL_FINGER = 1
        const val TOOL_STYLUS = 2
        const val TOOL_MOUSE = 3
        const val FLAG_OBSCURED = 0x1
        const val FLAG_PARTLY_OBSCURED = 0x2
        /** MotionEvent's flag of an event an accessibility service sent (hidden in the SDK; Android sets it since 12). */
        const val FLAG_FROM_ACCESSIBILITY = 0x800
        private val REAL_TOOLS = setOf(TOOL_FINGER, TOOL_STYLUS, TOOL_MOUSE)
    }
}

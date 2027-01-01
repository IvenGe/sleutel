// The question on the phone (DESIGN device-control §1.6, §2.8, §6.5): its texts for a command, the screen and a batch
// of tapping and typing, with its three answers and Don't allow as the default; the heads-up notification that
// announces it, whose only action is Don't allow and whose text names no chat and no command; and QuestionGate, the rule by
// which the question screen takes an answer: a real touch only, pressed and let go on one button with one finger, never
// performClick, never while covered or in its first second, and on Android 11 only Don't allow while another service
// that can tap is on (Android 11 does not mark its touches). No answer is a No.
package io.github.ivenge.sleutel.core

/** What the question names of a job: the chat's title, where what it brings back goes, who sent it, what the chat has read from outside. */
data class JobInfo(val chatTitle: String, val to: String, val from: String, val tainted: List<String>)

data class Question(
    val title: String, val lines: List<String>, val box: Shown?, val notes: List<String>, val buttons: List<String>,
    val footer: String, val timeoutMs: Long, val defaultButton: Int = 2,
)

/** A step the question names, with the app it meets now (its label), whether that app is a terminal (Termux), and whether the step touches the soft keyboard that types into that app. */
data class StepFacts(val step: BatchStep, val app: String? = null, val terminal: Boolean = false, val keyboard: Boolean = false)

data class Notice(val title: String, val text: String, val publicText: String, val actions: List<String>)

object Questions {
    const val CHANNEL = "Questions from Sleutel"
    const val PUBLIC_TEXT = "Sleutel asks something on this phone"
    const val DONT_ALLOW = "Don't allow"
    const val STOPS_IF_CHANGED = "Sleutel stops if another app is there by then."
    const val TERMINAL_NOTE = " ⟵ typing into a terminal runs commands"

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

    /** Why a command that a standing grant with prefixes would allow is asked: Files may write without asking, and a file can change what it does. */
    fun filesOpenNote(word: String) = "Sleutel asks although you allowed commands that start with “${Show.oneLine(word)}”, because Files may write in your folders without asking now, and a file there can change what “${Show.oneLine(word)}” does."

    /** The note when a grant of some commands asks because Files wrote without a question after it was set: a new end time sets it anew. */
    fun filesWroteNote(word: String) = "Sleutel asks although you allowed commands that start with “${Show.oneLine(word)}”, because Files wrote in your folders without asking after you allowed them, and a file there can change what “${Show.oneLine(word)}” does. Give that grant a new end time in Terms to let it hold again."

    fun command(j: JobInfo, host: String, command: String, s: Settings, planted: String? = null, filesOpen: String? = null, filesWrote: String? = null): Question {
        val first = if (j.from == "terminal") "Sleutel says this was typed in its terminal, not by the AI."
        else "For the chat “${Show.oneLine(j.chatTitle)}”, from ${Show.oneLine(host)}. What it prints goes to ${to(j)}."
        val box = Show.show(command)
        val notes = ArrayList(box.warnings)
        Risk.line(Risk.of(command, "bash")).takeIf { it.isNotEmpty() }?.let { notes += it }
        planted?.let { notes += plantedNote(it) }
        filesOpen?.let { notes += filesOpenNote(it) }
        filesWrote?.let { notes += filesWroteNote(it) }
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

    /** A step as the question names it, in phone words (§1.6): Tap, Long-press, Swipe, Type, Press; a touch on the soft keyboard says it types, and into which app. */
    fun describe(f: StepFacts): String {
        val s = f.step
        val app = f.app?.let { Show.oneLine(it) }
        val inApp = if (f.keyboard) " on the keyboard" + (app?.let { ", typing into $it" } ?: "") + (if (f.terminal) TERMINAL_NOTE else "")
            else app?.let { ", in $it" } ?: ""
        fun at(c: Pair<Int, Int>) = "${c.first}, ${c.second}"
        return when (s.action) {
            "left_click" -> "Tap at ${at(s.coordinate!!)}$inApp"
            "double_click" -> "Double-tap at ${at(s.coordinate!!)}$inApp"
            "triple_click" -> "Triple-tap at ${at(s.coordinate!!)}$inApp"
            "right_click" -> "Long-press at ${at(s.coordinate!!)}$inApp"
            "left_click_drag" -> "Swipe from ${at(s.start!!)} to ${at(s.coordinate!!)}$inApp"
            "scroll" -> "Scroll ${s.direction}" + (if (s.amount > 0) " ${s.amount}" else "") + (s.coordinate?.let { " at ${at(it)}" } ?: "") + inApp
            "type" -> "Type ${count(s.text.codePointCount(0, s.text.length), "character")}" + (app?.let { " into $it" } ?: "") + ": " + s.text.replace("\n", "⟦U+000A⟧") +
                (if (f.terminal) TERMINAL_NOTE else "")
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

    /**
     * The question of a files job (§1.6; PROTOCOL.md, Files), as the Go client's FilesQuestionFor: what happens to each file
     * it asks about, literally, the chat and where what is read goes, the text a write brings in its box, and the three
     * answers. todo are the items it asks about, with what each looked like (the size a write brings or replaces).
     */
    fun files(j: JobInfo, host: String, items: List<FileItem>, todo: List<Int>, looks: Map<Int, FileDisk.Look>, s: Settings): Question {
        fun size(i: Int) = if (items[i].op == "write") items[i].bytes.size.toLong() else looks[i]?.size ?: 0
        fun replaces(i: Int) = maxOf(looks[i]?.replaces ?: -1, 0)
        val reads = todo.any { items[it].op != "write" && items[it].forWhat != "download" }
        val downloads = todo.any { items[it].op == "read" && items[it].forWhat == "download" }
        var chat = "For the chat “${Show.oneLine(j.chatTitle)}”, from ${Show.oneLine(host)}."
        when {
            reads -> chat += " What Sleutel reads goes to ${to(j)}."
            downloads -> chat += " Sleutel says the file goes to your browser, not to the AI."
        }
        val lines = arrayListOf(chat)
        val notes = ArrayList<String>()
        var title: String
        var first = "Allow once"
        if (todo.size == 1) {
            val i = todo[0]
            val (line, note, _) = Files.words(items[i], size(i), replaces(i))
            title = Show.oneLine(line)
            items[i].attachment?.let { lines += "It writes the file “${Show.oneLine(it.name)}” that was attached to the chat." }
            if (note.isNotEmpty()) notes += Show.oneLine(note)
        } else {
            title = "Sleutel wants to use ${todo.size} files in your folders"
            first = "Allow these ${todo.size}"
            for ((n, i) in todo.withIndex()) lines += "${n + 1}. " + Show.oneLine(Files.words(items[i], size(i), replaces(i)).third)
        }
        // The text a write brings is shown in full, as a command is: through show(), in a box.
        val texts = todo.filter { items[it].op == "write" && items[it].text != null }
        var box: Shown? = null
        if (texts.isNotEmpty()) {
            val b = StringBuilder()
            for ((n, i) in texts.withIndex()) {
                if (texts.size > 1) { if (n > 0) b.append('\n'); b.append("── ").append(Files.place(items[i]).second).append(" ──\n") }
                b.append(items[i].text)
            }
            box = Show.show(b.toString())
            notes += box.warnings
        }
        taintLine(j).takeIf { it.isNotEmpty() }?.let { notes += it }
        return Question(title, lines, box, notes, buttons(first, s), footer(s), s.questionSeconds * 1000L)
    }

    /**
     * The heads-up notification that announces a question: tapping it opens the question screen; Allow is never one of
     * its actions. It names no chat and no command, because Android shows a notification's text on the lock screen unless
     * the person chose to hide sensitive content; the question screen, which needs an unlocked phone, names them.
     */
    fun notification() = Notice("Sleutel asks", "$PUBLIC_TEXT. Tap to answer.", PUBLIC_TEXT, listOf(DONT_ALLOW))

    /** Every fixed text of the questions, for the test that none shouts. */
    fun all(): List<String> {
        val j = JobInfo("Plan the trip", "Anthropic", "model", listOf("sandbox", "device", "web", "files"))
        val s = Settings()
        val read = FileItem("read", "Documents", "notes.md")
        val write = FileItem("write", "Documents", "Sleutel out/report.md", text = "# Report", bytes = "# Report".toByteArray())
        val q = listOf(command(j, "sleutel.example.org", "ls", s, planted = "ls"), command(j.copy(from = "terminal"), "h", "ls", s), screen(j, s, listOf("1Password")),
            files(j, "h", listOf(read), listOf(0), emptyMap(), s), files(j, "h", listOf(read, write), listOf(0, 1), mapOf(1 to FileDisk.Look(8, 3000)), s),
            files(j, "h", listOf(read.copy(forWhat = "download")), listOf(0), mapOf(0 to FileDisk.Look(12)), s))
        return q.flatMap { listOf(it.title, it.footer) + it.lines + it.notes + it.buttons } + listOf(CHANNEL, PUBLIC_TEXT, STOPS_IF_CHANGED, notification().text, plantedNote("ls"), filesOpenNote("make"), filesWroteNote("make"))
    }
}

/**
 * Whether a touch on the question screen answers it (§2.8): only a real touch (a finger, a stylus or a mouse), pressed and
 * let go on the same button with one finger that never left it, at least a second after the screen came to the front,
 * while nothing covers it (FLAG_WINDOW_IS_OBSCURED, FLAG_WINDOW_IS_PARTIALLY_OBSCURED) and not sent through accessibility.
 * A click that comes through performClick, as another accessibility service would send one, answers nothing. only, when
 * set, is the one button a touch may press (Don't allow, Cancel): on Android 11 another service's taps look like the
 * person's. The numbers are Android's MotionEvent constants; the Android layer hands them over as they are.
 */
class QuestionGate(shownAt: Long, private val only: Int? = null) {
    /** A touch on a button: down or up (neither: a move), when, its tool and flags, the button, and whether one finger is on that button. */
    data class Touch(val down: Boolean, val atMs: Long, val toolType: Int, val flags: Int, val button: Int, val inside: Boolean = true, val moving: Boolean = false)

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
        // Android gives the press's ACTION_UP to the button that took its ACTION_DOWN wherever the finger is let go: a
        // finger that slid off (onto Don't allow, say), a second finger or a press Android cancelled ends the press.
        if (!real || !t.inside) { pressed = null; return null }
        if (t.moving) return null
        if (t.down) { pressed = if (t.atMs - since >= QUIET_MS) t.button else null; return null }
        val p = pressed
        pressed = null
        return if (p != null && p == t.button && (only == null || p == only)) p else null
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
        const val ACTION_DOWN = 0
        const val ACTION_UP = 1
        const val ACTION_MOVE = 2
        const val ACTION_CANCEL = 3
        const val ACTION_OUTSIDE = 4
        const val ACTION_POINTER_DOWN = 5
        const val ACTION_POINTER_UP = 6

        /**
         * A MotionEvent on a w×h button as the gate reads it: its masked action, its number of pointers and where the first
         * is in the button's own pixels. A second finger, a cancel and a touch outside end the press; hover and the like
         * are no touch (null).
         */
        fun touchOf(action: Int, pointers: Int, x: Float, y: Float, w: Int, h: Int, atMs: Long, toolType: Int, flags: Int, button: Int): Touch? {
            val inside = pointers == 1 && x >= 0f && y >= 0f && x < w && y < h
            return when (action) {
                ACTION_DOWN -> Touch(true, atMs, toolType, flags, button, inside)
                ACTION_UP -> Touch(false, atMs, toolType, flags, button, inside)
                ACTION_MOVE -> Touch(false, atMs, toolType, flags, button, inside, moving = true)
                ACTION_CANCEL, ACTION_OUTSIDE, ACTION_POINTER_DOWN, ACTION_POINTER_UP -> Touch(false, atMs, toolType, flags, button, inside = false, moving = true)
                else -> null
            }
        }
    }
}

/** Another accessibility service the person turned on, as Android lists it: its name and whether it may tap (CAPABILITY_CAN_PERFORM_GESTURES). */
data class OtherService(val name: String, val taps: Boolean)

/**
 * Android 12 marks a touch an accessibility service sent (FLAG_FROM_ACCESSIBILITY), so the question screen drops it;
 * Android 11 does not, so while another service that may tap is on, the app's questions and confirmations take only
 * their No, and say why.
 */
object OtherTaps {
    const val MARKED_SINCE = 31

    /** The service whose taps the app cannot tell from the person's on this Android, or null. */
    fun unmarked(sdk: Int, others: List<OtherService>): OtherService? = if (sdk >= MARKED_SINCE) null else others.firstOrNull { it.taps }

    fun words(name: String, button: String) = "Android 11 does not let Sleutel tell taps of ${Show.oneLine(name)} from yours, so only $button works while it is on."
}

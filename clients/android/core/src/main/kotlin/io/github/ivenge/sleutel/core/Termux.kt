// Commands on the phone run in Termux through its RUN_COMMAND intent (DESIGN device-control §6.5, research-platforms
// §1.1): the intent's extras as Termux reads them, the wrapper that gives a command a session and a process group of its
// own and writes the group's id to ~/.sleutel/<job>.pid, the second intent that ends that group (TERM, then KILL after 2
// s) for Stop and the time limit, and what Termux hands back, cut and hidden as the Go client's shell does. Termux runs
// under another user id, so the app can read none of its files: all it knows comes back through the result intent.
package io.github.ivenge.sleutel.core

/** An intent to start Termux's RunCommandService; the Android layer adds the PendingIntent for the result. */
class TermuxCall(val action: String, val pkg: String, val service: String, val extras: Map<String, Any>)

/** What Termux's result bundle holds (its keys: stdout, stderr, exitCode, err, errmsg, stdout_original_length, stderr_original_length). */
data class TermuxResult(
    val stdout: String = "", val stderr: String = "", val exitCode: Int? = null, val err: Int = -1, val errmsg: String = "",
    val stdoutOriginalLength: Int = -1, val stderrOriginalLength: Int = -1,
)

/** A command's output as the result carries it (PROTOCOL.md, A result): left is 0 on a phone, which cannot see Termux's processes. */
data class RunOutput(val text: String, val exit: Int, val ms: Long, val timedOut: Boolean, val clipped: Boolean, val hidden: Int, val binary: Boolean, val left: Int = 0)

// Termux's own fixed paths (its package's files), which its RUN_COMMAND intent asks for as they are: no storage of this app.
@Suppress("SdCardPath")
object Termux {
    const val PACKAGE = "com.termux"
    const val SERVICE = "com.termux.app.RunCommandService"
    const val ACTION = "com.termux.RUN_COMMAND"
    const val PERMISSION = "com.termux.permission.RUN_COMMAND"
    const val EXTRA_PATH = "com.termux.RUN_COMMAND_PATH"
    const val EXTRA_ARGUMENTS = "com.termux.RUN_COMMAND_ARGUMENTS"
    const val EXTRA_WORKDIR = "com.termux.RUN_COMMAND_WORKDIR"
    const val EXTRA_BACKGROUND = "com.termux.RUN_COMMAND_BACKGROUND"
    const val EXTRA_PENDING_INTENT = "com.termux.RUN_COMMAND_PENDING_INTENT"
    const val RESULT_BUNDLE = "result"
    const val BASH = "/data/data/com.termux/files/usr/bin/bash"
    const val HOME = "/data/data/com.termux/files/home"
    /** Termux's err when nothing went wrong on its side (Activity.RESULT_OK). */
    const val ERR_NONE = -1
    const val KILL_AFTER_MS = 2000L
    const val MAX_TEXT = 16000

    /**
     * What a phone says of the program a command's first word runs (Job.changeable): every program of Termux is a file
     * that other commands run in Termux can change, and the app cannot look into Termux's files to tell otherwise. So a
     * prefix never holds a standing grant on a phone; the command is asked about, with Questions.plantedNote.
     */
    const val PROGRAMS_CHANGEABLE = true

    const val NO_TERMUX = "Commands on this phone need the Termux app, set up as the Sleutel client app shows."
    const val MAY_STILL_RUN = "the command may still be running in Termux"

    private fun pidFile(job: String): String {
        require(Protocol.isJobId(job)) { "no job id: $job" } // a job id is the only text of the server's that goes into a script
        return "~/.sleutel/$job.pid"
    }

    /** The script Termux's bash runs with the command as $1: a session and process group of its own, whose id is in the pid file. */
    fun wrapper(job: String) = "setsid bash -lc \"\$1\" & echo \$! > ${pidFile(job)}; wait \$!"

    /** Ends the command's group: TERM, then KILL after 2 s; exit 3 when there is no pid file (the command may still run). */
    fun killScript(job: String): String {
        val f = pidFile(job)
        return "p=\$(cat $f) || exit 3; kill -TERM -- \"-\$p\" 2>/dev/null; sleep 2; kill -KILL -- \"-\$p\" 2>/dev/null; rm -f $f; exit 0"
    }

    /** Makes the folder the pid files go in, and takes away those older than a day: sent once when Termux is set up and at each start. */
    const val PREPARE = "mkdir -p ~/.sleutel && find ~/.sleutel -name 'j-*.pid' -mmin +1440 -delete"

    private fun call(arguments: Array<String>, workdir: String) = TermuxCall(
        ACTION, PACKAGE, SERVICE,
        linkedMapOf(EXTRA_PATH to BASH, EXTRA_ARGUMENTS to arguments, EXTRA_WORKDIR to workdir, EXTRA_BACKGROUND to true),
    )

    /** The intent of a command: bash -c <wrapper> _ <command>, so the command is bash's $1 and never part of a script. */
    fun run(job: String, command: String, workdir: String): TermuxCall = call(arrayOf("-c", wrapper(job), "_", command), workdir)

    fun kill(job: String): TermuxCall = call(arrayOf("-c", killScript(job)), HOME)

    fun prepare(): TermuxCall = call(arrayOf("-c", PREPARE), HOME)

    /** What a stopped command's result says when the kill did not end it for certain (no result, or no pid file). */
    fun stopWords(kill: TermuxResult?): String? = if (kill == null || kill.err != ERR_NONE || kill.exitCode != 0) MAY_STILL_RUN else null

    /** A job's time limit: 1 to 90 seconds, 60 when it names none. */
    fun limitMs(seconds: Int): Long = if (seconds <= 0) 60_000L else seconds.coerceIn(1, 90) * 1000L

    data class Refusal(val reason: String, val words: String)

    /** Termux's own no: allow-external-apps off is no-termux with the design's words; another error of Termux's is a failure in its words. */
    fun refusal(r: TermuxResult): Refusal? {
        if (r.err == ERR_NONE) return null
        if (r.errmsg.contains("allow-external-apps", ignoreCase = true)) return Refusal("no-termux", NO_TERMUX)
        return Refusal("failed", "Termux said: " + Show.oneLine(r.errmsg).take(280))
    }

    fun binaryText(bytes: Int) = "The command printed $bytes bytes that are not text, so they were not sent."

    /** The output to send: stdout then stderr, named when it is not text, keys hidden before it is cut, cut as the page's clipText. */
    fun output(r: TermuxResult, hide: Boolean, ms: Long, timedOut: Boolean): RunOutput {
        val exit = r.exitCode ?: -1
        var text = if (r.stdout.isNotEmpty() && r.stderr.isNotEmpty() && !r.stdout.endsWith("\n")) r.stdout + "\n" + r.stderr else r.stdout + r.stderr
        val bytes = text.toByteArray(Charsets.UTF_8).size
        if (text.contains('\u0000') || text.count { it == '\uFFFD' } * 20 > bytes) return RunOutput(binaryText(bytes), exit, ms, timedOut, clipped = false, hidden = 0, binary = true)
        // Termux keeps the end of what a command printed past its 100 KB; what it left out is said, and a key whose start went with it is hidden.
        val byTermux = maxOf(0, r.stdoutOriginalLength - r.stdout.length) + maxOf(0, r.stderrOriginalLength - r.stderr.length)
        var hidden = 0
        if (hide) {
            val (t, n) = if (byTermux > 0) Redact.hideTail(text) else Redact.hide(text)
            text = t; hidden = n
        }
        if (byTermux > 0) text = "… [$byTermux characters left out by Termux] …\n$text"
        val (cut, clipped) = clip(text)
        return RunOutput(cut, exit, ms, timedOut, clipped = clipped || byTermux > 0, hidden = hidden, binary = false)
    }

    /** The first 55 % and the last 40 % of 16,000 characters (UTF-16 units, as the page counts them), never splitting a character. */
    fun clip(text: String): Pair<String, Boolean> {
        if (text.length <= MAX_TEXT) return text to false
        return slice(text, 0, MAX_TEXT * 55 / 100) + "\n… [" + (text.length - MAX_TEXT) + " characters left out] …\n" + slice(text, text.length - MAX_TEXT * 40 / 100, text.length) to true
    }

    private fun slice(s: String, from: Int, to: Int): String {
        val b = StringBuilder()
        var u = 0
        var i = 0
        while (i < s.length) {
            val cp = s.codePointAt(i)
            val w = Character.charCount(cp)
            if (u >= from && u + w <= to) b.appendCodePoint(cp)
            u += w
            i += w
            if (u >= to) break
        }
        return b.toString()
    }
}

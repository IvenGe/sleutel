// What Sleutel did (DESIGN device-control §1.8, §3.8), as the Go client's internal/logbook: everything that was asked
// and done on this phone, terms changes with where they were made, stops, pauses, pairing and unpairing, one JSON line
// each in the app's private storage. It never leaves the phone, is kept 30 days (1 to 365) and can be cleared; a
// private chat is written without its id or title; typed text is left out (only its length kept) when the person chose.
package io.github.ivenge.sleutel.core

import java.io.File
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** One line of the log. from is model or terminal, or what the app did itself: stop, terms, pairing, restart, server. */
data class LogEntry(
    val t: Long = 0, val chat: String = "", val title: String = "", val private: Boolean = false, val from: String = "",
    val kind: String = "", val act: String = "", val what: String = "", val typed: String = "", val typedLen: Int = 0,
    val decision: String = "", val result: String = "", val event: String = "",
)

class Logbook(private val file: File, private val clock: () -> Long = System::currentTimeMillis) {
    @Volatile var days = 30
    @Volatile var leaveTypedOut = false

    @Synchronized fun add(entry: LogEntry) {
        var e = entry
        if (e.t == 0L) e = e.copy(t = clock())
        if (e.private) e = e.copy(chat = "", title = "A private chat")
        if (leaveTypedOut && e.typed.isNotEmpty()) e = e.copy(typedLen = e.typed.codePointCount(0, e.typed.length), typed = "")
        file.parentFile?.mkdirs()
        file.appendText(Json.write(jsonOf(e)) + "\n", Charsets.UTF_8)
    }

    @Synchronized fun read(): List<LogEntry> {
        if (!file.exists()) return emptyList()
        return file.readLines(Charsets.UTF_8).mapNotNull { line -> try { entryOf(Json.parse(line)) } catch (e: Exception) { null } }.filter { it.t > 0 }
    }

    /** Keeps the lines of the last days. */
    @Synchronized fun trim(keep: Int = days) {
        if (!file.exists()) return
        val cut = clock() - keep.coerceIn(1, 365) * 86_400_000L
        val tmp = File(file.path + ".new")
        tmp.writeText(read().filter { it.t >= cut }.joinToString("") { Json.write(jsonOf(it)) + "\n" }, Charsets.UTF_8)
        if (!tmp.renameTo(file)) { file.delete(); tmp.renameTo(file) }
    }

    @Synchronized fun clear() { file.delete() }

    companion object {
        private val kindNames = mapOf("commands" to "Run commands", "input" to "Tap and type", "files" to "Files", "screen" to "See the screen")
        private val dayFormat = DateTimeFormatter.ofPattern("EEE d MMM", Locale.ENGLISH)
        private val timeFormat = DateTimeFormatter.ofPattern("HH:mm", Locale.ENGLISH)

        private fun jsonOf(e: LogEntry): Map<String, Any?> = linkedMapOf<String, Any?>("t" to e.t).apply {
            for ((k, v) in listOf("chat" to e.chat, "title" to e.title, "from" to e.from, "kind" to e.kind, "act" to e.act, "what" to e.what, "typed" to e.typed,
                "decision" to e.decision, "result" to e.result, "event" to e.event)) if (v.isNotEmpty()) put(k, v)
            if (e.typedLen > 0) put("typedLen", e.typedLen)
        }

        private fun entryOf(v: Any?): LogEntry? {
            val m = v as? Map<*, *> ?: return null
            fun s(k: String) = m[k] as? String ?: ""
            return LogEntry((m["t"] as? Number)?.toLong() ?: 0L, s("chat"), s("title"), false, s("from"), s("kind"), s("act"), s("what"), s("typed"),
                (m["typedLen"] as? Number)?.toInt() ?: 0, s("decision"), s("result"), s("event"))
        }

        /** A line as the app's screen shows it: "Today 14:02   Plan the trip   Run commands   git status …". */
        fun line(e: LogEntry, now: Long, zone: ZoneId): String {
            val t = Instant.ofEpochMilli(e.t).atZone(zone)
            val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
            val day = when (t.toLocalDate()) {
                today -> "Today"
                today.minusDays(1) -> "Yesterday"
                else -> dayFormat.format(t)
            }
            val cols = arrayListOf(day + " " + timeFormat.format(t))
            when {
                e.title.isNotEmpty() -> cols += e.title
                e.from.isNotEmpty() -> cols += "(${e.from})"
            }
            val what = when {
                e.typed.isNotEmpty() && e.what.isNotEmpty() -> e.what + " · typed: " + e.typed
                e.what.isNotEmpty() -> e.what
                e.typed.isNotEmpty() -> "typed ${e.typed.codePointCount(0, e.typed.length)} characters: ${e.typed}"
                e.typedLen > 0 -> "typed ${e.typedLen} characters"
                else -> ""
            }
            for (c in listOf(kindNames[e.kind] ?: "", what, e.decision, e.result, e.event)) if (c.isNotEmpty()) cols += c.replace("\n", " ⏎ ")
            return cols.joinToString("   ")
        }
    }
}

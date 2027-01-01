// The long-poll of the connection (PROTOCOL.md, The routes of a device), as the Go client's internal/proto loop: a job
// as the server sends it, the book of job ids that makes each run once, and the loop that polls with the phone's report,
// acks every job of the last answer in the next poll (also those it refuses), refuses late and shapeless jobs, waits 1
// s, 2, 4 … up to a minute while the server cannot be reached, and ends when the phone was unpaired.
package io.github.ivenge.sleutel.core

/** A job (PROTOCOL.md, A job): its id, the chat it is for, who sent it, where what it brings back goes, what the chat read from outside, and what to do. */
data class ServerJob(
    val id: String, val chatId: String, val chatTitle: String, val private: Boolean, val from: String, val to: String,
    val tainted: List<String>, val created: Long, val expires: Long, val act: Map<String, Any?>,
) {
    val doing: String get() = act["do"] as? String ?: ""
    val command: String get() = act["command"] as? String ?: ""
    val timeout: Int get() = (act["timeout"] as? Number)?.toInt() ?: 0

    companion object {
        /** A job as the server wrote it, with fields of another type read as none; null when it has no id. */
        @Suppress("UNCHECKED_CAST")
        fun of(v: Any?): ServerJob? {
            val m = v as? Map<String, Any?> ?: return null
            val id = m["id"] as? String ?: return null
            val chat = m["chat"] as? Map<String, Any?> ?: emptyMap()
            return ServerJob(
                id, chat["id"] as? String ?: "", chat["title"] as? String ?: "", m["private"] == true, m["from"] as? String ?: "", m["to"] as? String ?: "",
                (m["tainted"] as? List<*>)?.filterIsInstance<String>() ?: emptyList(), (m["created"] as? Number)?.toLong() ?: 0L, (m["expires"] as? Number)?.toLong() ?: 0L,
                m["act"] as? Map<String, Any?> ?: emptyMap(),
            )
        }
    }
}

/** What the job book says of a job that came: run it, it came before (it runs once), it came too late, or it is no job. */
enum class Take { NEW, SEEN, EXPIRED, BAD }

/** The job ids this run took, so that a job sent again (or replayed) never runs twice. */
class Book {
    private val seen = HashMap<String, Long>()
    private val jobId = Regex("j-[0-9a-z]{4,32}")

    @Synchronized fun take(j: ServerJob, now: Long): Take {
        if (!jobId.matches(j.id) || j.expires <= 0) return Take.BAD
        if (j.id in seen) return Take.SEEN
        if (seen.size > 10_000) seen.entries.removeAll { now - it.value > 30 * 60_000L }
        seen[j.id] = now
        return if (now >= j.expires) Take.EXPIRED else Take.NEW
    }
}

/** What the loop hears, for the agent. */
interface LoopHandler {
    /** What the phone says of itself in each poll: shown in the page, never trusted. */
    fun report(): Map<String, Any?>
    fun jobs(jobs: List<ServerJob>)
    fun cancel(ids: List<String>)
    /** The app ended while this job ran: start paused. */
    fun restarted(job: String)
    /** Unpaired: stop everything, delete the key and the terms. */
    fun revoked()
    /** Two programs answer with this key: pause. */
    fun cloned()
    fun connected(on: Boolean)
}

/** The poll loop; sleep(ms) says false, and stopped() true, when the connection is to end. */
class Loop(private val client: Client, private val handler: LoopHandler, private val sleep: (Long) -> Boolean, private val stopped: () -> Boolean, private val book: Book = Book()) {
    private fun refuse(j: ServerJob, reason: String) {
        try { client.post(mapOf("job" to j.id, "status" to "refused", "reason" to reason)) } catch (e: ClientError) { /* the server sends the job again, or ends it itself */ }
    }

    /** Polls until the phone is unpaired (REVOKED) or the loop is stopped (null). */
    fun run(): Why? {
        var acked = emptyList<String>()
        var backoff = 0L
        var online = false
        var cloned = false
        while (!stopped()) {
            val a = try {
                client.call("poll", linkedMapOf("report" to handler.report(), "acked" to acked))
            } catch (e: ClientError) {
                when (e.why) {
                    Why.REVOKED -> { handler.revoked(); return Why.REVOKED }
                    Why.CLONED -> {
                        if (!cloned) { cloned = true; handler.cloned() }
                        if (!sleep(60_000)) return null
                    }
                    else -> {
                        if (online || backoff == 0L) handler.connected(false)
                        online = false
                        backoff = minOf(maxOf(backoff * 2, 1000), 60_000)
                        if (!sleep(backoff)) return null
                    }
                }
                continue
            }
            if (!online) { online = true; handler.connected(true) }
            backoff = 0
            val now = client.serverNow()
            val next = ArrayList<String>()
            val fresh = ArrayList<ServerJob>()
            for (raw in a["jobs"] as? List<*> ?: emptyList<Any?>()) {
                val j = ServerJob.of(raw) ?: continue
                next += j.id
                when (book.take(j, now)) {
                    Take.NEW -> fresh += j
                    Take.EXPIRED -> refuse(j, "expired")
                    Take.BAD -> if (Regex("j-[0-9a-z]{4,32}").matches(j.id)) refuse(j, "bad-job")
                    Take.SEEN -> {}
                }
            }
            acked = next
            (a["restarted"] as? String)?.takeIf { it.isNotEmpty() }?.let { handler.restarted(it) }
            if (fresh.isNotEmpty()) handler.jobs(fresh)
            (a["cancel"] as? List<*>)?.filterIsInstance<String>()?.takeIf { it.isNotEmpty() }?.let { handler.cancel(it) }
        }
        return null
    }
}

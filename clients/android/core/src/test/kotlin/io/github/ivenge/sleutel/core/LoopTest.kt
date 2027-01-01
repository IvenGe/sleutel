// The long-poll of the connection (PROTOCOL.md, The routes of a device): each answer's jobs are acked in the next poll,
// also those the phone refuses; a job id runs once; an expired job is refused as expired and a job of no shape as
// bad-job; a server that cannot be reached is tried again after 1 s, 2, 4 … up to a minute, said once; revoked ends
// the loop, cloned pauses once and waits a minute, and restarted and cancel reach the agent.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class LoopTest {
    private class Heard : LoopHandler {
        val jobs = ArrayList<String>()
        val events = ArrayList<String>()
        override fun report() = mapOf<String, Any?>("paused" to false)
        override fun jobs(jobs: List<ServerJob>) { this.jobs += jobs.map { it.id } }
        override fun cancel(ids: List<String>) { events += "cancel " + ids.joinToString(",") }
        override fun restarted(job: String) { events += "restarted $job" }
        override fun revoked() { events += "revoked" }
        override fun cloned() { events += "cloned" }
        override fun connected(on: Boolean) { events += "connected $on" }
    }

    private fun jobJson(id: String, expires: Long) = """{"id":"$id","chat":{"id":"c1","title":"Plan"},"from":"model","to":"Anthropic","tainted":[],"created":1,"expires":$expires,"act":{"do":"run","command":"ls","timeout":60}}"""

    @Test fun jobsAreAckedInTheNextPollAndRunOnceAndLateOrShapelessOnesAreRefused() {
        val clock = FakeClock(1_000_000)
        val polls = ArrayDeque(listOf(
            """{"jobs":[${jobJson("j-aaaaaaaaaaaa", 2_000_000)},${jobJson("j-bbbbbbbbbbbb", 10)},{"id":"j-cccccccccccc"},{"nothing":1}],"cancel":["j-zzzzzzzzzzzz"],"now":1000000}""",
            """{"jobs":[${jobJson("j-aaaaaaaaaaaa", 2_000_000)}],"cancel":[],"restarted":"j-dddddddddddd","now":1000000}""",
            """{"error":"revoked"}""",
        ))
        val http = FakeHttp { r -> if (r.route() == "poll") { val b = polls.removeFirst(); FakeHttp.json(if (b.contains("revoked")) 401 else 200, b) } else FakeHttp.json(200, """{"ok":true}""") }
        val h = Heard()
        val loop = Loop(Client("https://s.example.org", "pd-k3m9q2x7v1c8a4tz", SoftKey.generate(), http, "0.1.0", clock::read), h, sleep = { true }, stopped = { false })
        assertEquals(Why.REVOKED, loop.run())
        assertEquals("a job sent again runs once", listOf("j-aaaaaaaaaaaa"), h.jobs)
        assertEquals(listOf("connected true", "cancel j-zzzzzzzzzzzz", "restarted j-dddddddddddd", "revoked"), h.events)
        val polled = http.seen.filter { it.route() == "poll" }.map { it.bodyJson() }
        assertEquals(emptyList<String>(), polled[0]["acked"])
        assertEquals("every job of the last answer is acked, also those refused", listOf("j-aaaaaaaaaaaa", "j-bbbbbbbbbbbb", "j-cccccccccccc"), polled[1]["acked"])
        assertEquals(mapOf("paused" to false), polled[0]["report"])
        val refused = http.seen.filter { it.route() == "result" }.map { it.bodyJson() }
        assertEquals(listOf(mapOf("job" to "j-bbbbbbbbbbbb", "status" to "refused", "reason" to "expired"), mapOf("job" to "j-cccccccccccc", "status" to "refused", "reason" to "bad-job")), refused)
    }

    @Test fun aServerThatCannotBeReachedIsTriedAgainLaterAndLaterAndSaidOnce() {
        var fails = 8
        val http = FakeHttp { r ->
            when {
                r.route() != "poll" -> FakeHttp.json(200, "{}")
                fails-- > 0 -> throw IOException("no network")
                fails == -1 -> FakeHttp.json(200, """{"jobs":[],"cancel":[],"now":1}""")
                else -> FakeHttp.json(401, """{"error":"revoked"}""")
            }
        }
        val h = Heard()
        val slept = ArrayList<Long>()
        Loop(Client("https://s.example.org", "pd-k3m9q2x7v1c8a4tz", SoftKey.generate(), http, "0.1.0"), h, sleep = { slept += it; true }, stopped = { false }).run()
        assertEquals(listOf(1000L, 2000L, 4000L, 8000L, 16000L, 32000L, 60000L, 60000L), slept)
        assertEquals("not connected is said once, connected again once", listOf("connected false", "connected true", "revoked"), h.events)
    }

    @Test fun clonedPausesOnceAndWaitsAMinuteBetweenPolls() {
        var n = 0
        val http = FakeHttp { FakeHttp.json(401, """{"error":"cloned"}""") }
        val h = Heard()
        val slept = ArrayList<Long>()
        val r = Loop(Client("https://s.example.org", "pd-k3m9q2x7v1c8a4tz", SoftKey.generate(), http, "0.1.0"), h, sleep = { slept += it; ++n < 3 }, stopped = { false }).run()
        assertEquals("the loop ends when it is stopped", null, r)
        assertEquals(listOf("cloned"), h.events)
        assertEquals(listOf(60_000L, 60_000L, 60_000L), slept)
    }

    @Test fun aJobAsTheServerSendsIt() {
        val j = ServerJob.of(Json.parse("""{"id":"j-3f9k2m8qa1b2","chat":{"id":"c1","title":"Plan the trip"},"private":true,"from":"terminal","to":"Anthropic","tainted":["sandbox","web"],"created":5,"expires":9,"act":{"do":"run","command":"git status","timeout":30}}"""))!!
        assertEquals(ServerJob("j-3f9k2m8qa1b2", "c1", "Plan the trip", true, "terminal", "Anthropic", listOf("sandbox", "web"), 5, 9,
            mapOf("do" to "run", "command" to "git status", "timeout" to 30L)), j)
        assertEquals("run", j.doing); assertEquals("git status", j.command); assertEquals(30, j.timeout)
        assertEquals(null, ServerJob.of(Json.parse("""{"chat":{}}""")))
        assertEquals("fields of another type are read as none", "", ServerJob.of(Json.parse("""{"id":"j-3f9k2m8qa1b2","act":{"command":5}}"""))!!.command)
        val book = Book()
        assertEquals(Take.NEW, book.take(j.copy(expires = 100), 50))
        assertEquals(Take.SEEN, book.take(j.copy(expires = 100), 50))
        assertEquals(Take.EXPIRED, book.take(j.copy(id = "j-aaaaaaaaaaaa", expires = 100), 100))
        assertEquals(Take.BAD, book.take(j.copy(id = "x-1", expires = 100), 50))
        assertEquals("a job with no end is no job", Take.BAD, book.take(j.copy(id = "j-bbbbbbbbbbbb", expires = 0), 50))
        assertTrue(book.take(j.copy(id = "j-cccccccccccc", expires = 100), 50) == Take.NEW)
    }
}

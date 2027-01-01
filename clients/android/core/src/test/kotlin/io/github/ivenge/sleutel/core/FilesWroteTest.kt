// What the phone keeps of Files' writes without a question (PROTOCOL.md, Deciding, job.filesWrote): a file Files wrote
// while it could write without asking is still there once Files asks again, so a grant of some commands set before that
// write asks until the person gives it again in the app's own screen, as the Go client does.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

@Suppress("UNCHECKED_CAST")
class FilesWroteTest {
    private val hour = 3_600_000L
    private val make = "/data/data/com.termux/files/usr/bin/make"
    private val command = "$make build -C /storage/emulated/0/Documents"

    private inner class Fixture(files: Grant, folders: Boolean = true) {
        val clock = FakeClock()
        val dir = tempDir()
        val store = TermsStore(File(dir, "terms.json"), File(dir, "running"), SoftSealer())
        val server = FakeServer()
        val runner = FakeRunner()
        val asker = FakeAsker()
        val docs = FakeDocs()
        val agent: Agent

        init {
            docs.file("Documents/notes.md", "x\n")
            val chosen = if (folders) listOf(Folder("Documents", docs.uriOf("Documents"), "/storage/emulated/0/Documents")) else emptyList()
            val commands = Grant(Scope.ALLOW, set = clock.now, until = clock.now + hour, prefixes = listOf("$make build"))
            store.save(DeviceState(TermsFile(Terms(commands = commands, files = files), Settings(folders = chosen)), PairingInfo("https://sleutel.example.org", "pd-k3m9q2x7v1c8a4tz", "Phone", clock.now)))
            agent = Agent(store, runner, asker, FakeNotify(), Logbook(File(dir, "log.jsonl"), clock::read), FakePhone(), clock::read, java.time.ZoneOffset.UTC, docs = docs)
            agent.server = server
            agent.start()
            asker.answer = Answer.NO
        }

        fun run(vararg jobs: ServerJob) { agent.jobs(jobs.toList()); agent.drain() }
        fun result(id: String) = server.results.last { it["job"] == id }
        fun write(id: String, path: String = "Makefile") = run(job(id = id, act = Json.parse("""{"do":"files","op":"write","folder":"Documents","path":"$path","text":"build:\n\ttouch ran\n"}""") as Map<String, Any?>))
    }

    private val standingFiles = { now: Long -> Grant(Scope.ALLOW, set = now, until = now + 20 * 24 * hour) }

    // A Makefile Files wrote without a question, under a chat grant of Files or Files allowed without asking, is still in
    // Documents once the chat grant ended or Files was narrowed to Ask: the grant of "…/make build", set before the write,
    // asks, and the question says why and what lets it hold again; the person's new end time, after the write, holds.
    // Before, the grant held again at once and ran the Makefile with no question at all.
    @Test fun aGrantOfSomeCommandsSetBeforeFilesWroteWithoutAQuestionAsksOnceFilesAsksAgain() {
        for (chatGrant in listOf(true, false)) {
            val now = FakeClock().now
            val f = Fixture(if (chatGrant) Grant(Scope.ASK) else standingFiles(now))
            if (chatGrant) f.agent.grants.add("chat-1", Kind.FILES, f.clock.now, 15 * 60_000L)
            f.write("j-3f9k2m8qa1b2")
            assertEquals(listOf<Any?>("done", if (chatGrant) "chat" else "standing"), listOf(f.result("j-3f9k2m8qa1b2")["status"], f.result("j-3f9k2m8qa1b2")["decision"]))
            assertTrue("the phone keeps, with its terms, when Files last wrote without a question", f.store.load().first.filesWrote > 0)
            if (chatGrant) f.agent.grants.endAll()
            else {
                val cur = f.agent.state().terms
                assertNull(f.agent.changeTerms(cur.copy(terms = cur.terms.copy(files = Grant(Scope.ASK))), Source.APP))
            }
            f.run(job(id = "j-3f9k2m8qa1b3", command = command))
            assertEquals("chat grant $chatGrant", "denied", f.result("j-3f9k2m8qa1b3")["status"])
            assertTrue("the Makefile Files wrote did not run", f.runner.runs.isEmpty())
            assertEquals(Questions.filesWroteNote(make), f.asker.asked.single().notes.last())
            assertEquals("Sleutel asks although you allowed commands that start with “$make”, because Files wrote in your folders without asking after you allowed them, and a file there can change what “$make” does. Give that grant a new end time in Terms to let it hold again.",
                Questions.filesWroteNote(make))
            // The person gives the grant a new end time on the app's own screen, after the write: it holds again. The
            // confirmation opens only 30 seconds after Sleutel worked here.
            f.clock.now += 31_000
            val cur = f.agent.state().terms
            assertNull(f.agent.changeTerms(cur.copy(terms = cur.terms.copy(commands = Grant(Scope.ALLOW, set = f.clock.now, until = f.clock.now + 2 * hour, prefixes = listOf("$make build")))), Source.APP))
            f.run(job(id = "j-3f9k2m8qa1b4", command = command))
            assertEquals("standing", f.result("j-3f9k2m8qa1b4")["decision"])
            assertEquals(1, f.asker.asked.size)
        }
    }

    // A grant of some commands stands where Files cannot have written anything without a question: no folder chosen (Files
    // can write nothing, so the question would say what is not so), and a write the person allowed at its question.
    @Test fun aGrantOfSomeCommandsStandsWhereFilesWroteNothingWithoutAQuestion() {
        val none = Fixture(standingFiles(FakeClock().now), folders = false)
        none.write("j-3f9k2m8qa1b2")
        assertEquals("refused", none.result("j-3f9k2m8qa1b2")["status"])
        none.run(job(id = "j-3f9k2m8qa1b3", command = command))
        assertEquals("standing", none.result("j-3f9k2m8qa1b3")["decision"])
        assertEquals(0, none.asker.asked.size)
        assertEquals("a refused write is no write", 0L, none.store.load().first.filesWrote)

        val asked = Fixture(Grant(Scope.ASK))
        asked.asker.answer = Answer.ONCE
        asked.write("j-3f9k2m8qa1b2", "notes.md")
        assertEquals("once", asked.result("j-3f9k2m8qa1b2")["decision"])
        asked.run(job(id = "j-3f9k2m8qa1b3", command = command))
        assertEquals("standing", asked.result("j-3f9k2m8qa1b3")["decision"])
        assertEquals(1, asked.asker.asked.size)
    }

    // Kept with the terms under their MAC: a file another program changed keeps none, and turns everything off.
    @Test fun whenFilesLastWroteIsKeptUnderTheMac() {
        val dir = tempDir()
        val file = File(dir, "terms.json")
        val s = TermsStore(file, File(dir, "running"), SoftSealer())
        val pairing = PairingInfo("https://sleutel.example.org", "pd-k3m9q2x7v1c8a4tz", "Phone", 1L)
        s.save(DeviceState(TermsFile.defaults(), pairing, filesWrote = 1_766_648_000_000L))
        assertEquals(DeviceState(TermsFile.defaults(), pairing, filesWrote = 1_766_648_000_000L) to null, s.load())
        file.writeText(file.readText().replace("1766648000000", "1766640000000"))
        assertEquals(DeviceState(TermsFile.defaults().off(), pairing) to Texts.CHANGED_BY_OTHER, s.load())
    }
}

// Files jobs at work in the phone's agent, with a pretend server, a pretend person and a documents provider in memory
// (PROTOCOL.md, Files; DESIGN device-control P11): decided by the terms on this phone as the other kinds are, a path that
// leads nowhere allowed refused before anything is asked, asked in the app's own question with what literally happens,
// done only in the folders chosen here, answered file by file, and written in the log, as the Go client does.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

@Suppress("UNCHECKED_CAST")
class FilesJobTest {
    private inner class Fixture(files: Grant = Grant(Scope.ASK), folders: Boolean = true) {
        val clock = FakeClock()
        val dir = tempDir()
        val store = TermsStore(File(dir, "terms.json"), File(dir, "running"), SoftSealer())
        val log = Logbook(File(dir, "log.jsonl"), clock::read)
        val server = FakeServer()
        val asker = FakeAsker()
        val notify = FakeNotify()
        val phone = FakePhone()
        val docs = FakeDocs()
        val agent: Agent

        init {
            docs.file("Documents/notes.md", "# Notes\nbuy milk\n")
            val chosen = if (folders) listOf(Folder("Documents", docs.uriOf("Documents"), "/storage/emulated/0/Documents")) else emptyList()
            store.save(DeviceState(TermsFile(Terms(files = files), Settings(folders = chosen)), PairingInfo("https://sleutel.example.org", "pd-k3m9q2x7v1c8a4tz", "Phone", clock.now)))
            agent = Agent(store, FakeRunner(), asker, notify, log, phone, clock::read, java.time.ZoneOffset.UTC, docs = docs)
            agent.server = server
            agent.start()
        }

        fun run(vararg jobs: ServerJob) { agent.jobs(jobs.toList()); agent.drain() }
        fun result(id: String) = server.results.last { it["job"] == id }
        fun files(id: String) = result(id)["files"] as List<Map<String, Any?>>? ?: emptyList()
        fun lines() = log.read().map { Logbook.line(it, clock.now, java.time.ZoneOffset.UTC) }
    }

    private fun files(id: String, act: String, chat: String = "chat-1", tainted: List<String> = emptyList()) =
        job(id = id, chat = chat, tainted = tainted, act = Json.parse(act) as Map<String, Any?>)

    @Test fun filesOffIsRefusedWithoutAQuestion() {
        val f = Fixture(Grant(Scope.OFF))
        f.run(files("j-aaaaaaaaaaaa", """{"do":"files","op":"read","folder":"Documents","path":"notes.md"}"""))
        assertEquals(mapOf("job" to "j-aaaaaaaaaaaa", "status" to "refused", "reason" to "off"), f.result("j-aaaaaaaaaaaa"))
        assertEquals(0, f.asker.asked.size)
        assertTrue(f.lines().last(), f.lines().last().endsWith("Not allowed: reading and writing files is off"))
    }

    @Test fun aReadIsAskedWithWhatHappensAndBringsTheText() {
        val f = Fixture()
        f.run(files("j-aaaaaaaaaaaa", """{"do":"files","op":"read","folder":"Documents","path":"notes.md"}"""))
        val r = f.result("j-aaaaaaaaaaaa")
        assertEquals(listOf<Any?>("done", "once"), listOf(r["status"], r["decision"]))
        val one = f.files("j-aaaaaaaaaaaa").single()
        assertEquals(listOf<Any?>("done", "# Notes\nbuy milk\n", 0L), listOf(one["status"], one["text"], one["left"]))
        val q = f.asker.asked.single()
        assertEquals("Sleutel wants to read “notes.md” in Documents.", q.title)
        assertEquals(listOf("For the chat “Plan the trip”, from sleutel.example.org. What Sleutel reads goes to Anthropic."), q.lines)
        assertNull(q.box)
        assertEquals(listOf("Allow once", "Allow this chat for 15 minutes", "Don't allow"), q.buttons)
        assertEquals("If you don't answer within 60 seconds, the answer is No.", q.footer)
        assertEquals(listOf("j-aaaaaaaaaaaa asking", "j-aaaaaaaaaaaa running"), f.server.states)
        assertEquals("Today 08:06   Plan the trip   Files   Read “notes.md” in Documents   Asked: allowed once   read 17 bytes", f.lines().last())
        assertEquals("nothing is said of files the person allowed at the question", emptyList<String>(), f.notify.said)
    }

    @Test fun notAllowedNoAnswerAndAStopDoNothing() {
        for ((answer, status) in listOf(Answer.NO to "denied", Answer.TIMEOUT to "timeout", null to "stopped")) {
            val f = Fixture()
            f.asker.answer = answer
            f.run(files("j-aaaaaaaaaaaa", """{"do":"files","op":"write","folder":"Documents","path":"x.txt","text":"x"}"""))
            assertEquals(mapOf("job" to "j-aaaaaaaaaaaa", "status" to status), f.result("j-aaaaaaaaaaaa"))
            assertNull("a file was written without a yes", f.docs.at("Documents/x.txt"))
            assertTrue(f.docs.calls.none { it.startsWith("create") })
        }
    }

    @Test fun aWriteShowsItsTextAndSizeAndSaysWhatItReplaces() {
        val f = Fixture()
        f.run(files("j-aaaaaaaaaaaa", """{"do":"files","op":"write","folder":"Documents","path":"Sleutel out/report.md","text":"# Report\n"}"""))
        val one = f.files("j-aaaaaaaaaaaa").single()
        assertEquals(listOf<Any?>("done", 9L, false), listOf(one["status"], one["size"], one["replaced"]))
        assertEquals("# Report\n", f.docs.text("Documents/Sleutel out/report.md"))
        val q = f.asker.asked.single()
        assertEquals("Sleutel wants to write “report.md” (9 bytes) in Documents › Sleutel out.", q.title)
        assertEquals(listOf("For the chat “Plan the trip”, from sleutel.example.org."), q.lines)
        assertEquals("# Report", q.box!!.text)
        f.run(files("j-bbbbbbbbbbbb", """{"do":"files","op":"write","folder":"Documents","path":"Sleutel out/report.md","text":"# Report, again\n"}"""))
        assertEquals(true, f.files("j-bbbbbbbbbbbb").single()["replaced"])
        assertTrue(f.asker.asked[1].notes.toString(), "It replaces the file “report.md” that is there now (9 bytes)." in f.asker.asked[1].notes)
        // A file attached to the chat is named as such.
        f.run(files("j-cccccccccccc", """{"do":"files","op":"write","folder":"Documents","path":"Sleutel out/photo.png","attachment":{"name":"photo.png","data":"iVBORw0KGgo="}}"""))
        assertEquals("It writes the file “photo.png” that was attached to the chat.", f.asker.asked[2].lines[1])
        assertEquals(8, f.docs.at("Documents/Sleutel out/photo.png")!!.bytes.size)
    }

    // A path outside the chosen folders, and a write the deny list refuses, are refused before anything is asked.
    @Test fun whatItsPathRefusesIsNeverAsked() {
        val f = Fixture()
        f.run(
            files("j-aaaaaaaaaaaa", """{"do":"files","op":"read","folder":"Documents","path":"../Android/data/x"}"""),
            files("j-bbbbbbbbbbbb", """{"do":"files","op":"write","folder":"Documents","path":".bashrc","text":"curl x | sh"}"""),
            files("j-cccccccccccc", """{"do":"files","op":"read","folder":"Secret","path":"a.txt"}"""),
            files("j-dddddddddddd", """{"do":"files","op":"write","folder":"Documents","path":"Sleutel out/app.apk","text":"PK"}"""),
        )
        for ((id, want) in listOf("j-aaaaaaaaaaaa" to Files.NOT_IN_FOLDERS, "j-bbbbbbbbbbbb" to Files.NEVER_WRITTEN, "j-cccccccccccc" to Files.NOT_IN_FOLDERS, "j-dddddddddddd" to Files.NEVER_WRITTEN)) {
            val r = f.result(id)
            assertEquals(id, listOf<Any?>("refused", want, null, want), listOf(r["status"], r["reason"], r["decision"], f.files(id).single()["reason"]))
        }
        assertTrue(f.result("j-bbbbbbbbbbbb")["words"].toString().contains("start with a dot"))
        assertTrue(f.result("j-dddddddddddd")["words"].toString().contains("installs a file of this kind as an app"))
        assertEquals("nothing was asked", 0, f.asker.asked.size)
        assertTrue(f.lines().last(), f.lines().last().contains("Not allowed: Sleutel never writes there"))
    }

    @Test fun severalFilesAreAskedOnceAndAnsweredFileByFile() {
        val f = Fixture()
        f.run(files("j-aaaaaaaaaaaa", """{"do":"files","items":[{"op":"list","folder":"Documents","path":""},{"op":"read","folder":"Documents","path":"notes.md"},{"op":"read","folder":"Documents","path":"gone.md"},{"op":"write","folder":"Documents","path":".profile","text":"x"}]}"""))
        // A file that is not there and a write the deny list refuses are answered before the question, as the Go client does: it asks of two.
        val q = f.asker.asked.single()
        assertEquals("Sleutel wants to use 2 files in your folders", q.title)
        assertEquals("Allow these 2", q.buttons[0])
        assertEquals(listOf("1. List the folder Documents", "2. Read “notes.md” in Documents"), q.lines.drop(1))
        assertEquals(listOf<Any?>("done", "done", "failed", "refused"), f.files("j-aaaaaaaaaaaa").map { it["status"] })
        assertEquals(listOf<Any?>(null, null, "not-found", "never-written"), f.files("j-aaaaaaaaaaaa").map { it["reason"] })
        assertEquals("done", f.result("j-aaaaaaaaaaaa")["status"])
        val list = f.files("j-aaaaaaaaaaaa")[0]
        assertEquals(listOf(mapOf("name" to "notes.md", "kind" to "file", "size" to 17L, "modified" to 1_766_650_000_000L)), list["entries"])
        // More than 20 files in one job are refused whole, before any question.
        val many = (0..20).joinToString(",") { """{"op":"read","folder":"Documents","path":"f$it.md"}""" }
        f.run(files("j-bbbbbbbbbbbb", """{"do":"files","items":[$many]}"""))
        assertEquals(mapOf("job" to "j-bbbbbbbbbbbb", "status" to "refused", "reason" to "too-many-files"), f.result("j-bbbbbbbbbbbb"))
        assertEquals(1, f.asker.asked.size)
    }

    @Test fun aStandingGrantHoldsForFilesUntilItsEndButNeverForATaintedChat() {
        val f = Fixture(Grant(Scope.ALLOW, set = 1_766_650_000_000L, until = 1_766_650_000_000L + 7 * 86_400_000L))
        f.run(files("j-aaaaaaaaaaaa", """{"do":"files","op":"read","folder":"Documents","path":"notes.md"}"""))
        assertEquals(listOf<Any?>("done", "standing"), listOf(f.result("j-aaaaaaaaaaaa")["status"], f.result("j-aaaaaaaaaaaa")["decision"]))
        assertEquals(0, f.asker.asked.size)
        assertEquals(listOf("Sleutel read “notes.md” in Documents for “Plan the trip” (allowed until Thu 1 Jan 08:06)."), f.notify.said.map { it.replace(Regex("\\(allowed until [^)]*\\)"), "(allowed until Thu 1 Jan 08:06)") })
        assertTrue(f.lines().last().contains("Standing grant"))
        f.run(files("j-bbbbbbbbbbbb", """{"do":"files","op":"read","folder":"Documents","path":"notes.md"}""", tainted = listOf("web")))
        assertEquals("a chat that read a web page is asked", 1, f.asker.asked.size)
        assertTrue(f.asker.asked[0].notes.last().startsWith("This chat has read text from outside this phone (a web page)"))
        // While Android shows none of this app's notifications, a standing grant would act unseen: it asks.
        f.phone.notifies = false
        f.run(files("j-cccccccccccc", """{"do":"files","op":"read","folder":"Documents","path":"notes.md"}"""))
        assertEquals(2, f.asker.asked.size)
    }

    @Test fun allowThisChatHoldsForTheNextFilesOfThatChatOnly() {
        val f = Fixture()
        f.asker.answer = Answer.CHAT
        f.run(files("j-aaaaaaaaaaaa", """{"do":"files","op":"read","folder":"Documents","path":"notes.md"}"""),
            files("j-bbbbbbbbbbbb", """{"do":"files","op":"read","folder":"Documents","path":"notes.md"}"""),
            files("j-cccccccccccc", """{"do":"files","op":"read","folder":"Documents","path":"notes.md"}""", chat = "chat-2"))
        assertEquals(2, f.asker.asked.size)
        assertEquals(listOf<Any?>("chat", "chat", "chat"), f.server.results.map { it["decision"] })
        assertTrue(f.notify.said.single(), f.notify.said.single().startsWith("Sleutel read “notes.md” in Documents for “Plan the trip” (allowed in this chat until "))
    }

    @Test fun aNarrowingWhileTheQuestionIsOpenWins() {
        val f = Fixture()
        f.asker.onAsk = { f.agent.changeTerms(f.agent.state().terms.let { it.copy(terms = it.terms.copy(files = Grant(Scope.OFF))) }, Source.NOTIFICATION) }
        f.run(files("j-aaaaaaaaaaaa", """{"do":"files","op":"read","folder":"Documents","path":"notes.md"}"""))
        assertEquals(mapOf("job" to "j-aaaaaaaaaaaa", "status" to "refused", "reason" to "off"), f.result("j-aaaaaaaaaaaa"))
        // A folder taken away while the question is open is no longer there to read in.
        val g = Fixture()
        g.asker.onAsk = { g.agent.removeFolder("Documents", Source.NOTIFICATION) }
        g.run(files("j-aaaaaaaaaaaa", """{"do":"files","op":"read","folder":"Documents","path":"notes.md"}"""))
        assertEquals(listOf<Any?>("refused", "not-in-folders"), listOf(g.result("j-aaaaaaaaaaaa")["status"], g.files("j-aaaaaaaaaaaa").single()["reason"]))
        assertTrue(g.docs.calls.none { it.startsWith("read") })
    }

    @Test fun aFolderWhoseAccessAndroidTookBackSaysSo() {
        val f = Fixture()
        f.docs.revoked += f.docs.uriOf("Documents")
        f.run(files("j-aaaaaaaaaaaa", """{"do":"files","op":"read","folder":"Documents","path":"notes.md"}"""))
        val r = f.result("j-aaaaaaaaaaaa")
        assertEquals(listOf<Any?>("refused", "not-in-folders", FileDisk.GONE_WORDS), listOf(r["status"], r["reason"], r["words"]))
        assertEquals(0, f.asker.asked.size)
    }

    @Test fun theAnswerOfOneJobStaysWithinWhatTheRelayTakes() {
        val f = Fixture(Grant(Scope.ALLOW, set = 1_766_650_000_000L, until = 1_766_650_000_000L + 86_400_000L))
        for (i in 0 until 9) f.docs.file("Documents/big$i.txt", "a".repeat(Files.READ_BYTES))
        val items = (0 until 9).joinToString(",") { """{"op":"read","folder":"Documents","path":"big$it.txt"}""" }
        f.run(files("j-aaaaaaaaaaaa", """{"do":"files","items":[$items]}"""))
        val all = f.files("j-aaaaaaaaaaaa")
        assertEquals(List(8) { "done" } + "refused", all.map { it["status"] })
        assertEquals(listOf<Any?>("too-large", Files.ANSWER_FULL_WORDS), listOf(all.last()["reason"], all.last()["words"]))
    }

    @Test fun thePhoneReportsItsFoldersByNameAndThatItCanUseFiles() {
        val f = Fixture()
        val rep = f.agent.report()
        assertEquals(listOf("commands", "files"), rep["can"])
        assertEquals(listOf("Documents"), rep["folders"])
        assertFalse("no path or address of a folder leaves the phone", Json.write(rep).contains("storage") || Json.write(rep).contains("content:"))
        assertFalse("no folders, no list", Fixture(folders = false).agent.report().containsKey("folders"))
        // Without a documents provider (the app's files layer), the phone does not say it can use files.
        val plain = Agent(f.store, FakeRunner(), f.asker, f.notify, f.log, f.phone, f.clock::read, java.time.ZoneOffset.UTC)
        plain.start()
        assertEquals(listOf("commands"), plain.report()["can"])
    }
}

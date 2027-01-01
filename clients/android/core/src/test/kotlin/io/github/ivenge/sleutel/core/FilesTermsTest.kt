// The folders of Files in the phone's terms (DESIGN device-control §1.9, §2.8, P11): chosen only through the app's own
// screen and its confirmation, named as every client names a folder, warned of before the root of the phone's storage,
// kept under the terms' MAC, taken away at once from anywhere; a folder added widens and one removed narrows; Files may
// be allowed without asking for at most 30 days; what the Terms screen refuses of the folders.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.ZoneOffset

class FilesTermsTest {
    private val now = 1_766_650_000_000L
    private val docs = Folder("Documents", "content://com.android.externalstorage.documents/tree/primary%3ADocuments", "/storage/emulated/0/Documents")
    private val base = TermsFile(Terms(files = Grant(Scope.ASK)), Settings())

    private inner class Fixture(settings: Settings = Settings()) {
        val clock = FakeClock(now)
        val dir = tempDir()
        val store = TermsStore(File(dir, "terms.json"), File(dir, "running"), SoftSealer())
        val log = Logbook(File(dir, "log.jsonl"), clock::read)
        val asker = FakeAsker()
        val agent: Agent

        init {
            store.save(DeviceState(TermsFile(Terms(files = Grant(Scope.ASK)), settings), PairingInfo("https://sleutel.example.org", "pd-k3m9q2x7v1c8a4tz", "Phone", now)))
            agent = Agent(store, FakeRunner(), asker, FakeNotify(), log, FakePhone(), clock::read, ZoneOffset.UTC, docs = FakeDocs())
            agent.start()
        }

        fun folders() = agent.state().terms.settings.folders
    }

    @Test fun aFolderAddedWidensAndOneRemovedNarrows() {
        val added = base.copy(settings = base.settings.copy(folders = listOf(docs)))
        val change = TermsChange.changes(base, added, now).single()
        assertTrue(change.widens)
        assertEquals("Folders of Files: none → Documents (in this app)", change.line(Source.APP))
        assertFalse(TermsChange.changes(added, base, now).single().widens)
        assertEquals(listOf("Let Sleutel read and write files in the folder “Documents” (/storage/emulated/0/Documents) when Files allows it?"), TermsChange.confirmation(base, added, now, ZoneOffset.UTC))
        val standing = added.copy(terms = Terms(files = Grant(Scope.ALLOW, set = now, until = now + 86_400_000L)))
        assertTrue(TermsChange.confirmation(base.copy(terms = standing.terms), standing, now, ZoneOffset.UTC)
            .contains("Anyone who can use your Sleutel account can then read and write files there while you are away."))
    }

    @Test fun theTermsScreenRefusesFoldersItCannotKeep() {
        fun check(fs: List<Folder>) = TermsChange.validateSettings(Settings(folders = fs))
        assertNull(check(listOf(docs)))
        assertEquals("Files has at most 20 folders.", check((0..20).map { docs.copy(name = "F$it", uri = docs.uri + it) }))
        assertEquals("A folder of Files needs a name.", check(listOf(docs.copy(name = " "))))
        assertEquals("The folder “Documents” has no whole path.", check(listOf(docs.copy(uri = "file:///storage/emulated/0/Documents"))))
        assertEquals("Two folders of Files are named “Documents”.", check(listOf(docs, docs.copy(uri = docs.uri + "2"))))
        // Files may be allowed without asking for at most 30 days, as on every computer.
        assertNull(TermsChange.validate(base.copy(terms = Terms(files = Grant(Scope.ALLOW, set = now, until = now + 30 * 86_400_000L))), now))
        assertEquals("“Allow without asking” for Files lasts at most 30 days.", TermsChange.validate(base.copy(terms = Terms(files = Grant(Scope.ALLOW, set = now, until = now + 31 * 86_400_000L))), now))
    }

    @Test fun theFoldersAreKeptUnderTheTermsMac() {
        val f = Fixture(Settings(folders = listOf(docs)))
        assertEquals(listOf(docs), f.store.load().first.terms.settings.folders)
        // A terms file without folders, as the app wrote it before Files, reads as no folders.
        assertEquals(emptyList<Folder>(), Codec.state(Json.parse(Json.write(Codec.json(DeviceState())))).terms.settings.folders)
    }

    @Test fun aFolderIsAddedOnlyAfterTheAppsConfirmationAndNamedAsEveryClientNamesIt() {
        val f = Fixture()
        assertNull(f.agent.addFolder(ChosenFolder(docs.uri, docs.path), home = false))
        assertEquals(listOf(docs), f.folders())
        val c = f.asker.confirms.single()
        assertEquals("Change what Sleutel may do on this phone?", c.title)
        assertEquals(listOf("Let Sleutel read and write files in the folder “Documents” (/storage/emulated/0/Documents) when Files allows it?"), c.lines)
        assertEquals("This folder is chosen already.", f.agent.addFolder(ChosenFolder(docs.uri, docs.path), home = false))
        // A second folder of the same name is named as the computers name it.
        assertNull(f.agent.addFolder(ChosenFolder("content://com.android.externalstorage.documents/tree/1234-ABCD%3ADocuments", "/storage/1234-ABCD/Documents"), home = false))
        assertEquals(listOf("Documents", "Documents (2)"), f.folders().map { it.name })
        // No to the confirmation: nothing is added.
        f.asker.confirmAnswer = false
        assertEquals(Agent.NOT_CHANGED, f.agent.addFolder(ChosenFolder("content://org.example.cloud/tree/x", "/Shared notes"), home = false))
        assertEquals(2, f.folders().size)
        assertTrue(f.log.read().any { it.event == "Folders of Files: Documents → Documents, Documents (2) (in this app)" })
    }

    @Test fun theRootOfThePhonesStorageIsWarnedOfFirst() {
        val f = Fixture()
        val root = ChosenFolder("content://com.android.externalstorage.documents/tree/primary%3A", "/storage/emulated/0")
        assertEquals(Files.HOME_WARNING, f.agent.addFolder(root, home = false))
        assertEquals("nothing is asked or added before the warning is confirmed", listOf(0, 0), listOf(f.asker.confirms.size, f.folders().size))
        assertNull(f.agent.addFolder(root, home = true))
        assertEquals(listOf("Home"), f.folders().map { it.name })
        assertTrue("the confirmation says it again", Files.HOME_WARNING in f.asker.confirms.single().lines)
    }

    @Test fun aFolderIsTakenAwayAtOnceFromAnywhere() {
        val f = Fixture(Settings(folders = listOf(docs)))
        assertNull(f.agent.removeFolder("Documents", Source.NOTIFICATION))
        assertEquals(emptyList<Folder>(), f.folders())
        assertEquals("a narrowing asks nothing", 0, f.asker.confirms.size)
        assertEquals("“Documents” is not a folder of Files here.", f.agent.removeFolder("Documents", Source.APP))
        // Adding one back is a widening: never from a notification, only in the app.
        assertEquals(TermsChange.WIDEN_IN_APP, f.agent.changeTerms(f.agent.state().terms.let { it.copy(settings = it.settings.copy(folders = listOf(docs))) }, Source.NOTIFICATION))
    }

    @Test fun filesMayBeAllowedWithoutAskingOnAPhone() {
        val f = Fixture()
        assertTrue("Files needs no frame to show that it acts", f.agent.standing(Kind.FILES))
    }
}

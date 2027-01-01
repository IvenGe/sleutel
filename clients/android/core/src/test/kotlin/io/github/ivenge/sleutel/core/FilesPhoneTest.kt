// What Files does with a phone's documents beyond the shared vectors (DESIGN device-control P11, §6.5): where a folder the
// system's folder picker gave is, as the person reads it; a write made under a new name and put in place only once it is
// whole, also when the app that keeps the folder renames as Android's does; access Android took back; documents that
// cannot be opened; reads that are cut, not text, or for a download; keys hidden in text that is read; long listings.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

class FilesPhoneTest {
    private fun world(): Triple<FakeDocs, List<Folder>, FileDisk> {
        val docs = FakeDocs()
        docs.file("Documents/notes.md", "# Notes\nbuy milk\n")
        return Triple(docs, listOf(Folder("Documents", docs.uriOf("Documents"), "/storage/emulated/0/Documents")), FileDisk(docs))
    }

    private fun item(act: String): FileItem {
        @Suppress("UNCHECKED_CAST") val (items, reason) = Files.itemsOf(Json.parse(act) as Map<String, Any?>)
        assertNull(reason)
        return items.single()
    }

    @Test fun aFolderThePickerGaveIsWhereThePersonReadsIt() {
        val ext = "com.android.externalstorage.documents"
        assertEquals("/storage/emulated/0/Documents", TreePath.of(ext, "primary:Documents", "Documents"))
        assertEquals("/storage/emulated/0/Documents/Work notes", TreePath.of(ext, "primary:Documents/Work notes", "Work notes"))
        assertEquals("the root of the phone's storage", "/storage/emulated/0", TreePath.of(ext, "primary:", "Internal storage"))
        assertEquals("a memory card", "/storage/1234-ABCD/Music", TreePath.of(ext, "1234-ABCD:Music", "Music"))
        assertEquals("the home root of the storage provider is Documents", "/storage/emulated/0/Documents/Sub", TreePath.of(ext, "home:Sub", "Sub"))
        assertEquals("a folder of Downloads by its path", "/storage/emulated/0/Download/Trips", TreePath.of("com.android.providers.downloads.documents", "raw:/storage/emulated/0/Download/Trips", "Trips"))
        assertEquals("another app's folder is named as that app names it", "/Shared notes", TreePath.of("org.example.cloud", "opaque-17", "Shared notes"))
        assertEquals("a slash in another app's name is no folder", "/a∕b", TreePath.of("org.example.cloud", "x", "a/b"))
        assertEquals("a name with no letters", "/Folder", TreePath.of("org.example.cloud", "x", " \u0007 "))
        // The folder's name follows from where it is, as every client names a folder.
        assertEquals(Choice("Home", Files.HOME_WARNING), Files.choose(TreePath.of(ext, "primary:", "Internal storage"), TreePath.PHONE_HOME, emptyList(), emptyList(), "android"))
        assertEquals(Choice("Shared notes"), Files.choose(TreePath.of("org.example.cloud", "opaque-17", "Shared notes"), TreePath.PHONE_HOME, emptyList(), emptyList(), "android"))
    }

    @Test fun aWriteIsMadeUnderANewNameAndPutInPlaceOnlyWhenItIsWhole() {
        val (docs, folders, disk) = world()
        val r = disk.run(folders, item("""{"op":"write","folder":"Documents","path":"notes.md","text":"# Notes\nbuy bread\n"}"""))
        assertEquals("done", r.status)
        assertEquals(true, r.replaced)
        assertEquals("# Notes\nbuy bread\n", docs.text("Documents/notes.md"))
        assertEquals(listOf("children Documents", "create .sleutel-write", "write .sleutel-write", "rename .sleutel-old", "rename notes.md", "delete .sleutel-old"),
            docs.calls.filter { !it.startsWith("children") || it == "children Documents" }.distinct())
        assertEquals(listOf("Documents", "notes.md"), docs.names().sorted())
    }

    @Test fun aWriteThatTheAppOfTheFolderRefusesLeavesTheOldFileAsItWas() {
        for (step in listOf("write .sleutel-write", "rename .sleutel-old", "rename notes.md")) {
            val (docs, folders, disk) = world()
            // The provider refuses once; putting the old file back is asked of it again and works.
            var once = true
            docs.failing = { if (it == step && once) { once = false; true } else false }
            val r = disk.run(folders, item("""{"op":"write","folder":"Documents","path":"notes.md","text":"new"}"""))
            assertEquals(step, "failed", r.status)
            assertEquals(step, "# Notes\nbuy milk\n", docs.text("Documents/notes.md"))
            assertEquals(step, listOf("Documents", "notes.md"), docs.names().sorted())
        }
    }

    @Test fun aNameTheAppOfTheFolderWouldChangeIsNoWrite() {
        val (docs, folders, disk) = world()
        // Another program made the file between the look and the rename: Android's provider would name the new one "new (1).md".
        docs.failing = { if (it == "rename new.md") { docs.file("Documents/new.md", "theirs"); false } else false }
        val r = disk.run(folders, item("""{"op":"write","folder":"Documents","path":"new.md","text":"x"}"""))
        assertEquals("failed", r.status)
        assertEquals("theirs", docs.text("Documents/new.md"))
        assertEquals(listOf("Documents", "new.md", "notes.md"), docs.names().sorted())
    }

    @Test fun accessAndroidTookBackIsNoFolderAnyMore() {
        val (docs, folders, disk) = world()
        docs.revoked += folders[0].uri
        val it = item("""{"op":"read","folder":"Documents","path":"notes.md"}""")
        val (look, checked) = disk.check(folders, it)
        assertNull(look)
        assertEquals(listOf("refused", Files.NOT_IN_FOLDERS, FileDisk.GONE_WORDS), listOf(checked.status, checked.reason, checked.words))
        assertTrue("the words name no path", "/storage" !in FileDisk.GONE_WORDS)
    }

    @Test fun aDocumentThatCannotBeOpenedIsNoFileAndIsLeftOutOfAListing() {
        val (docs, folders, disk) = world()
        docs.virtual("Documents/Budget (online)")
        assertEquals(Files.NOT_A_FILE, disk.run(folders, item("""{"op":"read","folder":"Documents","path":"Budget (online)"}""")).reason)
        assertEquals(Files.NOT_A_FILE, disk.run(folders, item("""{"op":"write","folder":"Documents","path":"Budget (online)","text":"x"}""")).reason)
        val l = disk.run(folders, item("""{"op":"list","folder":"Documents","path":""}"""))
        assertEquals(listOf("notes.md"), l.entries!!.map { it.name })
        assertEquals(1, l.skipped)
    }

    @Test fun aReadIsCutAt2MbAndAFileThatIsNoTextIsNamedAsSuch() {
        val (docs, folders, disk) = world()
        docs.file("Documents/big.txt", "a".repeat(Files.READ_BYTES + 10))
        docs.file("Documents/photo.png", byteArrayOf(0x89.toByte(), 0x50, 0x4e, 0x47, 0, 0, 0, 13))
        val big = disk.run(folders, item("""{"op":"read","folder":"Documents","path":"big.txt"}"""))
        assertEquals(listOf<Any?>(Files.READ_BYTES, 10L, (Files.READ_BYTES + 10).toLong()), listOf(big.text!!.length, big.left, big.size))
        val png = disk.run(folders, item("""{"op":"read","folder":"Documents","path":"photo.png"}"""))
        assertEquals(listOf<Any?>(true, null, "iVBORwAAAA0="), listOf(png.binary, png.text, png.data))
        // A provider that does not say how large a file is: the read says by one byte more whether the file goes on.
        docs.noSizes = true
        val unknown = disk.run(folders, item("""{"op":"read","folder":"Documents","path":"big.txt"}"""))
        assertEquals(Files.READ_BYTES, unknown.text!!.length)
        assertTrue("it says the file goes on", unknown.left!! > 0)
        // A download of a cut file would be another file: nothing of it comes (a file of Sleutel out: a text file elsewhere
        // is never downloaded, FilesTreesTest).
        docs.file("Documents/Sleutel out/big.txt", "a".repeat(Files.READ_BYTES + 10))
        val down = disk.run(folders, item("""{"op":"read","folder":"Documents","path":"Sleutel out/big.txt","for":"download"}"""))
        assertEquals(listOf<Any?>(null, null, true), listOf(down.data, down.text, down.left!! > 0))
    }

    @Test fun aDownloadBringsTheBytesAsTheyAreAndHidesNothing() {
        val docs = FakeDocs()
        val key = "gh" + "p_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"
        docs.file("Documents/Sleutel out/env.txt", "TOKEN=$key\n")
        val folders = listOf(Folder("Documents", docs.uriOf("Documents"), "/storage/emulated/0/Documents"))
        val hiding = FileDisk(docs, hide = Redact::hide)
        val read = hiding.run(folders, item("""{"op":"read","folder":"Documents","path":"Sleutel out/env.txt"}"""))
        assertTrue("a key is hidden in text the AI reads", key !in read.text!! && read.hidden > 0)
        val down = hiding.run(folders, item("""{"op":"read","folder":"Documents","path":"Sleutel out/env.txt","for":"download"}"""))
        assertEquals("TOKEN=$key\n", String(Base64.getDecoder().decode(down.data), Charsets.UTF_8))
        assertEquals(listOf<Any?>(null, 0, false), listOf(down.text, down.hidden, down.binary))
    }

    @Test fun aListingShowsAtMost500EntriesAndCountsTheRest() {
        val docs = FakeDocs()
        for (i in 0 until 503) docs.file("Documents/f" + i.toString().padStart(3, '0'), "x")
        docs.dir("Documents/Sub")
        val folders = listOf(Folder("Documents", docs.uriOf("Documents"), "/storage/emulated/0/Documents"))
        val r = FileDisk(docs).run(folders, item("""{"op":"list","folder":"Documents"}"""))
        assertEquals(listOf<Any?>(500, 4, "Sub", "folder", 0L), listOf(r.entries!!.size, r.more, r.entries!![0].name, r.entries!![0].kind, r.entries!![0].size))
        assertEquals(1L, r.entries!![1].size)
    }

    @Test fun aNameIsFoundInAnyCaseWhereOnlyOneMatchesAsThePhonesStorageIgnoresCase() {
        val (docs, folders, disk) = world()
        assertEquals("# Notes\nbuy milk\n", disk.run(folders, item("""{"op":"read","folder":"Documents","path":"NOTES.md"}""")).text)
        val w = disk.run(folders, item("""{"op":"write","folder":"Documents","path":"Notes.MD","text":"x"}"""))
        assertEquals(listOf<Any?>("done", true), listOf(w.status, w.replaced))
        assertEquals("the file keeps the name the AI gave it", listOf("Documents", "Notes.MD"), docs.names().sorted())
    }

    @Test fun anAppPackageIsNeverWrittenAndTheRefusalSaysWhy() {
        val (docs, folders, disk) = world()
        val it = item("""{"op":"write","folder":"Documents","path":"Sleutel out/App.APK","text":"PK"}""")
        val (look, checked) = disk.check(folders, it)
        assertNull(look)
        assertEquals(listOf("refused", Files.NEVER_WRITTEN, Files.rules.first { r -> r.id == "android-runs" }.why), listOf(checked.status, checked.reason, checked.words))
        assertNull("no folder is made for it", docs.at("Documents/Sleutel out"))
        assertEquals(emptyList<String>(), docs.calls.filter { c -> !c.startsWith("children") })
    }

    @Test fun anAnswerOfAFileIsTheProtocolsShape() {
        val (_, folders, disk) = world()
        assertEquals(linkedMapOf("status" to "done", "op" to "read", "folder" to "Documents", "path" to "notes.md", "size" to 17L, "modified" to 1_766_650_000_000L, "text" to "# Notes\nbuy milk\n", "left" to 0L),
            disk.run(folders, item("""{"op":"read","folder":"Documents","path":"notes.md"}""")).json())
        assertEquals(linkedMapOf("status" to "refused", "reason" to "not-in-folders", "op" to "read", "folder" to "Secret", "path" to "a.md"),
            disk.run(folders, item("""{"op":"read","folder":"Secret","path":"a.md"}""")).json())
    }
}

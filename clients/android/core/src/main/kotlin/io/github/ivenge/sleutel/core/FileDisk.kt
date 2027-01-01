// The phone's side of Files (DESIGN device-control P11, §6.5; PROTOCOL.md, Files: On the disk): an item is done in the
// documents of the folder the person chose with the system's folder picker, through the Docs the Android layer gives
// (DocumentsContract and ContentResolver; never a file path, never a broad storage permission). A path is gone down
// name by name from the chosen tree, so it cannot leave it: Android's provider itself refuses a document that is not in
// the tree, and its shared storage makes no symlinks. A write is made under a new name in its folder and put in place
// only once it is whole, the old file moved aside first and put back when anything fails; it never makes a file another
// app would run (files-deny.json) and never sets anything that runs (a document has no executable bit). What the question
// names of an item is looked at first (check), and the item is done by the same path read again (run).
package io.github.ivenge.sleutel.core

import java.security.SecureRandom
import java.util.Base64

/** What a document of a chosen folder is: a file, a folder, or something else (a document only an app can show, as a cloud drive's own files). */
enum class DocKind { FILE, FOLDER, OTHER }

/** One document as the provider names it: its id, its display name, its kind, its size (-1: the provider does not say) and when it was changed (ms, 0: not said). */
data class Doc(val id: String, val name: String, val kind: DocKind, val size: Long = -1, val modified: Long = 0)

/** The provider said no: the folder is gone or its access taken back (gone), the document is not there (missing), or another failure, in words that name no path. */
class DocsError(message: String, val gone: Boolean = false, val missing: Boolean = false) : Exception(message)

/** The documents of the chosen folders, as the Android layer reaches them (DocumentsContract), and the core's tests in memory. */
interface Docs {
    /** The chosen folder's own document; DocsError(gone) when Android no longer lets the app use it. */
    fun root(f: Folder): Doc
    fun children(f: Folder, parent: Doc): List<Doc>
    /** At most max bytes from the start of a file. */
    fun read(f: Folder, doc: Doc, max: Int): ByteArray
    fun makeFolder(f: Folder, parent: Doc, name: String): Doc
    /** A new empty file (the provider may give it another name when one is taken: the caller checks). */
    fun create(f: Folder, parent: Doc, name: String): Doc
    /** The whole content of a file, in place of what it held. */
    fun write(f: Folder, doc: Doc, data: ByteArray)
    fun rename(f: Folder, doc: Doc, name: String): Doc
    fun delete(f: Folder, doc: Doc)
}

/** What an item came to (PROTOCOL.md, Files: the answer of an item), as the Go clients' proto.FileResult. */
data class FileResult(
    val status: String = "", val reason: String? = null, val words: String? = null, val op: String = "", val folder: String = "", val path: String = "",
    val entries: List<FileEntry>? = null, val more: Int? = null, val skipped: Int? = null, val size: Long? = null, val modified: Long = 0,
    val text: String? = null, val data: String? = null, val binary: Boolean = false, val hidden: Int = 0, val left: Long? = null, val replaced: Boolean? = null,
) {
    /** The answer in the protocol's shape, with only the fields that say something, in Go's order. */
    fun json(): Map<String, Any?> {
        // Built field by field (not in an apply of the map, whose own size and entries would stand for these).
        val m = linkedMapOf<String, Any?>("status" to status)
        reason?.let { m["reason"] = it }
        words?.let { m["words"] = it }
        m["op"] = op; m["folder"] = folder; m["path"] = path
        entries?.let { e -> m["entries"] = e.map { it.json() } }
        more?.let { m["more"] = it }
        skipped?.let { m["skipped"] = it }
        size?.let { m["size"] = it }
        if (modified != 0L) m["modified"] = modified
        text?.let { m["text"] = it }
        data?.let { m["data"] = it }
        if (binary) m["binary"] = true
        if (hidden != 0) m["hidden"] = hidden
        left?.let { m["left"] = it }
        replaced?.let { m["replaced"] = it }
        return m
    }

    /** What the answer brings: its text and its data as they are sent. */
    fun brought(): Int = (text?.toByteArray(Charsets.UTF_8)?.size ?: 0) + (data?.length ?: 0)
}

/**
 * Files on this phone: the documents of the chosen folders (docs), the phone's home folder as the deny list reads it
 * (the root of its storage), and how text that is read hides what looks like a private key or a token (null: nothing).
 */
class FileDisk(private val docs: Docs, private val home: String = TreePath.PHONE_HOME, private val hide: ((String) -> Pair<String, Int>)? = null) {
    /** What the question names of an item before it is asked: the size of a file a write replaces (-1: none) or that a read brings. */
    data class Look(val size: Long = 0, val replaces: Long = -1)

    private class Fail(val status: String, val reason: String? = null, val words: String? = null) : Exception(reason ?: words)

    companion object {
        /** What a folder whose access Android took back, or that is gone, says (it names no path). */
        const val GONE_WORDS = "Android no longer lets this app use that folder. Choose it again on the Terms screen of the Sleutel client app."
        const val SYSTEM_WORDS = "the app that keeps this folder refused it"
        const val NAME_WORDS = "the app that keeps this folder would have given the file another name"
        private const val OS = "android"
        private val random = SecureRandom()
    }

    private fun refused(reason: String, words: String? = null) = Fail("refused", reason, words)

    private fun failed(e: Exception): Fail = when {
        e is Fail -> e
        e is DocsError && e.gone -> refused(Files.NOT_IN_FOLDERS, GONE_WORDS)
        e is DocsError && e.missing -> Fail("failed", Files.NOT_FOUND)
        // The provider refuses a document that is not in the chosen tree (isChildDocument): what the question named is no longer there.
        e is SecurityException -> refused(Files.NOT_IN_FOLDERS)
        else -> Fail("failed", words = SYSTEM_WORDS)
    }

    private fun tmpName(what: String) = ".sleutel-$what-" + ByteArray(8).also(random::nextBytes).joinToString("") { "%02x".format(it) }

    /** Which chosen folder an item names, by the name the app gave it, and its path in parts; or why it is refused. */
    private fun locate(folders: List<Folder>, it: FileItem): Pair<Folder, List<String>> {
        val f = folders.firstOrNull { f -> f.name == it.folder } ?: throw refused(Files.NOT_IN_FOLDERS)
        val (parts, reason) = Files.parts(it.path, OS)
        if (reason != null) throw refused(reason)
        if (it.op != "list" && parts!!.isEmpty()) throw refused(Files.NOT_A_FILE) // the folder itself is no file
        return f to parts!!
    }

    // A child by its name: as it is written, or, where only one matches in any case, that one (a phone's shared storage
    // does not tell capital letters from small ones, so a second name in other letters cannot be there).
    private fun child(f: Folder, parent: Doc, name: String): Doc? {
        val all = docs.children(f, parent)
        all.firstOrNull { it.name == name }?.let { return it }
        return all.filter { it.name.equals(name, ignoreCase = true) }.singleOrNull()
    }

    /** What the path names, gone down from the chosen folder; a part that is no folder where the path goes on is not-a-folder; not there is not-found. */
    private fun found(f: Folder, parts: List<String>): Doc {
        var cur = docs.root(f)
        for ((i, name) in parts.withIndex()) {
            val c = child(f, cur, name) ?: throw Fail("failed", Files.NOT_FOUND)
            if (i < parts.size - 1 && c.kind != DocKind.FOLDER) throw refused(Files.NOT_A_FOLDER)
            cur = c
        }
        return cur
    }

    private class Target(val have: Doc, val make: List<String>, val existing: Doc?)

    /** Where a write goes: the deepest folder of its path that is there, the folders still to make, and the file there now; refused where the deny list says. */
    private fun target(f: Folder, parts: List<String>): Target {
        var cur = docs.root(f)
        var i = 0
        while (i < parts.size - 1) {
            val c = child(f, cur, parts[i]) ?: break
            if (c.kind != DocKind.FOLDER) throw refused(Files.NOT_A_FOLDER)
            cur = c
            i++
        }
        // The deny list reads the whole path of the file the write would make, from the root of the phone's storage.
        Files.denyParts(Files.splitOS(f.path, OS) + parts, Files.splitOS(home, OS), OS)?.let { throw refused(Files.NEVER_WRITTEN, it.why) }
        val make = parts.subList(i, parts.size - 1)
        val existing = if (make.isEmpty()) child(f, cur, parts.last()) else null
        if (existing != null && existing.kind != DocKind.FILE) throw refused(Files.NOT_A_FILE) // a folder, or a document only an app can open
        return Target(cur, make, existing)
    }

    private fun look(f: Folder, parts: List<String>, it: FileItem): Look {
        if (it.op == "write") {
            val t = target(f, parts)
            return Look(it.bytes.size.toLong(), t.existing?.let { e -> maxOf(e.size, 0) } ?: -1)
        }
        val d = found(f, parts)
        when {
            it.op == "list" && d.kind != DocKind.FOLDER -> throw refused(Files.NOT_A_FOLDER)
            it.op == "read" && d.kind != DocKind.FILE -> throw refused(Files.NOT_A_FILE)
        }
        return Look(maxOf(d.size, 0))
    }

    private fun base(it: FileItem) = FileResult(op = it.op, folder = it.folder, path = it.path)
    private fun FileResult.failing(e: Fail) = copy(status = e.status, reason = e.reason, words = e.words)

    /** What an item would do, before the question: whether its path may be taken at all, and what the question names of it. It changes nothing. */
    fun check(folders: List<Folder>, it: FileItem): Pair<Look?, FileResult> {
        val r = base(it)
        return try {
            val (f, parts) = locate(folders, it)
            val look = look(f, parts, it)
            // A download is refused before the question when it could only be refused after it.
            if (it.op == "read" && it.forWhat == "download") downloadable(parts, head(f, parts))
            look to r
        } catch (e: Exception) { null to r.failing(failed(e)) }
    }

    /** Does one item in the chosen folders and says what it came to; the path is gone down again from the start. */
    fun run(folders: List<Folder>, it: FileItem): FileResult {
        val r = base(it)
        return try {
            val (f, parts) = locate(folders, it)
            when (it.op) {
                "list" -> list(f, parts, r)
                "read" -> read(f, parts, r, it.forWhat == "download")
                else -> write(f, parts, it.bytes, r)
            }
        } catch (e: Exception) { r.failing(failed(e)) }
    }

    private fun list(f: Folder, parts: List<String>, r: FileResult): FileResult {
        val d = found(f, parts)
        if (d.kind != DocKind.FOLDER) throw refused(Files.NOT_A_FOLDER)
        var skipped = 0
        val entries = ArrayList<FileEntry>()
        for (c in docs.children(f, d)) {
            // A name no path of a job can name (a line break in it) is left out and counted: a read of it would be refused,
            // and a line break would split the AI's listing into lines that name no file.
            if (Files.parts(c.name, OS).let { (ps, reason) -> reason != null || ps != listOf(c.name) }) { skipped++; continue }
            when (c.kind) {
                DocKind.FILE -> entries += FileEntry(c.name, "file", maxOf(c.size, 0), c.modified)
                DocKind.FOLDER -> entries += FileEntry(c.name, "folder", 0, c.modified)
                DocKind.OTHER -> skipped++ // a document only an app can open is no file Sleutel reads
            }
        }
        val (shown, more) = Files.order(entries)
        return r.copy(status = "done", entries = shown, more = more, skipped = skipped)
    }

    private class Head(val doc: Doc, val data: ByteArray, val size: Long)

    /** The first READ_BYTES of a file the path names, and its size. */
    private fun head(f: Folder, parts: List<String>): Head {
        val d = found(f, parts)
        if (d.kind != DocKind.FILE) throw refused(Files.NOT_A_FILE)
        // One byte more than is brought says whether the file goes on where the provider does not say how large it is.
        val got = docs.read(f, d, Files.READ_BYTES + 1)
        return Head(d, if (got.size > Files.READ_BYTES) got.copyOf(Files.READ_BYTES) else got, maxOf(d.size, got.size.toLong()))
    }

    // A read for the person's browser brings what is in Sleutel out (a phone's shared storage makes no links, so the path
    // is where it leads), or a file that is no text, whose bytes a plain read brings too; a text file elsewhere never
    // goes this way, with nothing of it hidden, whoever asks for it.
    private fun downloadable(parts: List<String>, h: Head) {
        if (parts.size > 1 && parts[0].equals(Files.OUT, ignoreCase = true)) return
        if (!Files.text(h.data, h.size).text) return
        throw refused(Files.NOT_IN_FOLDERS, Files.DOWNLOAD_WORDS)
    }

    private fun read(f: Folder, parts: List<String>, r: FileResult, download: Boolean): FileResult {
        val h = head(f, parts)
        if (download) downloadable(parts, h)
        val d = h.doc
        val data = h.data
        val size = h.size
        val t = Files.text(data, size)
        val out = r.copy(status = "done", size = size, modified = d.modified)
        if (download) {
            // A download of a cut file would be another file: nothing of it comes. Nothing is hidden: it goes to the person.
            if (size > data.size) return out.copy(left = size)
            return out.copy(data = Base64.getEncoder().encodeToString(data), binary = !t.text, left = 0)
        }
        if (t.text) {
            var text = Files.textString(data, t.n)
            var hidden = 0
            hide?.let { h -> h(text).let { (s, n) -> text = s; hidden = n } }
            return out.copy(text = text, hidden = hidden, left = t.left)
        }
        // A file that is no text is named as such; its bytes come only when it is whole, for the page, never as text.
        return out.copy(binary = true, data = if (t.left == 0L) Base64.getEncoder().encodeToString(data) else null, left = t.left)
    }

    private fun write(f: Folder, parts: List<String>, bytes: ByteArray, r: FileResult): FileResult {
        val t = target(f, parts)
        var dir = t.have
        for (name in t.make) {
            val made = docs.makeFolder(f, dir, name)
            if (made.name != name) { runCatching { docs.delete(f, made) }; throw Fail("failed", words = NAME_WORDS) }
            dir = made
        }
        val name = parts.last()
        // The new content is made whole under a name of its own first, so that no half-written file ever has the name.
        val tmp = docs.create(f, dir, tmpName("write"))
        try { docs.write(f, tmp, bytes) } catch (e: Exception) { runCatching { docs.delete(f, tmp) }; throw e }
        val old = t.existing?.let { e ->
            try { docs.rename(f, e, tmpName("old")) } catch (x: Exception) { runCatching { docs.delete(f, tmp) }; throw x }
        }
        val done = try { docs.rename(f, tmp, name) } catch (e: Exception) { null }
        if (done == null || done.name != name) {
            // Another program took the name meanwhile, or the provider refused: the new file goes, the old one comes back.
            runCatching { docs.delete(f, done ?: tmp) }
            old?.let { o -> runCatching { docs.rename(f, o, name) } }
            throw Fail("failed", words = if (done == null) SYSTEM_WORDS else NAME_WORDS)
        }
        old?.let { o -> runCatching { docs.delete(f, o) } }
        return r.copy(status = "done", size = bytes.size.toLong(), replaced = old != null)
    }
}

// Files on a phone (DESIGN device-control §2.2, P11; clients/protocol/PROTOCOL.md, Files): the pure rules every client
// shares with vectors/files.json, as the Go clients' internal/files/files.go: how a job's path is read, where a write
// never goes (files-deny.json, the core's resource as it is in the repository), how a chosen folder is named and when the
// Terms screen warns of it, what of a file comes as text, how a size is written, how a listing is ordered, what a job may
// hold, and the words of the question. Where a folder the system's folder picker gave is, as the person reads it, is
// TreePath; the documents themselves are FileDisk's (FileDisk.kt).
package io.github.ivenge.sleutel.core

import java.util.Base64
import java.util.Locale

/** One rule of files-deny.json: where Files never writes, on the OSes it names, and why, in the words the refusal gives. */
data class DenyRule(val id: String, val os: List<String>, val kind: String, val parts: String, val starts: List<String>, val names: List<String>,
                    val exts: List<String>, val places: List<String>, val except: List<String>, val by: String, val why: String)

/** How a chosen folder is named, the warning of the Terms screen before it, or why it is refused (own). */
data class Choice(val name: String = "", val warn: String? = null, val refuse: String? = null)

/** What of a file comes as text: whether it is text, how many bytes of what was read are the text, and how many are left. */
data class TextOf(val text: Boolean, val n: Int, val left: Long)

/** One entry of a listing: its name, file or folder, its size (0 for a folder) and when it was changed last (ms). */
data class FileEntry(val name: String, val kind: String, val size: Long = 0, val modified: Long = 0) {
    fun json(): Map<String, Any?> = linkedMapOf("name" to name, "kind" to kind, "size" to size, "modified" to modified)
}

/** A file attached to the chat that a write brings: its name and its bytes in standard base64. */
data class Attachment(val name: String, val data: String)

/**
 * One file of a job: list, read or write, in a folder by its name, at a path; a write brings text or an attachment (bytes
 * is what it writes); forWhat is "download" for a read the page fetches for the person.
 */
data class FileItem(val op: String, val folder: String, val path: String, val forWhat: String? = null, val text: String? = null,
                    val attachment: Attachment? = null, val bytes: ByteArray = ByteArray(0)) {
    override fun equals(other: Any?) = other is FileItem && op == other.op && folder == other.folder && path == other.path && forWhat == other.forWhat &&
        text == other.text && attachment == other.attachment && bytes.contentEquals(other.bytes)
    override fun hashCode() = listOf(op, folder, path, forWhat, text, attachment).hashCode() * 31 + bytes.contentHashCode()
}

/**
 * A folder the person chose for Files on this phone: the name the app gave it (which the phone reports and the AI names
 * it by), the tree the system's folder picker gave (a content address, with the access Android keeps for it), and where
 * it is as the person reads it. The address and the place never leave the phone.
 */
data class Folder(val name: String, val uri: String, val path: String)

/** A folder the folder picker gave, before the app names it: its tree's content address and where it is. */
data class ChosenFolder(val uri: String, val path: String)

@Suppress("UNCHECKED_CAST")
object Files {
    // The limits of PROTOCOL.md, the same on every client.
    const val LIST_ENTRIES = 500
    const val READ_BYTES = 2 shl 20
    const val WRITE_BYTES = 2 shl 20
    const val MAX_ITEMS = 20
    const val PART_BYTES = 255
    const val PATH_BYTES = 4096
    /** What the files of one answer bring at most, text and base64 together: so much fits in what the relay takes from a device. */
    const val ANSWER_BYTES = 16 shl 20

    // The reasons of a files job or item (PROTOCOL.md, A result).
    const val NOT_IN_FOLDERS = "not-in-folders"
    const val BAD_PATH = "bad-path"
    const val NEVER_WRITTEN = "never-written"
    const val NOT_A_FILE = "not-a-file"
    const val NOT_A_FOLDER = "not-a-folder"
    const val NOT_FOUND = "not-found"
    const val TOO_LARGE = "too-large"
    const val TOO_MANY = "too-many-files"
    const val BAD_JOB = "bad-job"

    /** What the Terms screen says before it takes a folder that is the root of the phone's storage or holds it (§1.9). */
    const val HOME_WARNING = "This is your whole home folder. Sleutel could then read everything in it. Choose a folder inside it instead, or confirm."
    const val OWN_WORDS = "This folder holds the Sleutel client's own files (its terms, its keys and its log), so Sleutel may not use it. Choose another folder."
    const val ANSWER_FULL_WORDS = "Together the files of this job come to more than 16 MB. Read this one in a job of its own."
    /** The folder inside a chosen one where the AI puts the files the person should get. */
    const val OUT = "Sleutel out"
    /** Why a read for the person's browser is refused: only what is in Sleutel out, and a file that is no text, go there. */
    const val DOWNLOAD_WORDS = "Sleutel sends to your browser only the files in “Sleutel out” and files that are not text."

    private val deny: Map<String, Any?> by lazy { Json.parse(Shared.text("files-deny.json")) as Map<String, Any?> }

    /** The rules of files-deny.json, in their order. */
    val rules: List<DenyRule> by lazy {
        (deny["rules"] as List<Map<String, Any?>>).map { r ->
            fun l(k: String) = (r[k] as List<String>?) ?: emptyList()
            DenyRule(r.str("id"), l("os"), r.str("kind"), r.str("parts"), l("starts"), l("names"), l("exts"), l("places"), l("except"), r.str("by"), r.str("why"))
        }
    }

    private val foldMore: Map<String, String> by lazy { ((deny["fold"] as Map<String, Any?>)["more"] as Map<String, String>) }

    private fun Map<String, Any?>.str(k: String) = this[k] as String? ?: ""
    private fun bytes(s: String) = s.toByteArray(Charsets.UTF_8).size
    private fun isSep(c: Char) = c == '/' || c == '\\'
    private fun drive(s: String) = s.length >= 2 && s[1] == ':' && (s[0] in 'A'..'Z' || s[0] in 'a'..'z')
    private val winDevices = setOf("con", "prn", "aux", "nul", "conin$", "conout$")

    // A string with a lone surrogate is no UTF-8, as Go's utf8.ValidString says of a broken letter.
    private fun validText(s: String): Boolean {
        var i = 0
        while (i < s.length) {
            val c = s[i]
            if (c.isHighSurrogate()) { if (i + 1 >= s.length || !s[i + 1].isLowSurrogate()) return false; i += 2; continue }
            if (c.isLowSurrogate()) return false
            i++
        }
        return true
    }

    /**
     * The path of a job relative to its folder on an OS (linux, macos, windows, android): its parts, or why it is refused
     * (not-in-folders: it leaves the folder; bad-path: no path a file can have). No parts is the folder itself.
     */
    fun parts(p: String, os: String): Pair<List<String>?, String?> {
        val raw = p.split('/', '\\').filter { it.isNotEmpty() }
        val first = p.indexOfFirst(::isSep).let { if (it >= 0) p.substring(0, it) else p }
        if (p.startsWith("/") || p.startsWith("\\") || drive(first) || first.startsWith("~") || ".." in raw) return null to NOT_IN_FOLDERS
        if (bytes(p) > PATH_BYTES) return null to BAD_PATH
        val out = ArrayList<String>()
        for (x in raw) {
            if (x == ".") continue
            if (bytes(x) > PART_BYTES || x.any { it < ' ' || it in '\u007f'..'\u009f' } || !validText(x)) return null to BAD_PATH
            if (os == "windows" && (x.any { it in ":*?\"<>|" } || x.endsWith(".") || x.endsWith(" ") || windowsDevice(x.substringBefore('.')))) return null to BAD_PATH
            out += x
        }
        return out to null
    }

    private fun windowsDevice(x: String): Boolean {
        val s = x.map { if (it in 'A'..'Z') it + ('a' - 'A') else it }.joinToString("")
        if (s in winDevices) return true
        return s.length == 4 && (s.startsWith("com") || s.startsWith("lpt")) && (s[3] in '0'..'9' || s[3] in "¹²³")
    }

    private fun foldWord(s: String): String {
        val b = StringBuilder()
        var i = 0
        while (i < s.length) {
            val cp = s.codePointAt(i)
            val ch = String(Character.toChars(cp))
            when {
                cp in 'A'.code..'Z'.code -> b.append((cp + 32).toChar())
                foldMore.containsKey(ch) -> b.append(foldMore[ch])
                else -> b.append(ch)
            }
            i += Character.charCount(cp)
        }
        return b.toString()
    }

    /** A name as the deny list compares it (files-deny.json, fold); on Windows without the dots and spaces at its end. */
    fun fold(name: String, os: String): String = foldWord(name).let { if (os == "windows") it.trimEnd('.', ' ') else it }

    /** A real path in parts as its OS writes it: at \ on Windows, at / elsewhere. */
    fun splitOS(p: String, os: String): List<String> =
        if (os == "windows") p.replace('/', '\\').split('\\').filter { it.isNotEmpty() } else p.split('/').filter { it.isNotEmpty() }

    /**
     * The rule of files-deny.json that a write of a file at this real path meets on an OS, or null; home is the person's
     * home folder, disk the OS whose kind of disk the file is on where a client can tell it is another's (a phone cannot:
     * its documents come through their provider), whose rules of endings hold there too and whose names are read as it
     * reads them. The rules of names and starts hold on every OS (files-deny.json, os).
     */
    fun deny(real: String, home: String, os: String, disk: String? = null): DenyRule? = denyParts(splitOS(real, os), splitOS(home, os), os, disk)

    fun denyParts(real: List<String>, home: List<String>, os: String, disk: String? = null): DenyRule? {
        if (real.isEmpty()) return null
        val asOS = if (disk == "windows") "windows" else os
        val parts = real.map { fold(it, asOS) }
        val homes = home.map { fold(it, asOS) }
        val last = parts.last()
        fun starts(list: List<String>, pre: List<String>) = pre.size <= list.size && list.subList(0, pre.size) == pre
        fun split(s: String) = s.split('/').map(::foldWord)
        for (r in rules) {
            if (os !in r.os && !(r.kind == "ext" && disk != null && disk in r.os)) continue
            val of = if (r.parts == "last") listOf(last) else parts
            val meets = when (r.kind) {
                "start" -> of.any { x -> r.starts.any { x.startsWith(foldWord(it)) } }
                "name" -> of.any { x -> r.names.any { x == foldWord(it) } }
                "ext" -> of.any { x -> r.exts.any { x.endsWith(foldWord(it)) } }
                "place" -> starts(parts, homes) && parts.subList(homes.size, parts.size).let { rel -> r.places.any { starts(rel, split(it)) } && r.except.none { starts(rel, split(it)) } }
                else -> false
            }
            if (meets) return r
        }
        return null
    }

    private fun caseless(os: String) = os == "windows" || os == "macos"

    // Whether a is b or lies in it, in parts, in any case where the OS's disk ignores case.
    private fun within(a: List<String>, b: List<String>, os: String): Boolean {
        if (b.size > a.size) return false
        for ((i, x) in b.withIndex()) if (a[i] != x && !(caseless(os) && a[i].equals(x, ignoreCase = true))) return false
        return true
    }

    fun within(a: String, b: String, os: String) = within(splitOS(a, os), splitOS(b, os), os)

    /**
     * How a folder the person chose is named (by its real path), the warning of the Terms screen when it is the home
     * folder (on a phone: the root of its storage) or holds it, or why it is refused (own: it holds the client's own files,
     * or lies in them). own are the client's own folders; taken the names of the folders the terms have already.
     */
    fun choose(path: String, home: String, own: List<String>, taken: List<String>, os: String): Choice {
        val parts = splitOS(path, os)
        val homes = splitOS(home, os)
        if (own.any { within(parts, splitOS(it, os), os) }) return Choice(refuse = "own")
        val holdsHome = within(homes, parts, os)
        if (!holdsHome && own.any { within(splitOS(it, os), parts, os) }) return Choice(refuse = "own")
        var name = when {
            holdsHome && parts.size == homes.size -> "Home" // never the person's account name, which the server would get
            parts.isNotEmpty() -> parts.last()
            else -> path
        }
        if (name in taken) {
            var n = 2
            while ("$name ($n)" in taken) n++
            name = "$name ($n)"
        }
        return Choice(name, if (holdsHome) HOME_WARNING else null)
    }

    // Whether b is UTF-8, strictly: no overlong form, no surrogate, nothing past U+10FFFF, no letter cut off.
    private fun utf8(b: ByteArray, from: Int = 0, to: Int = b.size): Boolean {
        var i = from
        while (i < to) {
            val c = b[i].toInt() and 0xff
            val n = when { c < 0x80 -> 1; c in 0xc2..0xdf -> 2; c in 0xe0..0xef -> 3; c in 0xf0..0xf4 -> 4; else -> return false }
            if (i + n > to) return false
            for (k in 1 until n) if ((b[i + k].toInt() and 0xc0) != 0x80) return false
            if (n >= 3) {
                val c1 = b[i + 1].toInt() and 0xff
                when (c) {
                    0xe0 -> if (c1 < 0xa0) return false
                    0xed -> if (c1 > 0x9f) return false
                    0xf0 -> if (c1 < 0x90) return false
                    0xf4 -> if (c1 > 0x8f) return false
                }
            }
            i += n
        }
        return true
    }

    // Whether b is the start of one letter of UTF-8 that lacks its end: a lead byte and what may follow it so far.
    private fun partial(b: ByteArray, from: Int): Boolean {
        val len = b.size - from
        if (len < 1) return false
        val c = b[from].toInt() and 0xff
        val n = when (c) { in 0xc2..0xdf -> 2; in 0xe0..0xef -> 3; in 0xf0..0xf4 -> 4; else -> return false }
        if (len >= n) return false
        for (k in 1 until len) {
            val x = b[from + k].toInt() and 0xff
            if ((x and 0xc0) != 0x80) return false
            if (k == 1) when (c) {
                0xe0 -> if (x < 0xa0) return false
                0xed -> if (x > 0x9f) return false
                0xf0 -> if (x < 0x90) return false
                0xf4 -> if (x > 0x8f) return false
            }
        }
        return true
    }

    /**
     * What of a file comes as text: read is its first bytes (at most READ_BYTES), size its whole size. It is text when read
     * is UTF-8 without a null byte, a letter that the cut at 2 MB splits left for the next read. left counts the bytes not
     * brought: of a text what follows it, of a file that is no text all of it when it is larger than READ_BYTES.
     */
    fun text(read: ByteArray, size: Long): TextOf {
        val cut = size > read.size
        fun noText() = TextOf(false, 0, if (size > READ_BYTES) size else 0)
        if (utf16(read)) {
            // UTF-16 with its byte-order mark (what Windows PowerShell 5.1 and Notepad's Unicode write): text without a null
            // letter or half of a pair, a unit or a pair that the cut splits left for the next read.
            val be = read[0] == 0xfe.toByte()
            fun unit(i: Int) = if (be) ((read[i].toInt() and 0xff) shl 8) or (read[i + 1].toInt() and 0xff) else ((read[i + 1].toInt() and 0xff) shl 8) or (read[i].toInt() and 0xff)
            var n = read.size
            if (n % 2 == 1) { if (!cut) return noText(); n-- }
            var i = 2
            while (i < n) {
                val u = unit(i)
                if (u == 0 || u in 0xdc00..0xdfff) return noText()
                if (u in 0xd800..0xdbff) {
                    if (i + 2 >= n) { if (cut) { n = i; break }; return noText() }
                    if (unit(i + 2) !in 0xdc00..0xdfff) return noText()
                    i += 2
                }
                i += 2
            }
            return TextOf(true, n, size - n)
        }
        if (read.any { it == 0.toByte() }) return noText()
        if (!utf8(read)) {
            if (!cut) return noText()
            for (k in 1..minOf(3, read.size)) {
                if (utf8(read, 0, read.size - k) && partial(read, read.size - k)) return TextOf(true, read.size - k, size - (read.size - k))
            }
            return noText()
        }
        return TextOf(true, read.size, size - read.size)
    }

    private fun utf16(b: ByteArray) = b.size >= 2 && ((b[0] == 0xff.toByte() && b[1] == 0xfe.toByte()) || (b[0] == 0xfe.toByte() && b[1] == 0xff.toByte()))

    /** The text of the first n bytes of read that text() found to be text: UTF-16 decoded, and without a byte-order mark, which is no letter of it. */
    fun textString(read: ByteArray, n: Int): String = when {
        utf16(read) -> String(read, 2, n - 2, if (read[0] == 0xfe.toByte()) Charsets.UTF_16BE else Charsets.UTF_16LE)
        n >= 3 && read[0] == 0xef.toByte() && read[1] == 0xbb.toByte() && read[2] == 0xbf.toByte() -> String(read, 3, n - 3, Charsets.UTF_8)
        else -> String(read, 0, n, Charsets.UTF_8)
    }

    /** A size as the question and the page write it: 1 byte, 999 bytes, 12 KB, 2.1 MB (1000 bytes to a KB). */
    fun sizeText(n: Long): String = when {
        n == 1L -> "1 byte"
        n < 1000 -> "$n bytes"
        Math.floor(n / 1000.0 + 0.5).toLong() < 1000 -> "${Math.floor(n / 1000.0 + 0.5).toLong()} KB"
        else -> String.format(Locale.ROOT, "%.1f MB", Math.floor(n / 100_000.0 + 0.5) / 10)
    }

    // Names by their code points, as Go compares their UTF-8 bytes (not by UTF-16, which puts a letter beyond the basic
    // plane before some of it).
    private val byCodePoints = Comparator<String> { a, b ->
        var i = 0; var j = 0
        while (i < a.length && j < b.length) {
            val x = a.codePointAt(i); val y = b.codePointAt(j)
            if (x != y) return@Comparator x.compareTo(y)
            i += Character.charCount(x); j += Character.charCount(y)
        }
        (a.length - i).compareTo(b.length - j)
    }

    /** A listing as every client sorts it, folders first, then files, each by the code points of their names; the first LIST_ENTRIES and how many more. */
    fun order(entries: List<FileEntry>): Pair<List<FileEntry>, Int> {
        val s = entries.sortedWith(compareBy<FileEntry> { if (it.kind == "folder") 0 else 1 }.thenComparing({ it.name }, byCodePoints))
        return if (s.size > LIST_ENTRIES) s.subList(0, LIST_ENTRIES) to s.size - LIST_ENTRIES else s to 0
    }

    private val base64 = Regex("^[A-Za-z0-9+/]*={0,2}$")

    /**
     * The items of a files job from its act as it came: its items, or the one the act names itself, or why it is refused
     * whole (bad-job, too-many-files, too-large) before anything is asked or done.
     */
    fun itemsOf(act: Map<String, Any?>): Pair<List<FileItem>, String?> {
        val list: List<Any?> = if ("items" in act) (act["items"] as? List<Any?>)?.takeIf { it.isNotEmpty() } ?: return emptyList<FileItem>() to BAD_JOB else listOf(act)
        if (list.size > MAX_ITEMS) return emptyList<FileItem>() to TOO_MANY
        val out = ArrayList<FileItem>()
        for (raw in list) {
            val (it, reason) = itemOf(raw)
            if (reason != null) return emptyList<FileItem>() to reason
            out += it!!
        }
        return out to null
    }

    private fun itemOf(raw: Any?): Pair<FileItem?, String?> {
        val m = raw as? Map<String, Any?> ?: return null to BAD_JOB
        // A field that is there must be a string; one that is not there is empty (an absent path is the folder itself).
        fun str(k: String): Pair<String?, Boolean> = if (k !in m) null to true else (m[k] as? String) to (m[k] is String)
        val (op, opOk) = str("op")
        if (!opOk || op !in listOf("list", "read", "write")) return null to BAD_JOB
        val (folder, folderOk) = str("folder")
        if (!folderOk || folder.isNullOrEmpty()) return null to BAD_JOB
        val (path, pathOk) = str("path")
        if (!pathOk) return null to BAD_JOB
        val (forWhat, forOk) = str("for")
        if ("for" in m && (!forOk || forWhat != "download" || op != "read")) return null to BAD_JOB
        val item = FileItem(op!!, folder, path ?: "", forWhat)
        if (op != "write") return item to null
        val hasText = "text" in m
        val hasFile = "attachment" in m
        if (hasText == hasFile || (hasText && m["text"] !is String)) return null to BAD_JOB
        if (hasText) {
            val text = m["text"] as String
            val b = text.toByteArray(Charsets.UTF_8)
            if (b.size > WRITE_BYTES) return null to TOO_LARGE
            return item.copy(text = text, bytes = b) to null
        }
        val f = m["attachment"]
        if (f != null && f !is Map<*, *>) return null to BAD_JOB
        val fm = (f as Map<String, Any?>?) ?: emptyMap()
        if (("name" in fm && fm["name"] != null && fm["name"] !is String) || ("data" in fm && fm["data"] != null && fm["data"] !is String)) return null to BAD_JOB
        val data = fm["data"] as String? ?: ""
        if (!base64.matches(data) || data.length % 4 != 0) return null to BAD_JOB
        if (data.length / 4 * 3 > WRITE_BYTES + 2) return null to TOO_LARGE
        val b = try { Base64.getDecoder().decode(data) } catch (e: IllegalArgumentException) { return null to BAD_JOB }
        if (b.size > WRITE_BYTES) return null to TOO_LARGE
        return item.copy(attachment = Attachment(fm["name"] as String? ?: "", data), bytes = b) to null
    }

    /** Where an item is, as the person named the folder: the folder and the folders of the path, joined by ›; for a list the whole path, else without the file's own name. */
    fun place(it: FileItem): Pair<String, String> {
        val parts = parts(it.path, "linux").first ?: emptyList()
        if (it.op == "list") return (listOf(it.folder) + parts).joinToString(" › ") to ""
        if (parts.isEmpty()) return it.folder to ""
        return (listOf(it.folder) + parts.dropLast(1)).joinToString(" › ") to parts.last()
    }

    /**
     * What the question says of an item (§1.6, PROTOCOL.md, Files): its line when it is the job's only one, a note when a
     * write replaces a file (replaces: that file's size, 0 when there is none), and its step when it is one of several.
     * size is what a write brings, or the size of a file read for a download.
     */
    fun words(it: FileItem, size: Long, replaces: Long): Triple<String, String, String> {
        val (place, name) = place(it)
        when {
            it.op == "list" -> return Triple("Sleutel wants to list the folder $place.", "", "List the folder $place")
            it.op == "read" && it.forWhat == "download" -> {
                val s = "“$name” (${sizeText(size)}) in $place to your browser"
                return Triple("Sleutel wants to send $s.", "", "Send $s")
            }
            it.op == "read" -> return Triple("Sleutel wants to read “$name” in $place.", "", "Read “$name” in $place")
        }
        val line = "Sleutel wants to write “$name” (${sizeText(size)}) in $place."
        var step = "Write “$name” (${sizeText(size)}) in $place"
        var note = ""
        if (replaces > 0) {
            note = "It replaces the file “$name” that is there now (${sizeText(replaces)})."
            step += ", in place of the file there now (${sizeText(replaces)})"
        }
        return Triple(line, note, step)
    }
}

/**
 * Where a folder the system's folder picker gave is, as the person reads it, from its tree's provider and document id:
 * the phone's shared storage and its memory cards by their paths (as Android's own provider names its documents), a
 * folder of Downloads by the path it gives, and a folder of another app (a cloud drive, Termux) by the name that app
 * gives it. The phone's storage is its home folder, the one the Terms screen warns of.
 */
object TreePath {
    const val PHONE_HOME = "/storage/emulated/0"
    const val EXTERNAL = "com.android.externalstorage.documents"
    const val DOWNLOADS = "com.android.providers.downloads.documents"

    fun of(authority: String, docId: String, name: String): String {
        if (authority == EXTERNAL && ':' in docId) {
            val volume = docId.substringBefore(':')
            val rel = docId.substringAfter(':').trim('/')
            val root = when (volume) { "primary" -> PHONE_HOME; "home" -> "$PHONE_HOME/Documents"; else -> "/storage/$volume" }
            return if (rel.isEmpty()) root else "$root/$rel"
        }
        if (authority == DOWNLOADS && docId.startsWith("raw:/")) return docId.removePrefix("raw:").trimEnd('/')
        // Another app's folder: its name, as one part, with nothing in it that would read as a folder of its own.
        val clean = name.replace('/', '∕').replace('\\', '∖').filter { it >= ' ' && it !in '\u007f'..'\u009f' }.trim()
        return "/" + clean.ifEmpty { "Folder" }
    }
}

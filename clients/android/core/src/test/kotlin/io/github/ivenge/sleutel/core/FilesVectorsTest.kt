// The pure rules of Files on a phone against clients/protocol/vectors/files.json and files-deny.json, the very cases the
// Go client and the API's tests read: how a path is read, where a write never goes, how a chosen folder is named and when
// it is warned of, what of a file comes as text, how a size is written, how a listing is ordered, what a job may hold,
// and the words of the question. Every os of a case is read, as the Go test reads them, so the phone and the computers
// decide alike.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

@Suppress("UNCHECKED_CAST")
class FilesVectorsTest {
    private val v = Vectors.read("files.json")
    private fun cases(k: String) = v[k] as List<Map<String, Any?>>

    @Test fun theLimitsAreThoseOfTheVectors() {
        assertEquals(
            mapOf("listEntries" to 500L, "readBytes" to 2_097_152L, "writeBytes" to 2_097_152L, "items" to 20L, "partBytes" to 255L, "pathBytes" to 4096L, "answerBytes" to 16_777_216L),
            v["limits"],
        )
        assertEquals(listOf(500, 2_097_152, 2_097_152, 20, 255, 4096, 16_777_216),
            listOf(Files.LIST_ENTRIES, Files.READ_BYTES, Files.WRITE_BYTES, Files.MAX_ITEMS, Files.PART_BYTES, Files.PATH_BYTES, Files.ANSWER_BYTES))
    }

    @Test fun aPathIsReadAsEveryClientReadsIt() {
        val bad = ArrayList<String>()
        var n = 0
        for (c in cases("paths")) for (os in c.strings("os")) {
            n++
            val (parts, reason) = Files.parts(c.str("path"), os)
            val out = c.map("out")
            val want = out["reason"] as String?
            if (reason != want || (reason == null && parts != out.strings("parts"))) bad += "${c.str("name")} ($os): got $parts $reason, want ${out.strings("parts")} $want"
        }
        assertEquals(emptyList<String>(), bad)
        assertTrue(n > 100)
    }

    @Test fun aWriteIsRefusedWhereTheDenyListSays() {
        val bad = ArrayList<String>()
        for (c in cases("deny")) {
            val rule = Files.deny(c.str("path"), c.str("home"), c.str("os"), c["disk"] as String?)
            if (rule != null && rule.why.isBlank()) bad += "${rule.id} says no why"
            if (rule?.id != c["out"] as String?) bad += "${c.str("name")} (${c.str("os")} ${c.str("path")}): got ${rule?.id}, want ${c["out"]}"
        }
        assertEquals(emptyList<String>(), bad)
        assertTrue("a phone has cases that meet a rule and that do not", cases("deny").count { it.str("os") == "android" } >= 10)
    }

    @Test fun aChosenFolderIsNamedWarnedOfOrRefused() {
        val bad = ArrayList<String>()
        for (c in cases("folders")) {
            val got = Files.choose(c.str("path"), c.str("home"), c.strings("own"), c.strings("taken"), c.str("os"))
            val out = c.map("out")
            val want = if (out["refuse"] != null) Choice(refuse = out.str("refuse")) else Choice(out.str("name"), out["warn"] as String?)
            if (got != want) bad += "${c.str("name")}: got $got, want $want"
        }
        assertEquals(emptyList<String>(), bad)
    }

    private fun hex(s: String) = ByteArray(s.length / 2) { s.substring(2 * it, 2 * it + 2).toInt(16).toByte() }

    @Test fun whatOfAFileIsBroughtAsText() {
        val bad = ArrayList<String>()
        for (c in cases("text")) {
            val rep = c.map("repeat")
            val head = if (rep.isEmpty()) ByteArray(0) else hex(rep.str("hex")).let { one -> ByteArray(rep.int("count") * one.size) { one[it % one.size] } }
            val b = hex(c.str("first")) + head + hex(c.str("hex")) + hex(c.str("then"))
            val read = b.copyOf(minOf(b.size, Files.READ_BYTES))
            val got = Files.text(read, b.size.toLong())
            val out = c.map("out")
            if (got.text != out.bool("text") || got.left != out.long("left") || (got.text && got.n != out.int("textBytes"))) bad += "${c.str("name")}: got $got, want $out"
            (out["as"] as String?)?.let { if (!got.text || Files.textString(read, got.n) != it) bad += "${c.str("name")}: the text is ${Files.textString(read, got.n)}" }
        }
        assertEquals(emptyList<String>(), bad)
    }

    @Test fun aSizeIsWrittenAsEveryClientWritesIt() {
        for (c in v["sizes"] as List<List<Any?>>) assertEquals(c[1], Files.sizeText((c[0] as Number).toLong()))
    }

    @Test fun aListingComesInTheOrderOfTheVectors() {
        for (c in cases("lists")) {
            val make = c.map("make")
            val out = c.map("out")
            if (make.isNotEmpty()) {
                val entries = (0 until make.int("files")).map { FileEntry("f" + it.toString().padStart(3, '0'), "file") } +
                    (0 until make.int("folders")).map { FileEntry("d$it", "folder") }
                val (shown, more) = Files.order(entries)
                assertEquals(c.str("name"), listOf(out.long("count"), out.strings("first"), out.str("last"), out.long("more")),
                    listOf(shown.size.toLong(), shown.take(3).map { it.name }, shown.last().name, more.toLong()))
            } else {
                val entries = (c["entries"] as List<Map<String, Any?>>).map { FileEntry(it.str("name"), it.str("kind")) }
                val (shown, more) = Files.order(entries)
                assertEquals(c.str("name"), out.strings("order") to out.long("more"), shown.map { it.name } to more.toLong())
            }
        }
    }

    @Test fun whatAJobMayHold() {
        val bad = ArrayList<String>()
        for (c in cases("jobs")) {
            val act = LinkedHashMap(c.map("act"))
            if (c.int("textBytes") > 0) act["text"] = "a".repeat(c.int("textBytes"))
            if (c.int("attachmentBytes") > 0) act["attachment"] = mapOf("name" to "big.bin", "data" to Base64.getEncoder().encodeToString(ByteArray(c.int("attachmentBytes"))))
            // The act as the poll brings it: read from its JSON, so that numbers and lists are what the phone gets.
            val (items, reason) = Files.itemsOf(Json.parse(Json.write(act)) as Map<String, Any?>)
            val out = c.map("out")
            if (reason != out["reason"] as String? || (reason == null && items.size.toLong() != out.long("items"))) bad += "${c.str("name")}: got ${items.size} $reason, want $out"
        }
        assertEquals(emptyList<String>(), bad)
    }

    @Test fun theQuestionSaysWhatHappens() {
        for (w in cases("words")) {
            val i = w.map("item")
            val it = FileItem(i.str("op"), i.str("folder"), i.str("path"), i["for"] as String?)
            val (line, note, step) = Files.words(it, w.long("size"), w.long("replaces"))
            assertEquals(listOf(w.str("line"), w.str("note"), w.str("step")), listOf(line, note, step))
        }
    }

    // Every rule of the shared list is built in and read: a phone that lost one would write where the computers refuse.
    @Test fun theDenyListIsTheSharedOneAsItIs() {
        assertEquals(Vectors.file("files-deny.json").readText(), Shared.text("files-deny.json"))
        val ids = ((Json.parse(Vectors.file("files-deny.json").readText()) as Map<String, Any?>)["rules"] as List<Map<String, Any?>>).map { it.str("id") }
        assertEquals(ids, Files.rules.map { it.id })
        assertTrue("a phone never writes an app package", Files.rules.any { it.id == "android-runs" && "android" in it.os && ".apk" in it.exts })
    }
}

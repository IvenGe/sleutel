// The trees of clients/protocol/vectors/files.json that a phone's documents can hold (files and folders: Android's
// shared storage makes no symlinks, pipes or junctions), built in a documents provider in memory, a chosen folder in it,
// one item, and what it comes to, also in the tree after it. The Go clients build the same trees on their own disks.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

@Suppress("UNCHECKED_CAST")
class FilesTreesTest {
    @Test fun theTreesOfTheVectorsInAPhonesDocuments() {
        val bad = ArrayList<String>()
        var n = 0
        for (c in Vectors.cases("files.json", "trees")) {
            if ("android" !in c.strings("os")) continue
            n++
            val name = c.str("name")
            val docs = FakeDocs()
            for (e in c["tree"] as List<Map<String, Any?>>) when {
                "file" in e -> docs.file(e.str("path"), e.str("file"))
                e.bool("dir") -> docs.dir(e.str("path"))
                else -> error("$name: a phone's documents have no ${e.keys}")
            }
            val folders = (c["folders"] as List<Map<String, Any?>>).map { Folder(it.str("name"), docs.uriOf(it.str("path")), "/t/" + it.str("path")) }
            val (items, reason) = Files.itemsOf(c.map("item"))
            assertNull(name, reason)
            val disk = FileDisk(docs, home = "/t/home-of-nobody")
            val (look, checked) = disk.check(folders, items[0])
            val r = disk.run(folders, items[0])
            val out = c.map("out")
            if (r.status != out.str("status") || r.reason != out["reason"] as String?) { bad += "$name: got ${r.status} ${r.reason} (${r.words}), want ${out.str("status")} ${out["reason"]}"; continue }
            // What the question is asked about says no less than what the item then does.
            if (out.str("status") == "refused" && (look != null || checked.reason != out.str("reason"))) bad += "$name: the check before the question gave $look ${checked.reason}"
            (out["rule"] as String?)?.let { id -> if (r.words != Files.rules.first { it.id == id }.why) bad += "$name: words ${r.words}" }
            (out["words"] as String?)?.let { if (r.words != it) bad += "$name: words ${r.words}, want $it" }
            (out["text"] as String?)?.let { if (r.text != it) bad += "$name: text ${r.text}" }
            (out["entries"] as List<List<String>>?)?.let { want ->
                if (r.entries?.map { listOf(it.name, it.kind) } != want || r.more?.toLong() != out.long("more") || r.skipped?.toLong() != out.long("skipped")) bad += "$name: entries ${r.entries} ${r.more} ${r.skipped}"
            }
            (out["replaced"] as Boolean?)?.let { if (r.replaced != it || r.size != out.long("size")) bad += "$name: replaced ${r.replaced} size ${r.size}" }
            for (a in out["after"] as List<Map<String, Any?>>? ?: emptyList()) {
                // A file's mode is none of a phone's documents: no app can make one that runs by writing it.
                if (a.bool("none")) { if (docs.at(a.str("path")) != null) bad += "$name: ${a.str("path")} is there" }
                else if (docs.text(a.str("path")) != a.str("file")) bad += "$name: ${a.str("path")} holds ${docs.text(a.str("path"))}"
            }
            docs.names().filter { it.startsWith(".sleutel-") }.forEach { bad += "$name: left behind $it" }
        }
        assertEquals(emptyList<String>(), bad)
        assertTrue("the trees a phone can hold are read: $n", n >= 15)
    }
}

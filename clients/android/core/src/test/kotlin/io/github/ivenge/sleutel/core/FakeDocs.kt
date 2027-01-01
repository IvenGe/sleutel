// A documents provider in memory, as the core's tests use it in place of Android's DocumentsContract: a tree of folders
// and files under made-up content addresses, access that can be taken back, names made unique as Android's own
// FileSystemProvider makes them ("name (1).ext"), virtual documents that cannot be opened, calls that can be made to
// fail, and a record of every call.
package io.github.ivenge.sleutel.core

import java.util.concurrent.CopyOnWriteArrayList

class FakeDocs : Docs {
    class Node(val id: String, var name: String, var parent: Node?, val folder: Boolean, var bytes: ByteArray = ByteArray(0), val virtual: Boolean = false) {
        val children = ArrayList<Node>()
        var modified = 1_766_650_000_000L
    }

    private var next = 0
    private val top = Node("doc-0", "", null, true)
    private val byId = HashMap<String, Node>().apply { put(top.id, top) }
    val calls = CopyOnWriteArrayList<String>()
    /** The content addresses whose access Android took back. */
    val revoked = HashSet<String>()
    /** A call that fails, by its record (as "rename report.md"): the provider says no. */
    var failing: (String) -> Boolean = { false }
    /** A size the provider does not know (COLUMN_SIZE null), for every file. */
    var noSizes = false

    fun uriOf(path: String) = "content://org.example.fake/tree/" + path

    private fun node(path: String, makeFolders: Boolean): Node? {
        var cur = top
        for (part in path.split('/').filter { it.isNotEmpty() }) {
            cur = cur.children.firstOrNull { it.name == part } ?: if (makeFolders) add(cur, part, true) else return null
        }
        return cur
    }

    private fun add(parent: Node, name: String, folder: Boolean, bytes: ByteArray = ByteArray(0), virtual: Boolean = false): Node {
        val n = Node("doc-" + (++next), name, parent, folder, bytes, virtual)
        parent.children += n
        byId[n.id] = n
        return n
    }

    fun file(path: String, text: String) = file(path, text.toByteArray(Charsets.UTF_8))
    fun file(path: String, bytes: ByteArray): Node {
        val parent = node(path.substringBeforeLast('/', ""), true)!!
        parent.children.removeAll { it.name == path.substringAfterLast('/') }
        return add(parent, path.substringAfterLast('/'), false, bytes)
    }

    fun dir(path: String) = node(path, true)!!
    fun virtual(path: String) = add(node(path.substringBeforeLast('/', ""), true)!!, path.substringAfterLast('/'), false, virtual = true)
    fun at(path: String): Node? = node(path, false)
    fun text(path: String): String? = at(path)?.takeIf { !it.folder }?.bytes?.toString(Charsets.UTF_8)
    /** Every name in the tree, from the top, for the test that nothing of a write is left behind. */
    fun names(): List<String> = byId.values.filter { it !== top && live(it) }.map { it.name }

    private fun live(n: Node): Boolean { var p: Node? = n; while (p != null && p !== top) { if (p.parent?.children?.contains(p) != true) return false; p = p.parent }; return true }

    private fun doc(n: Node) = Doc(n.id, n.name, if (n.folder) DocKind.FOLDER else if (n.virtual) DocKind.OTHER else DocKind.FILE,
        if (n.folder || noSizes) -1 else n.bytes.size.toLong(), n.modified)

    private fun call(what: String) {
        calls += what
        if (failing(what)) throw DocsError("the app that keeps this folder refused it")
    }

    private fun of(f: Folder, d: Doc): Node {
        val n = byId[d.id]?.takeIf { live(it) } ?: throw DocsError("not there", missing = true)
        // A document is reached only in the tree that was chosen, as Android's provider checks isChildDocument.
        val root = node(f.uri.removePrefix(uriOf("")), false) ?: throw DocsError("not there", missing = true)
        var p: Node? = n
        while (p != null && p !== root) p = p.parent
        if (p == null) throw SecurityException("not in the tree")
        return n
    }

    // A name that is taken gets " (1)", " (2)" … before its ending, as FileSystemProvider's buildUniqueFile.
    private fun unique(parent: Node, name: String): String {
        if (parent.children.none { it.name == name }) return name
        val dot = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
        var i = 1
        while (true) {
            val n = name.substring(0, dot) + " ($i)" + name.substring(dot)
            if (parent.children.none { it.name == n }) return n
            i++
        }
    }

    override fun root(f: Folder): Doc {
        if (f.uri in revoked) throw DocsError("access taken back", gone = true)
        val n = node(f.uri.removePrefix(uriOf("")), false) ?: throw DocsError("gone", gone = true)
        if (!n.folder) throw DocsError("gone", gone = true)
        return doc(n)
    }

    override fun children(f: Folder, parent: Doc): List<Doc> { call("children ${parent.name}"); return of(f, parent).children.map(::doc) }

    override fun read(f: Folder, doc: Doc, max: Int): ByteArray {
        call("read ${doc.name}")
        val n = of(f, doc)
        if (n.virtual || n.folder) throw DocsError("cannot be opened")
        return n.bytes.copyOf(minOf(max, n.bytes.size))
    }

    override fun makeFolder(f: Folder, parent: Doc, name: String): Doc {
        call("makeFolder $name")
        val p = of(f, parent)
        return doc(add(p, unique(p, name), true))
    }

    override fun create(f: Folder, parent: Doc, name: String): Doc {
        call("create ${if (name.startsWith(".sleutel-")) name.substringBeforeLast('-') else name}")
        val p = of(f, parent)
        return doc(add(p, unique(p, name), false))
    }

    override fun write(f: Folder, doc: Doc, data: ByteArray) {
        call("write ${if (doc.name.startsWith(".sleutel-")) doc.name.substringBeforeLast('-') else doc.name}")
        of(f, doc).bytes = data.copyOf()
    }

    override fun rename(f: Folder, doc: Doc, name: String): Doc {
        call("rename ${if (name.startsWith(".sleutel-")) name.substringBeforeLast('-') else name}")
        val n = of(f, doc)
        n.name = unique(n.parent!!, name)
        return doc(n)
    }

    override fun delete(f: Folder, doc: Doc) {
        call("delete ${if (doc.name.startsWith(".sleutel-")) doc.name.substringBeforeLast('-') else doc.name}")
        val n = of(f, doc)
        n.parent!!.children.remove(n)
    }
}

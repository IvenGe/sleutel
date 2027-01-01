// Files on the phone through Android's documents providers (DESIGN device-control P11, §6.5): the folders the person chose
// with the system's folder picker (ACTION_OPEN_DOCUMENT_TREE), held by the access Android persists for each tree, and
// listed, read and written through DocumentsContract and ContentResolver only. The app asks for no storage permission and
// opens no file path, so it reaches nothing but the trees the person gave it, and the provider itself refuses a document
// that is not in its tree. Every decision (which path, which name, whether to write at all) is the core's FileDisk; this
// is the Docs it goes through.
package io.github.ivenge.sleutel

import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import io.github.ivenge.sleutel.core.ChosenFolder
import io.github.ivenge.sleutel.core.Doc
import io.github.ivenge.sleutel.core.DocKind
import io.github.ivenge.sleutel.core.Docs
import io.github.ivenge.sleutel.core.DocsError
import io.github.ivenge.sleutel.core.FileDisk
import io.github.ivenge.sleutel.core.Folder
import io.github.ivenge.sleutel.core.TreePath
import java.io.ByteArrayOutputStream
import java.io.FileNotFoundException
import java.io.FileOutputStream

class PhoneDocs(private val app: Context) : Docs {
    private val cr get() = app.contentResolver
    private val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED, Document.COLUMN_FLAGS)

    companion object {
        /** Every file is made as bytes: a provider then keeps the name as given and adds no ending of its own. */
        const val BYTES = "application/octet-stream"
        /** What the folder picker is asked for: a tree to read and write, whose access Android keeps. */
        const val PICK_FLAGS = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
        /** The access kept of a tree: reading and writing, no more. */
        const val KEEP_FLAGS = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
    }

    private fun tree(f: Folder): Uri = Uri.parse(f.uri)

    /** Whether Android still lets the app read and write a tree: the access it kept when the person picked it. */
    fun allowed(uri: String) = cr.persistedUriPermissions.any { it.uri.toString() == uri && it.isReadPermission && it.isWritePermission }

    /** Gives the access to a tree back. */
    fun release(uri: String) {
        try { cr.releasePersistableUriPermission(Uri.parse(uri), KEEP_FLAGS) } catch (e: SecurityException) { /* it was given back already */ }
    }

    /** The trees the app holds access to now. */
    fun held(): List<String> = cr.persistedUriPermissions.map { it.uri.toString() }

    // What the provider said no with, as the core reads it: a document that is not there, or the provider's refusal in
    // words that name no path. A SecurityException (a document outside the tree, access taken back) goes on as it is.
    private fun <T> guard(block: () -> T): T = try { block() } catch (e: FileNotFoundException) { throw DocsError("not there", missing = true) }
        catch (e: SecurityException) { throw e } catch (e: DocsError) { throw e } catch (e: Exception) { throw DocsError(FileDisk.SYSTEM_WORDS) }

    private fun docOf(c: Cursor): Doc {
        val flags = if (c.isNull(5)) 0 else c.getInt(5)
        val kind = when {
            c.getString(2) == Document.MIME_TYPE_DIR -> DocKind.FOLDER
            flags and Document.FLAG_VIRTUAL_DOCUMENT != 0 -> DocKind.OTHER // only its app can open it (a cloud drive's own documents)
            else -> DocKind.FILE
        }
        return Doc(c.getString(0), c.getString(1) ?: "", kind, if (c.isNull(3)) -1 else c.getLong(3), if (c.isNull(4)) 0 else c.getLong(4))
    }

    private fun query(uri: Uri): List<Doc> = guard {
        cr.query(uri, columns, null, null, null)?.use { c -> buildList { while (c.moveToNext()) add(docOf(c)) } } ?: throw DocsError(FileDisk.SYSTEM_WORDS)
    }

    private fun one(uri: Uri?): Doc = query(uri ?: throw DocsError(FileDisk.SYSTEM_WORDS)).singleOrNull() ?: throw DocsError("not there", missing = true)

    private fun uriOf(f: Folder, d: Doc): Uri = DocumentsContract.buildDocumentUriUsingTree(tree(f), d.id)

    /** A tree the folder picker gave, as the core names and places it (TreePath), before it is a folder of Files. */
    fun chosen(uri: Uri): ChosenFolder {
        val id = DocumentsContract.getTreeDocumentId(uri)
        val name = one(DocumentsContract.buildDocumentUriUsingTree(uri, id)).name
        return ChosenFolder(uri.toString(), TreePath.of(uri.authority ?: "", id, name))
    }

    override fun root(f: Folder): Doc {
        if (!allowed(f.uri)) throw DocsError("access taken back", gone = true)
        val t = tree(f)
        return try { one(DocumentsContract.buildDocumentUriUsingTree(t, DocumentsContract.getTreeDocumentId(t))) }
        catch (e: DocsError) { throw DocsError("gone", gone = true) }
    }

    override fun children(f: Folder, parent: Doc): List<Doc> = query(DocumentsContract.buildChildDocumentsUriUsingTree(tree(f), parent.id))

    override fun read(f: Folder, doc: Doc, max: Int): ByteArray = guard {
        cr.openInputStream(uriOf(f, doc))?.use { input ->
            val out = ByteArrayOutputStream()
            val buf = ByteArray(64 * 1024)
            while (out.size() < max) {
                val n = input.read(buf, 0, minOf(buf.size, max - out.size()))
                if (n < 0) break
                out.write(buf, 0, n)
            }
            out.toByteArray()
        } ?: throw DocsError(FileDisk.SYSTEM_WORDS)
    }

    override fun makeFolder(f: Folder, parent: Doc, name: String): Doc = one(guard { DocumentsContract.createDocument(cr, uriOf(f, parent), Document.MIME_TYPE_DIR, name) })

    override fun create(f: Folder, parent: Doc, name: String): Doc = one(guard { DocumentsContract.createDocument(cr, uriOf(f, parent), BYTES, name) })

    override fun write(f: Folder, doc: Doc, data: ByteArray) {
        guard {
            // "wt": the whole content, in place of what the new file held; on the disk before the rename puts it in place.
            cr.openOutputStream(uriOf(f, doc), "wt")?.use { out ->
                out.write(data)
                out.flush()
                (out as? FileOutputStream)?.fd?.sync()
                true
            } ?: throw DocsError(FileDisk.SYSTEM_WORDS)
        }
    }

    override fun rename(f: Folder, doc: Doc, name: String): Doc {
        val u = uriOf(f, doc)
        return one(guard { DocumentsContract.renameDocument(cr, u, name) } ?: u)
    }

    override fun delete(f: Folder, doc: Doc) {
        guard { if (!DocumentsContract.deleteDocument(cr, uriOf(f, doc))) throw DocsError(FileDisk.SYSTEM_WORDS) }
    }
}

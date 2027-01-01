// The core holds every decision of the app, so it may not lean on Android: no android.* import (the module has no
// Android classes on its classpath either), and each file says at its top what it is for.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class PurityTest {
    private val src = File(Vectors.protocol, "../android/core/src/main/kotlin").canonicalFile

    @Test fun noFileOfTheCoreImportsAndroid() {
        val files = src.walkTopDown().filter { it.extension == "kt" }.toList()
        assertTrue("the core's files are found", files.size >= 10)
        assertEquals(emptyList<String>(), files.filter { f -> f.readLines().any { it.trimStart().startsWith("import android") || it.contains("android.") && !it.trimStart().startsWith("//") && !it.contains("\"") } }.map { it.name })
    }

    @Test fun everyFileStartsWithACommentThatSaysWhatItIsFor() {
        val all = src.walkTopDown().filter { it.extension == "kt" } + File(Vectors.protocol, "../android/core/src/test/kotlin").canonicalFile.walkTopDown().filter { it.extension == "kt" }
        assertEquals(emptyList<String>(), all.filter { !it.readLines().first().startsWith("// ") }.map { it.name }.toList())
    }
}

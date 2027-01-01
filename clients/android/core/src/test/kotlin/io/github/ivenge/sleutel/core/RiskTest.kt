// The device risk list, read from clients/protocol/risk.json itself (a resource of the core, not a copy), against every
// case of vectors/risk.json, and read in a time that grows with a command's length, as the Go client and the page read it.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RiskTest {
    @Test fun everyRiskCaseOfTheVectors() {
        val cases = Vectors.cases("risk.json", "cases")
        assertTrue(cases.size >= 400)
        val wrong = cases.mapNotNull { c ->
            val got = Risk.of(c.str("command"), c.str("shell")).map { it.id }
            if (got != c.strings("reasons")) "${c.str("shell")}: ${c.str("command").take(120)}: got $got, want ${c.strings("reasons")}" else null
        }
        assertEquals(emptyList<String>(), wrong)
        assertEquals("Sleutel asks although you allowed commands, because this command changes what starts on its own.", Risk.line(Risk.of("crontab -e", "bash")))
        assertEquals("", Risk.line(emptyList()))
    }

    @Test fun theBuiltInListsAreTheSharedFilesThemselves() {
        for (name in listOf("risk.json", "runs-anything.json", "redact.json", "terminals.json")) {
            assertEquals(name, Vectors.file(name).readText(), Shared.text(name))
        }
        assertEquals(8, Shared.risk.size)
        assertTrue(Shared.terminals.getValue("android").any { it.name == "Termux" })
    }

    @Test fun theRiskPatternsReadALongCommandInLinearTime() {
        data class C(val name: String, val head: String, val unit: String, val end: String)
        for (c in listOf(
            C("a=( after (", "(", " a=(", ""), C("a=` after `", "`", " a=`", ""), C("nice -( after (", "(", " nice -(", ""),
            C("find -exec nice", "", " -exec nice", ""), C("osascript -s osascript", "osascript", " -s osascript", " -"),
            C("a=( in one word", "(", "a=(", ""), C("a=( values of 66", "(", " " + "a=(".repeat(22), ""),
            C("backticks before nohup", "FO", "`", "\n"), C("rm -r options", "rm", " -r", " x"),
            C("env a===", "| env a", "=", " x"), C("git push and tabs", "git push ", "\t", "_"), C("dd", "", " dd", ""),
            C("curl -", "", " curl -", "|"), C("ii in a word", "", "/ii", ""),
        )) {
            fun read(n: Int): Long {
                val command = c.head + c.unit.repeat((n - c.head.length - c.end.length) / c.unit.length) + c.end
                var best = Long.MAX_VALUE
                repeat(3) {
                    val t0 = System.nanoTime()
                    for (shell in listOf("bash", "powershell", "cmd")) Risk.of(command, shell)
                    best = minOf(best, System.nanoTime() - t0)
                }
                return best
            }
            read(4000) // warm the patterns
            val short = read(4000); val long = read(16000)
            assertTrue("${c.name}: ${short / 1000} µs for 4,000 characters, ${long / 1000} µs for 16,000", long <= 10 * short + 20_000_000)
        }
    }
}

// The core reads and writes JSON itself: org.json's Android stub throws in JVM tests, and Maven's org.json reads
// numbers and keys otherwise than Android's does, so one small reader serves the phone and the tests alike.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class JsonTest {
    @Test fun readsEveryKindOfValue() {
        val v = Json.parse("""{"a":1,"b":-2.5e3,"c":"x\"\\\/\b\f\n\r\tu\u00e9\ud83d\ude00","d":[true,false,null],"e":{},"f":1766650000000}""")
        assertEquals(mapOf("a" to 1L, "b" to -2500.0, "c" to "x\"\\/\b\u000c\n\r\tu\u00e9\ud83d\ude00", "d" to listOf(true, false, null), "e" to emptyMap<String, Any?>(), "f" to 1766650000000L), v)
    }

    @Test fun keepsTheOrderOfKeys() {
        assertEquals(listOf("z", "a", "m"), (Json.parse("""{"z":1,"a":2,"m":3}""") as Map<*, *>).keys.toList())
    }

    @Test fun refusesWhatIsNoJson() {
        for (bad in listOf("", "{", "[1,]", "{\"a\":}", "01", "\"\u0001\"", "tru", "1 2", "{\"a\" 1}", "\"\\x\"", "nan")) {
            assertThrows(bad, Json.Error::class.java) { Json.parse(bad) }
        }
    }

    @Test fun writesWhatItReads() {
        val v = mapOf("job" to "j-1", "n" to 3L, "ok" to true, "none" to null, "list" to listOf("a\nb", 1.5), "text" to "é <b> \u0007 \u2028")
        val s = Json.write(v)
        assertEquals("""{"job":"j-1","n":3,"ok":true,"none":null,"list":["a\nb",1.5],"text":"é <b> \u0007 """ + "\u2028" + "\"}", s)
        assertEquals(v, Json.parse(s))
    }

    @Test fun aDeepNestingIsRefusedRatherThanOverflowingTheStack() {
        assertThrows(Json.Error::class.java) { Json.parse("[".repeat(100000)) }
    }
}

// The lists every Sleutel client shares (clients/protocol): the device risk list, the programs a command prefix may not
// be on its own, what the client hides in output, and the terminals. They are the core's resources as the files are in
// the repository (core/build.gradle.kts takes them from clients/protocol), so the phone decides by the very lists the
// server, the page and the Go clients read, with no copy that could drift.
package io.github.ivenge.sleutel.core

data class SharedPattern(val re: String, val flags: String, val shells: List<String>?)
data class SharedRisk(val id: String, val text: String, val patterns: List<SharedPattern>)
data class RedactPattern(val what: String, val re: String, val flags: String, val keep: Int)
data class RedactList(val marker: String, val patterns: List<RedactPattern>)
data class Terminal(val match: String, val name: String, val dialog: Boolean, val typing: Boolean)

/** How the words after a program that starts others are read (runs-anything.json, wrappers; PROTOCOL.md, Prefixes). */
data class Wrapper(
    val subcommands: Boolean = false, val permutes: Boolean = false, val assigns: Boolean = false, val evaluates: Boolean = false,
    val clusters: String = "", val numbers: Boolean = false, val operands: Int = 0,
    val runs: List<String> = emptyList(), val values: List<String> = emptyList(), val flags: List<String> = emptyList(),
)

data class RunsAnything(
    val refuse: Map<String, List<String>>, val refusePatterns: Map<String, List<String>>, val wrappers: Map<String, Wrapper>,
    val warn: Map<String, String>, val aliases: Map<String, String>, val alone: Map<String, List<String>>,
    val texts: Map<String, String>, val examples: Map<String, String>,
)

@Suppress("UNCHECKED_CAST")
object Shared {
    fun text(name: String): String =
        (Shared::class.java.getResourceAsStream("/$name") ?: error("the built-in $name is missing")).use { it.readBytes().toString(Charsets.UTF_8) }

    private fun obj(name: String) = Json.parse(text(name)) as Map<String, Any?>
    private fun Map<String, Any?>.s(k: String) = this[k] as String? ?: ""
    private fun Map<String, Any?>.b(k: String) = this[k] as Boolean? ?: false
    private fun Map<String, Any?>.l(k: String) = this[k] as List<String>? ?: emptyList()
    private fun Map<String, Any?>.m(k: String) = this[k] as Map<String, Any?>? ?: emptyMap()

    val risk: List<SharedRisk> by lazy {
        (obj("risk.json")["reasons"] as List<Map<String, Any?>>).map { r ->
            SharedRisk(r.s("id"), r.s("text"), (r["patterns"] as List<Map<String, Any?>>).map { SharedPattern(it.s("re"), it.s("flags"), it["shells"] as List<String>?) })
        }
    }

    val redact: RedactList by lazy {
        val o = obj("redact.json")
        RedactList(o.s("marker"), (o["patterns"] as List<Map<String, Any?>>).map { RedactPattern(it.s("what"), it.s("re"), it.s("flags"), (it["keep"] as Number?)?.toInt() ?: 0) })
    }

    val terminals: Map<String, List<Terminal>> by lazy {
        obj("terminals.json").filterKeys { it != "about" }.mapValues { (_, v) -> (v as List<Map<String, Any?>>).map { Terminal(it.s("match"), it.s("name"), it.b("dialog"), it.b("typing")) } }
    }

    val runsAnything: RunsAnything by lazy {
        val o = obj("runs-anything.json")
        fun lists(k: String) = o.m(k).filterKeys { it != "about" }.mapValues { (_, v) -> v as List<String> }
        fun strings(k: String) = o.m(k).filterValues { it is String }.mapValues { (_, v) -> v as String }
        RunsAnything(
            refuse = lists("refuse"), refusePatterns = lists("refusePatterns"),
            wrappers = o.m("wrappers").filterValues { it is Map<*, *> }.mapValues { (_, v) ->
                val w = v as Map<String, Any?>
                Wrapper(w.b("subcommands"), w.b("permutes"), w.b("assigns"), w.b("evaluates"), w.s("clusters"), w.b("numbers"),
                    (w["operands"] as Number?)?.toInt() ?: 0, w.l("runs"), w.l("values"), w.l("flags"))
            },
            warn = strings("warn"), aliases = strings("aliases"), alone = lists("alone"), texts = strings("texts"), examples = strings("examples"),
        )
    }
}

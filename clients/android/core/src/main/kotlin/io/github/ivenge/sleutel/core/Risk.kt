// The device risk list (clients/protocol/risk.json, DESIGN device-control §2.3): commands that are asked about although a
// grant covers them, whatever the phone's network. A help, not a guarantee: it only adds questions. It reads the command
// as the Go clients and the page read it (PROTOCOL.md, The risk list), shells that the command starts included.
package io.github.ivenge.sleutel.core

data class RiskReason(val id: String, val text: String)

object Risk {
    private class Rule(val reason: RiskReason, val patterns: List<Pair<Pattern, List<String>?>>)

    private val rules: List<Rule> by lazy {
        Shared.risk.map { r -> Rule(RiskReason(r.id, r.text), r.patterns.map { Pattern.compile(it.re, it.flags) to it.shells }) }
    }

    // The shells a command can start, with the family of their patterns; of cmd's switches before /c it reads eight at most.
    private val shellCalls: List<Pair<Pattern, String>> by lazy {
        listOf(
            Pattern.compile("(^|[^A-Za-z0-9_.-])((ba|z|da|k|mk|fi|c|tc|a)?sh|wsl)(\\.exe)?\\s", "i") to "posix",
            Pattern.compile("(^|[^A-Za-z0-9_.-])(powershell|pwsh)(\\.exe)?\\s", "i") to "powershell",
            Pattern.compile("(^|[^A-Za-z0-9_.-])cmd(\\.exe)?\\s+(/\\S+\\s+){0,8}/[ckr]\\b", "i") to "cmd",
        )
    }

    /** The text the patterns read: a carriage return, a vertical tab and every Unicode space but the plain one as a plain space, ſ as s and K as k. */
    fun text(command: String): String = buildString(command.length) {
        for (c in command) append(
            when {
                c == '\u000b' || c == '\r' || c == '\u0085' || c == '\u00a0' || c == '\u1680' || c in '\u2000'..'\u200a' ||
                    c == '\u2028' || c == '\u2029' || c == '\u202f' || c == '\u205f' || c == '\u3000' || c == '\ufeff' -> ' '
                c == '\u017f' -> 's'
                c == '\u212a' -> 'k'
                else -> c
            }
        )
    }

    /** The reasons of the list that a command meets, in the list's order. */
    fun of(command: String, shell: String): List<RiskReason> {
        val t = text(command)
        val fams = mutableListOf(Plain.family(shell))
        for ((re, fam) in shellCalls) if (fam !in fams && re.containsMatchIn(t)) fams += fam
        return rules.filter { r -> r.patterns.any { (re, shells) -> (shells.isNullOrEmpty() || shells.any { it in fams }) && re.containsMatchIn(t) } }.map { it.reason }
    }

    /** The line of the question when the list flagged a command (§1.6). */
    fun line(risks: List<RiskReason>): String {
        if (risks.isEmpty()) return ""
        val t = risks.map { it.text }
        val joined = if (t.size == 1) t[0] else t.dropLast(1).joinToString(", ") + " and " + t.last()
        return "Sleutel asks although you allowed commands, because this command $joined."
    }
}

// Pair (DESIGN device-control §1.3): the address and code from Pair a device… in Sleutel, or the pairing link; the app
// asks in its own confirmation first (a real touch), then makes a new key in the Keystore, posts the pairing with the
// key's proof, shows the check code of its own key to compare with the page, and waits for the confirm there. A new
// pairing starts with everything off.
package io.github.ivenge.sleutel

import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.widget.EditText
import android.widget.TextView
import io.github.ivenge.sleutel.core.Answers
import io.github.ivenge.sleutel.core.Client
import io.github.ivenge.sleutel.core.ClientError
import io.github.ivenge.sleutel.core.Confirmation
import io.github.ivenge.sleutel.core.JavaHttp
import io.github.ivenge.sleutel.core.Kind
import io.github.ivenge.sleutel.core.PairingInfo
import io.github.ivenge.sleutel.core.Pairing
import io.github.ivenge.sleutel.core.Protocol
import io.github.ivenge.sleutel.core.Texts

class PairActivity : SecureActivity() {
    private lateinit var address: EditText
    private lateinit var code: EditText
    private lateinit var name: EditText
    private lateinit var said: TextView
    @Volatile private var left = false
    private val http = JavaHttp()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        page(Texts.PAIR_TITLE) {
            text(Texts.PAIR_LABELS[0], 14f)
            address = EditText(this@PairActivity).apply { inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI; hint = "https://sleutel.example.org" }
            addView(address)
            text(Texts.PAIR_LINK, 13f)
            text(Texts.PAIR_LABELS[1], 14f)
            code = EditText(this@PairActivity).apply { inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS; hint = "K7Q4-M2XD" }
            addView(code)
            text(Texts.PAIR_LABELS[2], 14f)
            name = EditText(this@PairActivity).apply { inputType = InputType.TYPE_CLASS_TEXT; setText("Phone") }
            addView(name)
            button(Texts.PAIR_BUTTONS[0]) { pair() }
            said = text("", 15f)
            text(Texts.PAIR_HINT, 13f)
        }
    }

    override fun onDestroy() {
        left = true
        http.abort()
        super.onDestroy()
    }

    private fun pair() {
        val typed = address.text.toString().trim()
        val (origin, c) = try {
            if (typed.contains("#pair=")) Protocol.parseLink(typed) else Protocol.originOf(typed) to Protocol.normalCode(code.text.toString())
        } catch (e: Protocol.AddressError) { said.text = e.message; return }
        if (c.isEmpty()) { said.text = Protocol.CODE_WORDS; return }
        Pairing.onPhone(origin)?.let { said.text = it; return }
        val host = Protocol.hostOf(origin)
        val n = name.text.toString().trim().ifEmpty { "Phone" }
        background({
            core.agent.mayWiden()?.let { return@background it }
            val (q, line) = Texts.pairQuestion(host)
            if (!core.asker.confirm(Confirmation(q, listOf(line), Texts.PAIR_BUTTONS[0], Texts.PAIR_BUTTONS[1]))) return@background null
            if (core.agent.state().pairing != null) core.agent.unpair() // one server at a time: pairing again unpairs the old one first
            val key = DeviceKeys.create()
            try {
                val p = Pairing.pair(http, origin, c, n, "Android " + Build.VERSION.RELEASE, core.version(), listOf(Kind.COMMANDS.id), key)
                runOnUiThread { said.text = Texts.waiting(p.check) }
                Pairing.waitConfirm(Client(p.origin, p.device, key, http, core.version())) { ms -> !left && try { Thread.sleep(ms); true } catch (e: InterruptedException) { false } }
                core.agent.setPairing(PairingInfo(p.origin, p.device, n, System.currentTimeMillis()))
                core.connect()
                PAIRED + Texts.paired(host)
            } catch (e: ClientError) {
                DeviceKeys.delete()
                Answers.text(e, host)
            } catch (e: Exception) {
                DeviceKeys.delete()
                throw e
            }
        }) { m ->
            said.text = m?.removePrefix(PAIRED) ?: ""
            if (m?.startsWith(PAIRED) == true) said.postDelayed({ finish() }, 2500)
        }
    }

    companion object { private const val PAIRED = "\u0000" }
}

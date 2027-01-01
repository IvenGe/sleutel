// The app's own confirmation (DESIGN device-control §1.9, §2.8): before a widening of the terms, a pairing, Resume,
// Unpair or clearing the log. It takes its two buttons only by a real touch (GateButton), as the question screen does
// (on Android 11 only its No while another accessibility service that can tap is on); leaving it without an answer is Cancel.
package io.github.ivenge.sleutel

import android.os.Build
import android.os.SystemClock
import io.github.ivenge.sleutel.core.Confirmation
import io.github.ivenge.sleutel.core.OtherTaps
import io.github.ivenge.sleutel.core.QuestionBox
import io.github.ivenge.sleutel.core.QuestionGate

class ConfirmActivity : SecureActivity() {
    private var gate = QuestionGate(SystemClock.uptimeMillis())
    private var shown: String? = null

    // Android 11 does not mark a touch another accessibility service sent: while one that can tap is on, only the No (index 1) acts.
    private fun other() = OtherTaps.unmarked(Build.VERSION.SDK_INT, PhoneFacts.otherServices(this))
    private fun newGate() = QuestionGate(SystemClock.uptimeMillis(), only = other()?.let { 1 })

    private val listener: (QuestionBox.Open?) -> Unit = { open -> runOnUiThread { show(open) } }

    override fun onResume() {
        super.onResume()
        gate = newGate()
        core.confirms.listen(listener)
    }

    override fun onPause() {
        core.confirms.unlisten(listener)
        gate.hidden(SystemClock.uptimeMillis())
        super.onPause()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) gate.shown(SystemClock.uptimeMillis()) else gate.hidden(SystemClock.uptimeMillis())
    }

    override fun onDestroy() {
        shown?.let { core.confirms.answer(it, false) } // left without an answer: Cancel
        super.onDestroy()
    }

    private fun show(open: QuestionBox.Open?) {
        if (open == null) { if (shown != null) finish(); return }
        if (open.id == shown) return
        shown = open.id
        val c = open.what as Confirmation
        page(c.title) {
            for (l in c.lines) text(l)
            other()?.let { text(OtherTaps.words(it.name, c.no), 15f, AMBER) }
            gap()
            addView(GateButton(this@ConfirmActivity, c.yes, 0, { gate }) { answer(open.id, it == 0) })
            addView(GateButton(this@ConfirmActivity, c.no, 1, { gate }) { answer(open.id, it == 0) })
        }
        gate = newGate()
    }

    private fun answer(id: String, yes: Boolean) {
        core.confirms.answer(id, yes)
        shown = null
        finish()
    }
}

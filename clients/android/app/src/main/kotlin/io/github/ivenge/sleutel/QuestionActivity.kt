// The question screen (DESIGN device-control §1.6, §2.8, §6.5): opened by tapping the question's notification, on an
// unlocked phone only (it does not show over the lock screen). It holds the whole question, the command or the steps
// through show() in a scrolling monospace box with its size, the notes in amber, and three buttons: Allow once, Allow
// this chat for N minutes and Don't allow. A button acts only on a real touch (GateButton), never in the first second
// and never while something covers the screen; on Android 11, while another accessibility service that can tap is on,
// only Don't allow acts, and the screen says why. No answer in time is a No; until then the notification can open it again.
package io.github.ivenge.sleutel

import android.graphics.Typeface
import android.os.Build
import android.os.SystemClock
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import io.github.ivenge.sleutel.core.OtherTaps
import io.github.ivenge.sleutel.core.Question
import io.github.ivenge.sleutel.core.QuestionBox
import io.github.ivenge.sleutel.core.QuestionGate
import io.github.ivenge.sleutel.core.Questions

class QuestionActivity : SecureActivity() {
    private var gate = QuestionGate(SystemClock.uptimeMillis())
    private var shown: String? = null

    // Android 11 does not mark a touch another accessibility service sent: while one that can tap is on, only Don't allow (index 2) acts.
    private fun other() = OtherTaps.unmarked(Build.VERSION.SDK_INT, PhoneFacts.otherServices(this))
    private fun newGate() = QuestionGate(SystemClock.uptimeMillis(), only = other()?.let { 2 })

    private val listener: (QuestionBox.Open?) -> Unit = { open -> runOnUiThread { show(open) } }

    override fun onResume() {
        super.onResume()
        gate = newGate()
        core.questions.listen(listener)
    }

    override fun onPause() {
        core.questions.unlisten(listener)
        gate.hidden(SystemClock.uptimeMillis())
        super.onPause()
    }

    // The screen counts its first second again whenever it comes back to the front: a touch meant for what covered it lands on nothing.
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) gate.shown(SystemClock.uptimeMillis()) else gate.hidden(SystemClock.uptimeMillis())
    }

    private fun show(open: QuestionBox.Open?) {
        if (open == null) { finish(); return } // answered, stopped or timed out: nothing to show
        if (open.id == shown) return
        shown = open.id
        val q = open.what as Question
        page(q.title) {
            for (l in q.lines) text(l)
            q.box?.let { box ->
                val lines = box.text.split("\n")
                val numbered = if (lines.size > 1) lines.mapIndexed { i, l -> "${i + 1}  $l" }.joinToString("\n") else box.text
                val mono = TextView(this@QuestionActivity).apply { text = numbered; typeface = Typeface.MONOSPACE; textSize = 15f; setTextIsSelectable(false) }
                addView(HorizontalScrollView(this@QuestionActivity).apply { addView(mono) })
                text(box.size(), 13f)
            }
            for (n in q.notes) text(n, 15f, AMBER)
            other()?.let { text(OtherTaps.words(it.name, q.buttons[2]), 15f, AMBER) }
            gap()
            val row = LinearLayout(this@QuestionActivity).apply { orientation = LinearLayout.VERTICAL; filterTouchesWhenObscured = true }
            q.buttons.forEachIndexed { i, label -> row.addView(GateButton(this@QuestionActivity, label, i, { gate }) { pressed -> answer(open.id, pressed) }) }
            addView(row)
            text(q.footer, 13f)
        }
        gate = newGate()
    }

    private fun answer(id: String, button: Int) {
        core.questions.answer(id, Questions.answerOf(button))
        finish()
    }
}

// What Sleutel did (DESIGN device-control §1.8, §3.8): the log on this phone, newest first, never sent anywhere; Leave
// typed text out of this log; and Clear the log, once the app's own confirmation asked.
package io.github.ivenge.sleutel

import android.widget.Switch
import io.github.ivenge.sleutel.core.Confirmation
import io.github.ivenge.sleutel.core.Logbook
import io.github.ivenge.sleutel.core.Source
import io.github.ivenge.sleutel.core.Texts
import java.time.ZoneId

class LogActivity : SecureActivity() {
    override fun onResume() {
        super.onResume()
        render()
    }

    @Suppress("UseSwitchCompatOrMaterialCode") // the framework's own switch: the app carries no AndroidX
    private fun render(): Unit = page(Texts.SCREENS[4]) {
        val terms = core.agent.state().terms
        addView(Switch(this@LogActivity).apply {
            text = Texts.LEAVE_TYPED_OUT
            isChecked = terms.settings.leaveTypedOut
            setOnCheckedChangeListener { _, v ->
                background({ core.agent.changeTerms(terms.copy(settings = terms.settings.copy(leaveTypedOut = v)), Source.APP) }) { render() }
            }
        })
        button(Texts.CLEAR_LOG) {
            background({
                if (core.asker.confirm(Confirmation(Texts.CLEAR_LOG_QUESTION, emptyList(), Texts.CLEAR_LOG_BUTTONS[0], Texts.CLEAR_LOG_BUTTONS[1]))) core.agent.clearLog()
                null
            }) { render() }
        }
        gap()
        val now = System.currentTimeMillis()
        val lines = core.log.read().asReversed().take(500)
        if (lines.isEmpty()) text(Texts.LOG_EMPTY)
        for (e in lines) text(Logbook.line(e, now, ZoneId.systemDefault()), 14f)
    }
}

// What this app is (DESIGN device-control §1.2, the first-run screen with the phone's words), shown before anything
// else on the first start: Go on, or Quit.
package io.github.ivenge.sleutel

import android.os.Bundle
import io.github.ivenge.sleutel.core.Texts

class FirstRunActivity : SecureActivity() {
    companion object {
        const val PREFS = "sleutel"
        const val SEEN = "firstRunSeen"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setResult(RESULT_CANCELED)
        page(Texts.FIRST_RUN_TITLE) {
            for (l in Texts.FIRST_RUN) text(l)
            gap()
            button(Texts.FIRST_RUN_BUTTONS[0]) {
                getSharedPreferences(PREFS, MODE_PRIVATE).edit().putBoolean(SEEN, true).apply()
                setResult(RESULT_OK)
                finish()
            }
            button(Texts.FIRST_RUN_BUTTONS[1]) { finish() }
        }
    }
}

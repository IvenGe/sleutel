// A button of the question screen and of the app's confirmations (DESIGN device-control §2.8): it acts only on a real
// touch it saw itself, pressed and let go on it with one finger that stayed on it, by the core's QuestionGate (a finger,
// a stylus or a mouse, never covered, never sent through accessibility, not in the first second; a finger that slides
// off, a second finger or a press Android cancels answers nothing), and never on performClick, which another
// accessibility service or a key can send without touching anything. Other accessibility services can neither read nor
// press it on Android 14 and later (accessibilityDataSensitive), and a touch through a window over it is dropped
// (filterTouchesWhenObscured).
package io.github.ivenge.sleutel

import android.annotation.SuppressLint
import android.app.KeyguardManager
import android.content.Context
import android.os.Build
import android.view.MotionEvent
import android.view.View
import android.widget.Button
import io.github.ivenge.sleutel.core.QuestionGate

@SuppressLint("ViewConstructor", "ClickableViewAccessibility") // made in code only; a click without a touch must do nothing, so onTouchEvent never clicks
class GateButton(c: Context, label: String, private val index: Int, private val gate: () -> QuestionGate, private val onPressed: (Int) -> Unit) : Button(c) {
    init {
        text = label
        isAllCaps = false
        filterTouchesWhenObscured = true
        if (Build.VERSION.SDK_INT >= 34) setAccessibilityDataSensitive(View.ACCESSIBILITY_DATA_SENSITIVE_YES)
    }

    override fun onTouchEvent(e: MotionEvent): Boolean {
        // Android gives this button the press's ACTION_UP wherever the finger ends: the gate hears where it is and how many there are.
        val t = QuestionGate.touchOf(e.actionMasked, e.pointerCount, e.x, e.y, width, height, e.eventTime, e.getToolType(0), e.flags, index) ?: return true
        isPressed = (t.down || t.moving) && t.inside
        // A question is never answered on a locked phone; what ends a press still ends it.
        if (!t.moving && context.getSystemService(KeyguardManager::class.java).isKeyguardLocked) { gate().pressed(t.copy(inside = false)); return true }
        val pressed = gate().pressed(t)
        if (pressed != null) onPressed(pressed)
        return true
    }

    /** A click that comes without a touch (accessibility, a key, another program) answers nothing. */
    override fun performClick(): Boolean = false
}

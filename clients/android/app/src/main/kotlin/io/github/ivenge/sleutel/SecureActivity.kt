// What every screen of the app shares (DESIGN device-control §6.5, §2.8): FLAG_SECURE, so that each is black in Sleutel's
// own screenshots and in any other app's, the system bars kept clear of the text, and plain framework views built in
// code, so that the app needs no library for its screens.
package io.github.ivenge.sleutel

import android.app.Activity
import android.graphics.Typeface
import android.os.Bundle
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

abstract class SecureActivity : Activity() {
    protected val core: Core get() = (application as SleutelApp).core

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
    }

    protected fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()

    /** A dialog's window is its own: it gets FLAG_SECURE as every screen of the app does. */
    protected fun <D : android.app.Dialog> D.secure(): D = apply {
        window?.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
    }

    /** A screen: a title and what build adds, in a column that scrolls, clear of the system bars. */
    protected fun page(title: String, build: LinearLayout.() -> Unit) {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(16), dp(16), dp(24))
        }
        col.heading(title)
        col.build()
        val scroll = ScrollView(this).apply { addView(col); filterTouchesWhenObscured = true }
        scroll.setOnApplyWindowInsetsListener { v, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        setContentView(scroll)
        title.also { setTitle(it) }
    }

    protected fun LinearLayout.heading(s: String, size: Float = 22f): TextView = text(s, size).apply { setTypeface(typeface, Typeface.BOLD); setPadding(0, dp(8), 0, dp(8)) }

    protected fun LinearLayout.text(s: String, size: Float = 16f, color: Int? = null): TextView {
        val t = TextView(this@SecureActivity)
        t.text = s
        t.textSize = size
        color?.let { t.setTextColor(it) }
        t.setPadding(0, dp(4), 0, dp(4))
        addView(t)
        return t
    }

    protected fun LinearLayout.button(label: String, onClick: () -> Unit): Button {
        val b = Button(this@SecureActivity)
        b.text = label
        b.isAllCaps = false
        b.setOnClickListener { onClick() }
        addView(b)
        return b
    }

    protected fun LinearLayout.gap() = addView(View(this@SecureActivity), LinearLayout.LayoutParams(1, dp(12)))

    /** Runs work away from the screen's thread (it may wait for a confirmation or the server) and hands its text to done there. */
    protected fun background(work: () -> String?, done: (String?) -> Unit) {
        Thread {
            val r = try { work() } catch (e: Exception) { e.message ?: e.javaClass.simpleName }
            runOnUiThread { if (!isFinishing && !isDestroyed) done(r) }
        }.start()
    }

    companion object {
        /** The colour of the lines that warn (amber, §1.6). */
        const val AMBER = 0xFFB26A00.toInt()
    }
}

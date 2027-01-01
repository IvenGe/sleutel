// The Sleutel client accessibility service (DESIGN device-control §6.5): the person turns it on in Settings ›
// Accessibility, after Android's own warning, and only then can Sleutel see the screen and tap and type here. It is the
// Android layer only: it hands the core what Android says (the windows with their apps, the accessibility tree, a
// screenshot) and does what the core decided (dispatchGesture, performGlobalAction, ACTION_SET_TEXT, the accessibility
// input method of Android 13 and later, the IME action of Return). Every action goes through the core's guard first
// (ScreenJobs.act), which sends nothing while a question is open, nothing into this app and nothing on the lock screen;
// the setText and Return below refuse this app's own fields once more. It draws the frame as its own
// TYPE_ACCESSIBILITY_OVERLAY windows: a red border and the Stop Sleutel button, with no SYSTEM_ALERT_WINDOW.
package io.github.ivenge.sleutel

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.accessibilityservice.GestureDescription
import android.accessibilityservice.InputMethod
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PixelFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import android.widget.Button
import io.github.ivenge.sleutel.core.Encoding
import io.github.ivenge.sleutel.core.Field
import io.github.ivenge.sleutel.core.Frame
import io.github.ivenge.sleutel.core.FrameEdge
import io.github.ivenge.sleutel.core.Hands
import io.github.ivenge.sleutel.core.Node
import io.github.ivenge.sleutel.core.PhoneScreen
import io.github.ivenge.sleutel.core.Raster
import io.github.ivenge.sleutel.core.Rect
import io.github.ivenge.sleutel.core.Screenshots
import io.github.ivenge.sleutel.core.Stroke
import io.github.ivenge.sleutel.core.Taken
import io.github.ivenge.sleutel.core.Texts
import io.github.ivenge.sleutel.core.Window
import io.github.ivenge.sleutel.core.WindowNodes
import java.io.ByteArrayOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

private fun rectOf(r: android.graphics.Rect) = Rect(r.left, r.top, r.right, r.bottom)

class SleutelAccessibility : AccessibilityService() {
    companion object {
        /** What the service's configuration (res/xml/accessibility.xml) asks Android for, and no more. */
        const val NEEDS = AccessibilityServiceInfo.CAPABILITY_CAN_RETRIEVE_WINDOW_CONTENT or AccessibilityServiceInfo.CAPABILITY_CAN_PERFORM_GESTURES or
            AccessibilityServiceInfo.CAPABILITY_CAN_TAKE_SCREENSHOT
        private const val WAIT_MS = 5_000L
        private const val MAX_NODES = 4_000
        private const val MAX_DEPTH = 200
    }

    private val main by lazy { Handler(Looper.getMainLooper()) }
    private val shots = Executors.newSingleThreadExecutor()
    private var screen: Screen? = null
    private val core get() = (application as SleutelApp).core

    override fun onServiceConnected() {
        super.onServiceConnected()
        screen = Screen().also { core.attach(it) }
    }

    override fun onUnbind(intent: android.content.Intent?): Boolean { detach(); return super.onUnbind(intent) }

    override fun onDestroy() { detach(); shots.shutdown(); super.onDestroy() }

    private fun detach() {
        screen?.let { it.frame.hide(); core.detach(it) }
        screen = null
    }

    // The apps that come to the front, offered on the Terms screen for blanking: the app knows no other list of apps.
    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) event.packageName?.toString()?.let { core.seen(it) }
    }

    override fun onInterrupt() {}

    // Android 13 and later: the service is also an input method, for fields that ACTION_SET_TEXT cannot set. Android
    // calls this only where it has input methods for services.
    @android.annotation.SuppressLint("NewApi")
    override fun onCreateInputMethod(): InputMethod = InputMethod(this)

    /** A screenshot as a Bitmap the core paints, crops, scales and encodes; let go when the core is done with it. */
    private class BitmapRaster(private val b: Bitmap) : Raster {
        override val width get() = b.width
        override val height get() = b.height
        override fun black(r: Rect) { Canvas(b).drawRect(r.left.toFloat(), r.top.toFloat(), r.right.toFloat(), r.bottom.toFloat(), Paint().apply { color = Color.BLACK }) }
        override fun crop(r: Rect): Raster = if (r.left == 0 && r.top == 0 && r.width == b.width && r.height == b.height) this
            else BitmapRaster(Bitmap.createBitmap(b, r.left, r.top, r.width, r.height))
        override fun scaled(w: Int, h: Int): Raster = if (w == b.width && h == b.height) this else BitmapRaster(Bitmap.createScaledBitmap(b, w, h, true))
        override fun encode(e: Encoding): ByteArray = ByteArrayOutputStream().also {
            if (e.type == "image/png") b.compress(Bitmap.CompressFormat.PNG, 100, it) else b.compress(Bitmap.CompressFormat.JPEG, e.quality, it)
        }.toByteArray()
        override fun release() = b.recycle()
    }

    inner class Screen : PhoneScreen {
        override val hands: Hands = Fingers()
        override val frame: Frame = Overlay()

        override fun bounds(): Rect = rectOf(getSystemService(WindowManager::class.java).maximumWindowMetrics.bounds).let { Rect(0, 0, it.width, it.height) }

        override fun windows(): List<Window> = (this@SleutelAccessibility.windows ?: emptyList()).map { w ->
            val r = android.graphics.Rect()
            w.getBoundsInScreen(r)
            // A window whose root Android does not give names no app: the core blanks it while any app is blanked. The soft
            // keyboard is the input method's window: its keys type into the window that has the input focus.
            Window(w.root?.packageName?.toString(), rectOf(r), w.layer, w.isFocused, w.id, ime = w.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD)
        }

        override fun capture(): Taken {
            val done = CountDownLatch(1)
            var got: Taken = Taken.Error(Screenshots.ERROR_INTERNAL)
            takeScreenshot(Display.DEFAULT_DISPLAY, shots, object : TakeScreenshotCallback {
                override fun onSuccess(r: ScreenshotResult) {
                    val hb = r.hardwareBuffer
                    try {
                        val hw = Bitmap.wrapHardwareBuffer(hb, r.colorSpace)
                        val soft = hw?.copy(Bitmap.Config.ARGB_8888, true) // a hardware bitmap cannot be painted on
                        hw?.recycle()
                        if (soft != null) got = Taken.Pic(BitmapRaster(soft))
                    } finally {
                        hb.close()
                        done.countDown()
                    }
                }
                override fun onFailure(code: Int) { got = Taken.Error(code); done.countDown() }
            })
            return if (done.await(WAIT_MS, TimeUnit.MILLISECONDS)) got else Taken.Error(Screenshots.ERROR_INTERNAL)
        }

        override fun tree(): List<WindowNodes> {
            val ws = this@SleutelAccessibility.windows ?: emptyList()
            if (ws.isEmpty()) return rootInActiveWindow?.let { listOf(WindowNodes(it.packageName?.toString(), 0, nodeOf(it), focused = true)) } ?: emptyList()
            return ws.map { w -> val root = w.root; WindowNodes(root?.packageName?.toString(), w.layer, root?.let(::nodeOf), w.isFocused, w.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD) }
        }

        // The tree as the core reads it, at most 4,000 nodes and 200 deep; a password field's text is never read.
        private fun nodeOf(root: AccessibilityNodeInfo): Node {
            var count = 0
            fun conv(n: AccessibilityNodeInfo, depth: Int): Node {
                count++
                val r = android.graphics.Rect()
                n.getBoundsInScreen(r)
                val kids = ArrayList<Node>()
                if (depth < MAX_DEPTH) for (i in 0 until n.childCount) {
                    if (count >= MAX_NODES) break
                    n.getChild(i)?.let { kids += conv(it, depth + 1) }
                }
                return Node(n.className?.toString() ?: "", if (n.isPassword) null else n.text?.toString(), if (n.isPassword) null else n.contentDescription?.toString(),
                    rectOf(r), n.packageName?.toString(), n.isPassword, n.isClickable, n.isEditable, kids)
            }
            return conv(root, 0)
        }

        // The person's Touch & hold delay (Settings › Accessibility): a long press lasts past it.
        override fun longPressTimeout(): Long = ViewConfiguration.getLongPressTimeout().toLong()

        override fun label(pkg: String): String = try {
            packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
        } catch (e: Exception) { pkg }
    }

    /** The service's hands, the one place that sends anything; each call waits for Android's answer. */
    private inner class Fingers : Hands {
        override fun gesture(strokes: List<Stroke>): Boolean {
            val g = GestureDescription.Builder()
            val descs = strokes.map { st ->
                val p = Path()
                p.moveTo(st.path[0].first, st.path[0].second)
                for (pt in st.path.drop(1)) p.lineTo(pt.first, pt.second)
                // A stroke with a hold keeps its finger down (willContinue) for the hold below.
                GestureDescription.StrokeDescription(p, st.startMs, st.durationMs, st.holdMs > 0).also { g.addStroke(it) }
            }
            if (!send(g.build(), strokes.maxOf { it.startMs + it.durationMs })) return false
            // The hold: the same finger stays still at its end, then lets go; lifted while moving, it would fling the list on.
            val held = strokes.indices.filter { strokes[it].holdMs > 0 }
            if (held.isEmpty()) return true
            val h = GestureDescription.Builder()
            for (i in held) {
                val end = strokes[i].path.last()
                h.addStroke(descs[i].continueStroke(Path().apply { moveTo(end.first, end.second) }, 0, strokes[i].holdMs, false))
            }
            return send(h.build(), held.maxOf { strokes[it].holdMs })
        }

        // dispatchGesture, waited for until Android says it completed; false when it was cancelled or not taken.
        private fun send(g: GestureDescription, ms: Long): Boolean {
            val done = CountDownLatch(1)
            var ok = false
            val sent = dispatchGesture(g, object : GestureResultCallback() {
                override fun onCompleted(d: GestureDescription?) { ok = true; done.countDown() }
                override fun onCancelled(d: GestureDescription?) { done.countDown() }
            }, main)
            return sent && done.await(ms + WAIT_MS, TimeUnit.MILLISECONDS) && ok
        }

        override fun global(action: Int) = performGlobalAction(action)

        private fun field(): AccessibilityNodeInfo? = findFocus(AccessibilityNodeInfo.FOCUS_INPUT)?.takeIf { it.packageName?.toString() != packageName }

        override fun focused(): Field? {
            val n = findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return null
            return Field(n.packageName?.toString(), n.isEditable, n.isPassword, if (n.isPassword) null else n.text?.toString(), n.textSelectionStart, n.textSelectionEnd, n.isShowingHintText)
        }

        override fun setText(text: String, cursor: Int): Boolean {
            val n = field() ?: return false
            if (!n.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text) })) return false
            n.performAction(AccessibilityNodeInfo.ACTION_SET_SELECTION, Bundle().apply {
                putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_START_INT, cursor)
                putInt(AccessibilityNodeInfo.ACTION_ARGUMENT_SELECTION_END_INT, cursor)
            })
            return true
        }

        override fun ime(): Boolean = Build.VERSION.SDK_INT >= 33 && inputMethod?.let { it.currentInputStarted && it.currentInputConnection != null } == true

        override fun commit(text: String): Boolean {
            if (Build.VERSION.SDK_INT < 33) return false
            val c = inputMethod?.currentInputConnection ?: return false
            c.commitText(text, 1, null)
            return true
        }

        override fun imeEnter(): Boolean = field()?.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id) == true

        override fun enterKey(): Boolean {
            if (Build.VERSION.SDK_INT < 33) return false
            val c = inputMethod?.currentInputConnection ?: return false
            c.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
            c.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER))
            return true
        }
    }

    /**
     * The frame: four red strips along the edges and the Stop Sleutel button, each a window of its own, so that it covers
     * nothing else: a window of this app is black in Sleutel's screenshots and never tapped (§2.8 rule 1). The strips
     * take no touch, so Android does not list them; the core knows them by their place. The button takes any touch,
     * because stopping only narrows.
     */
    private inner class Overlay : Frame {
        private val views = ArrayList<View>()

        override fun show(): Boolean {
            val done = CountDownLatch(1)
            var ok = false
            main.post {
                try { if (views.isEmpty()) add(); ok = true } catch (e: RuntimeException) { remove() } finally { done.countDown() }
            }
            return done.await(2, TimeUnit.SECONDS) && ok
        }

        override fun hide() { main.post { remove() } }

        private fun params(w: Int, h: Int, gravity: Int, touchable: Boolean) = WindowManager.LayoutParams(w, h, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or WindowManager.LayoutParams.FLAG_SECURE or
                (if (touchable) 0 else WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE), PixelFormat.TRANSLUCENT).apply {
            this.gravity = gravity
            fitInsetsTypes = 0
            layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
        }

        private fun add() {
            val wm = getSystemService(WindowManager::class.java)
            val full = WindowManager.LayoutParams.MATCH_PARENT
            // The frame of §1.8: 4 px, red. Android lists no window that takes no touch, so the core paints these strips
            // black in every picture by their place (FrameEdge) and keeps every touch off them.
            for ((w, h, g) in listOf(Triple(full, FrameEdge.PX, Gravity.TOP), Triple(full, FrameEdge.PX, Gravity.BOTTOM), Triple(FrameEdge.PX, full, Gravity.START), Triple(FrameEdge.PX, full, Gravity.END))) {
                val v = View(this@SleutelAccessibility).apply { setBackgroundColor(Color.RED) }
                wm.addView(v, params(w, h, g, touchable = false))
                views += v
            }
            val dp = resources.displayMetrics.density
            val stop = Button(this@SleutelAccessibility).apply {
                text = Texts.STOP_BUTTON
                isAllCaps = false
                setTextColor(Color.WHITE)
                setBackgroundColor(Color.RED)
                setOnClickListener { Thread { core.agent.stopNow() }.start() }
            }
            wm.addView(stop, params(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END, touchable = true).apply {
                x = (8 * dp).toInt(); y = (48 * dp).toInt() // below the status bar, so the clock and the battery stay seen
            })
            views += stop
        }

        private fun remove() {
            val wm = getSystemService(WindowManager::class.java)
            for (v in views) try { wm.removeView(v) } catch (e: IllegalArgumentException) { /* already gone */ }
            views.clear()
        }
    }
}

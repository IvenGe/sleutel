// A screenshot made what the model takes, and the model's pixels mapped back to the phone's screen (DESIGN
// device-control §4.4), as the Go client's internal/fit: at most fit.edge pixels on the long side and fit.tokens visual
// tokens (1456 and 1568 unless the job names others), JPEG 80 or PNG, within 4 MB of base64. Also which windows are
// painted black before the picture is read (§5.4): those of blanked apps and of the app itself. Pure: sizes and points.
package io.github.ivenge.sleutel.core

data class Rect(val left: Int, val top: Int, val right: Int, val bottom: Int) {
    val width get() = right - left
    val height get() = bottom - top
    val isEmpty get() = right <= left || bottom <= top
    fun contains(x: Int, y: Int) = x >= left && x < right && y >= top && y < bottom
    fun intersect(o: Rect) = Rect(maxOf(left, o.left), maxOf(top, o.top), minOf(right, o.right), minOf(bottom, o.bottom))
}

data class Encoding(val type: String, val quality: Int)

data class Fit(val edge: Int, val tokens: Int) {
    /** The fit as the job asks it, each part within its bounds, else the default's. */
    fun sane() = Fit(if (edge in 64..2048) edge else DEFAULT.edge, if (tokens in 16..4096) tokens else DEFAULT.tokens)

    companion object {
        val DEFAULT = Fit(1456, 1568)
        const val MAX_DATA = 4_000_000

        fun tokens(w: Int, h: Int) = ((w + 27) / 28) * ((h + 27) / 28)

        /** The largest size of a screen of w×h, of its shape, within the fit: never larger than the screen. */
        fun size(w: Int, h: Int, f: Fit): Pair<Int, Int> {
            if (w <= 0 || h <= 0) return 0 to 0
            val s = f.sane()
            val wide = w >= h
            val long = if (wide) w else h
            val short = if (wide) h else w
            for (l in minOf(long, s.edge) downTo 1) {
                val sh = maxOf(1, (2 * short.toLong() * l + long).div(2L * long).toInt())
                val (tw, th) = if (wide) l to sh else sh to l
                if (tokens(tw, th) <= s.tokens) return tw to th
            }
            return 1 to 1
        }

        /** The files to try, in order: the format the job asks, else the smaller of JPEG 80 and PNG (the first two), then lower JPEG qualities. */
        fun tries(format: String): List<Encoding> = when (format) {
            "jpeg" -> listOf(Encoding("image/jpeg", 80), Encoding("image/jpeg", 60), Encoding("image/jpeg", 40))
            "png" -> listOf(Encoding("image/png", 0), Encoding("image/jpeg", 80), Encoding("image/jpeg", 60), Encoding("image/jpeg", 40))
            else -> listOf(Encoding("image/jpeg", 80), Encoding("image/png", 0), Encoding("image/jpeg", 60), Encoding("image/jpeg", 40))
        }

        /** Whether a file of so many bytes fits the answer as base64. */
        fun fits(bytes: Int) = 4L * ((bytes + 2) / 3) <= MAX_DATA

        /** The next size when no file of this one fits: three quarters. */
        fun smaller(w: Int, h: Int) = w * 3 / 4 to h * 3 / 4

        fun words(w: Int, h: Int, bytes: Int) = "${w}×$h, ${maxOf(1, (bytes + 500) / 1000)} KB"
    }
}

/** How a screenshot was made: the part of the screen it shows and the size it was fitted to. */
data class Shot(val screen: Rect, val w: Int, val h: Int) {
    /** The screen's point of a pixel of the shot; null when the pixel is outside it. */
    fun point(x: Int, y: Int): Pair<Int, Int>? {
        if (w <= 0 || h <= 0 || x < 0 || y < 0 || x >= w || y >= h) return null
        val sw = screen.width.toLong(); val sh = screen.height.toLong()
        val px = minOf((2 * x * sw + w) / (2L * w), sw - 1).toInt()
        val py = minOf((2 * y * sh + h) / (2L * h), sh - 1).toInt()
        return (px + screen.left) to (py + screen.top)
    }

    /** The part of the screen a region of the shot covers, every pixel it touches included; null when it is none. */
    fun region(x0: Int, y0: Int, x1: Int, y1: Int): Rect? {
        if (w <= 0 || h <= 0 || x0 < 0 || y0 < 0 || x0 >= x1 || y0 >= y1 || x1 > w || y1 > h) return null
        val sw = screen.width.toLong(); val sh = screen.height.toLong()
        val r = Rect((x0 * sw / w).toInt(), (y0 * sh / h).toInt(), ((x1 * sw + w - 1) / w).toInt(), ((y1 * sh + h - 1) / h).toInt())
        return Rect(r.left + screen.left, r.top + screen.top, r.right + screen.left, r.bottom + screen.top).intersect(screen)
    }

    /** The pixel of the shot that shows a point of the screen; a point outside is its nearest pixel. */
    fun pixel(p: Pair<Int, Int>): Pair<Int, Int> {
        val sw = screen.width.toLong(); val sh = screen.height.toLong()
        if (sw <= 0 || sh <= 0 || w <= 0 || h <= 0) return 0 to 0
        var x = ((2 * (p.first - screen.left) * w + sw) / (2 * sw)).toInt()
        var y = ((2 * (p.second - screen.top) * h + sh) / (2 * sh)).toInt()
        if (p.first < screen.left) x = 0
        if (p.second < screen.top) y = 0
        return x.coerceIn(0, w - 1) to y.coerceIn(0, h - 1)
    }

    fun outside(x: Int, y: Int) = "Not done: $x, $y is outside the last screenshot (${w}×$h)."
}

/**
 * A window on the phone's screen as the accessibility service finds it: its app's package, its bounds, its layer, whether
 * it has the input focus, its id (the same window keeps it), and whether it is the soft keyboard (an input method's
 * window, TYPE_INPUT_METHOD), whose keys type into the window that has the input focus.
 */
data class Window(val pkg: String?, val bounds: Rect, val layer: Int, val focused: Boolean = false, val id: Int = -1, val ime: Boolean = false)

object Blank {
    /**
     * The windows painted black before a screenshot is fitted, or a zoom cropped: every window of a blanked app and of the
     * app itself, and while any app is blanked also a window whose app Android does not name (it could be that app's).
     * The soft keyboard is as black as the app it types into: its suggestions show what is typed there.
     */
    fun rects(windows: List<Window>, blanked: Set<String>, own: String): List<Rect> {
        val keysOut = windows.firstOrNull { it.focused }?.let { hidden(it.pkg, blanked, own) } == true
        return windows.filter { hidden(it.pkg, blanked, own) || (it.ime && keysOut) }.map { it.bounds }
    }

    /** Whether an app's windows are kept from Sleutel's eyes: a blanked app, the app itself, and while any app is blanked one Android does not name. */
    fun hidden(pkg: String?, blanked: Set<String>, own: String) = if (pkg == null) blanked.isNotEmpty() else pkg in blanked || pkg == own

    /** The app of the topmost window at a point of the screen. */
    fun appAt(windows: List<Window>, p: Pair<Int, Int>): String? = windowAt(windows, p)?.pkg

    /** The topmost window at a point of the screen. */
    fun windowAt(windows: List<Window>, p: Pair<Int, Int>): Window? =
        windows.filter { it.bounds.contains(p.first, p.second) }.maxByOrNull { it.layer }
}

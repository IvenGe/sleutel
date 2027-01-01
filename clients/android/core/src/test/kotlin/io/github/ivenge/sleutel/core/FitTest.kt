// The screenshot's fitting and the way back from its pixels to the phone's screen, as the Go client's internal/fit does
// it (the same sizes, the same points), and the order in which a picture is made to fit the answer.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FitTest {
    @Test fun sizeFitsTheEdgeAndTheTokens() {
        for ((s, e) in listOf(1920 to 1080 to (1456 to 819), 2560 to 1440 to (1456 to 819), 1080 to 1920 to (819 to 1456), 1280 to 800 to (1280 to 800),
            100 to 50 to (100 to 50), 5120 to 1440 to (1456 to 410), 1080 to 2400 to (655 to 1456))) {
            assertEquals("$s", e, Fit.size(s.first, s.second, Fit.DEFAULT))
        }
        assertEquals(1389 to 868, Fit.size(1920, 1200, Fit.DEFAULT))
        assertEquals(0 to 0, Fit.size(0, 100, Fit.DEFAULT))
    }

    @Test fun sizeIsTheLargestWithinBothLimits() {
        for ((w0, h0) in listOf(1920 to 1200, 1366 to 768, 1440 to 900, 2880 to 1800, 3440 to 1440, 1600 to 1200, 800 to 600, 1024 to 1366, 1080 to 2340, 1440 to 3120)) {
            val (w, h) = Fit.size(w0, h0, Fit.DEFAULT)
            assertTrue("$w0×$h0: $w×$h", w <= 1456 && h <= 1456 && Fit.tokens(w, h) <= 1568)
            if (w < w0) {
                val nw = w + 1
                val nh = (h0.toDouble() * nw / w0 + 0.5).toInt()
                assertTrue("$w0×$h0: $w×$h is not the largest", !(nw <= 1456 && nh <= 1456 && Fit.tokens(nw, nh) <= 1568))
            }
        }
    }

    @Test fun aFitFromTheJobIsTakenWithinItsBounds() {
        assertEquals(Fit(800, 1568), Fit(800, 1568).sane())
        assertEquals(800 to 450, Fit.size(1920, 1080, Fit(800, 1568)))
        for (f in listOf(Fit(0, 0), Fit(-5, -1), Fit(100000, 100000), Fit(10, 3))) assertEquals(Fit.DEFAULT, f.sane())
    }

    @Test fun aShotMapsItsPixelsToTheScreenAndBack() {
        val s = Shot(Rect(0, 0, 1920, 1080), 1456, 819)
        for ((p, q) in listOf((0 to 0) to (0 to 0), (1455 to 818) to (1919 to 1079), (728 to 409) to (960 to 539), (412 to 300) to (543 to 396))) {
            assertEquals(q, s.point(p.first, p.second))
        }
        for (p in listOf(1456 to 0, 0 to 819, -1 to 5, 5 to -1)) assertNull("$p is outside the shot", s.point(p.first, p.second))
        assertEquals(1920 to 0, Shot(Rect(1920, 0, 3840, 1080), 1456, 819).point(0, 0))
        assertEquals(Rect(0, 0, 1920, 1080), s.region(0, 0, 1456, 819))
        assertEquals(Rect(480, 270, 960, 541), s.region(364, 205, 728, 410))
        for (r in listOf(listOf(10, 10, 10, 20), listOf(0, 0, 1457, 10), listOf(-1, 0, 5, 5), listOf(20, 10, 10, 20))) assertNull("$r", s.region(r[0], r[1], r[2], r[3]))
        for (p in listOf(0 to 0, 412 to 300, 1455 to 818, 728 to 409, 1 to 817)) assertEquals(p, s.pixel(s.point(p.first, p.second)!!))
        val z = Shot(Rect(100, 100, 500, 300), 800, 400)
        assertEquals(0 to 399, z.pixel(0 to 1000)); assertEquals(400 to 200, z.pixel(300 to 200))
        assertEquals("Not done: 1600, 300 is outside the last screenshot (1456×819).", s.outside(1600, 300))
    }

    @Test fun aPictureIsMadeInTheFormatAskedThenAsSmallerJpegsThenSmaller() {
        assertEquals(listOf(Encoding("image/png", 0), Encoding("image/jpeg", 80), Encoding("image/jpeg", 60), Encoding("image/jpeg", 40)), Fit.tries("png"))
        assertEquals(listOf(Encoding("image/jpeg", 80), Encoding("image/jpeg", 60), Encoding("image/jpeg", 40)), Fit.tries("jpeg"))
        assertEquals("the smaller of the two first", listOf(Encoding("image/jpeg", 80), Encoding("image/png", 0), Encoding("image/jpeg", 60), Encoding("image/jpeg", 40)), Fit.tries(""))
        assertTrue(Fit.fits(3_000_000)); assertTrue(!Fit.fits(3_000_001))
        assertEquals(1092 to 614, Fit.smaller(1456, 819))
        assertEquals("1456×819, 212 KB", Fit.words(1456, 819, 212_300))
    }

    @Test fun blankedAppsAndTheAppItselfArePaintedBlack() {
        val windows = listOf(Window("com.example.bank", Rect(0, 100, 1080, 2000), layer = 1), Window("io.github.ivenge.sleutel", Rect(0, 0, 1080, 80), layer = 3),
            Window("com.example.mail", Rect(0, 0, 1080, 2400), layer = 0))
        assertEquals(listOf(Rect(0, 100, 1080, 2000), Rect(0, 0, 1080, 80)), Blank.rects(windows, blanked = setOf("com.example.bank"), own = "io.github.ivenge.sleutel"))
        assertEquals("the app at a point is the topmost window there", "io.github.ivenge.sleutel", Blank.appAt(windows, 10 to 10))
        assertEquals("com.example.bank", Blank.appAt(windows, 10 to 500))
        assertNull(Blank.appAt(windows, 5000 to 10))
    }
}

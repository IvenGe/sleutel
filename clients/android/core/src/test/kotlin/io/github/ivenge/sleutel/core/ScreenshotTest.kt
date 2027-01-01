// The screenshot on a phone (DESIGN device-control §5.4, §6.5): Android's rate limit is waited out once, every window of a
// blanked app and of the app itself is black before the picture is fitted, a zoom blanks before it crops, and the file
// is chosen as the Go client's internal/fit chooses it.
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenshotTest {
    private val own = FakeScreen.OWN

    @Test fun tooFastIsWaitedOutOnceAfterASecond() {
        val raster = PixelRaster(10, 10)
        val answers = ArrayDeque(listOf<Taken>(Taken.Error(Screenshots.ERROR_INTERVAL_SHORT), Taken.Pic(raster)))
        val waits = ArrayList<Long>()
        val got = Screenshots.take({ answers.removeFirst() }, { waits += it; true })
        assertTrue(got is Screenshots.Got.Pic && got.raster === raster)
        assertEquals(listOf(1000L), waits)

        // Twice too fast: no third try, and the step says why.
        var tries = 0
        val twice = Screenshots.take({ tries++; Taken.Error(Screenshots.ERROR_INTERVAL_SHORT) }, { true })
        assertEquals(2, tries)
        assertEquals(Screenshots.Got.Failed(Screenshots.words(Screenshots.ERROR_INTERVAL_SHORT)), twice)

        // Stopped while it waited: no second try.
        tries = 0
        assertEquals(Screenshots.Got.Stopped, Screenshots.take({ tries++; Taken.Error(Screenshots.ERROR_INTERVAL_SHORT) }, { false }))
        assertEquals(1, tries)
    }

    @Test fun otherErrorsAreNotTriedAgainAndSayWhy() {
        for (code in listOf(Screenshots.ERROR_INTERNAL, Screenshots.ERROR_NO_ACCESS, Screenshots.ERROR_INVALID_DISPLAY, Screenshots.ERROR_SECURE_WINDOW, 99)) {
            var tries = 0
            val got = Screenshots.take({ tries++; Taken.Error(code) }, { throw AssertionError("no wait for $code") })
            assertEquals(1, tries)
            val w = (got as Screenshots.Got.Failed).words
            assertEquals(Screenshots.words(code), w)
            assertTrue(w, w.isNotEmpty() && !w.contains('!'))
        }
        assertEquals("Android took no screenshot: it allows only a few a second. Try again in a moment.", Screenshots.words(Screenshots.ERROR_INTERVAL_SHORT))
        assertEquals("Android took no screenshot: an app on the screen does not allow them.", Screenshots.words(Screenshots.ERROR_SECURE_WINDOW))
        assertEquals("Android could not take the screenshot (error 99).", Screenshots.words(99))
    }

    @Test fun blankedAppsAndTheAppItselfAreBlackBeforeTheFitting() {
        val r = PixelRaster(1080, 2400)
        val windows = listOf(
            Window("org.example.notes", Rect(0, 0, 1080, 2400), 1),
            Window("org.example.bank", Rect(0, 1200, 1080, 2400), 2),
            Window(own, Rect(1000, 0, 1080, 60), 9), // the frame's Stop Sleutel button
            Window("org.example.other", Rect(-50, -50, 20, 20), 3), // partly off the screen: only its part on it is painted
        )
        val (pic, why) = Screenshots.make(r, windows, setOf("org.example.bank", "org.example.other"), own, null, Fit.DEFAULT, "")
        assertNull(why)
        val ops = r.ops
        val firstScale = ops.indexOfFirst { it.startsWith("scale") }
        assertTrue("black comes before the fitting: $ops", ops.take(firstScale).count { it.startsWith("black") } == 3)
        assertTrue(ops.take(firstScale).containsAll(listOf("black 0,1200,1080,2400", "black 1000,0,1080,60", "black 0,0,20,20")))
        assertEquals(PixelRaster.BLACK, r.at(500, 1500))
        assertEquals(PixelRaster.WHITE, r.at(500, 500))
        assertEquals(655 to 1456, pic!!.w to pic.h)
    }

    @Test fun aWindowWhoseAppAndroidDoesNotNameIsBlackWhileAnyAppIsBlanked() {
        // Android gives no root for a window it is still drawing: it could be the blanked app's.
        val windows = listOf(Window("org.example.notes", Rect(0, 0, 1080, 2400), 1), Window(null, Rect(0, 0, 1080, 600), 2))
        val r = PixelRaster(1080, 2400)
        Screenshots.make(r, windows, setOf("org.example.bank"), own, null, Fit.DEFAULT, "")
        assertEquals(PixelRaster.BLACK, r.at(10, 10))
        val none = PixelRaster(1080, 2400)
        Screenshots.make(none, windows, emptySet(), own, null, Fit.DEFAULT, "")
        assertEquals("with no app blanked it is shown", PixelRaster.WHITE, none.at(10, 10))
    }

    @Test fun aZoomBlanksTheWholeScreenFirstAndOnlyThenCrops() {
        val r = PixelRaster(1080, 2400)
        val windows = listOf(Window("org.example.notes", Rect(0, 0, 1080, 2400), 1), Window("org.example.bank", Rect(0, 1000, 1080, 1400), 2))
        val (pic, _) = Screenshots.make(r, windows, setOf("org.example.bank"), own, Rect(100, 900, 600, 1500), Fit.DEFAULT, "")
        val ops = r.ops
        assertEquals("black 0,1000,1080,1400", ops[0])
        assertEquals("crop 100,900,600,1500", ops[1])
        assertEquals(500 to 600, pic!!.w to pic.h)
        // The crop carries the blanked part: rows 100 to 500 of it are black.
        val cropped = PixelRaster(1080, 2400).also { it.black(Rect(0, 1000, 1080, 1400)) }.crop(Rect(100, 900, 600, 1500)) as PixelRaster
        assertEquals(PixelRaster.BLACK, cropped.at(10, 150))
        assertEquals(PixelRaster.WHITE, cropped.at(10, 50))
    }

    @Test fun theFileIsChosenAsTheGoClientChoosesIt() {
        // No format asked: the smaller of JPEG 80 and PNG.
        val r = PixelRaster(100, 50, sizeOf = { e, _, _ -> if (e.type == "image/png") 300 else 900 })
        assertEquals("image/png", Screenshots.make(r, emptyList(), emptySet(), own, null, Fit.DEFAULT, "").first!!.type)
        assertEquals(listOf("scale 100x50", "encode image/jpeg 80", "encode image/png 0"), r.ops)
        // JPEG asked: JPEG 80, then lower qualities until one fits the 4 MB of base64.
        val big = PixelRaster(100, 50, sizeOf = { e, _, _ -> if (e.quality >= 60) 3_500_000 else 1_000 })
        val p = Screenshots.make(big, emptyList(), emptySet(), own, null, Fit.DEFAULT, "jpeg").first!!
        assertEquals("image/jpeg" to 1_000, p.type to p.data.size)
        assertEquals(listOf("scale 100x50", "encode image/jpeg 80", "encode image/jpeg 60", "encode image/jpeg 40"), big.ops)
        // Nothing fits: three quarters smaller, until under 64 pixels, then the words.
        val huge = PixelRaster(400, 200, sizeOf = { _, w, _ -> if (w <= 225) 100 else 5_000_000 })
        val q = Screenshots.make(huge, emptyList(), emptySet(), own, null, Fit.DEFAULT, "png").first!!
        assertEquals(225 to 112, q.w to q.h)
        val never = PixelRaster(400, 200, sizeOf = { _, _, _ -> 5_000_000 })
        assertEquals(null to Screenshots.TOO_LARGE, Screenshots.make(never, emptyList(), emptySet(), own, null, Fit.DEFAULT, "").let { it.first to it.second })
    }

    @Test fun aFitFromTheJobAndAScreenWithNoSize() {
        val r = PixelRaster(1920, 1080)
        assertEquals(800 to 450, Screenshots.make(r, emptyList(), emptySet(), own, null, Fit(800, 1568), "jpeg").first!!.let { it.w to it.h })
        assertEquals(null to "that part is outside the screen", Screenshots.make(PixelRaster(1, 1), emptyList(), emptySet(), own, Rect(5, 5, 9, 9), Fit.DEFAULT, "").let { it.first to it.second })
        assertEquals(null to "the screen has no size", Screenshots.make(PixelRaster(0, 0), emptyList(), emptySet(), own, null, Fit.DEFAULT, "").let { it.first to it.second })
    }
}

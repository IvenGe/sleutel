// screen_text: the phone's screen as text, one line per node, from a made-up tree of windows and nodes, without the
// nodes of blanked apps and of the app itself, password fields only named (DESIGN device-control §5.4, §4.4).
package io.github.ivenge.sleutel.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ScreenTextTest {
    private val screen = Rect(0, 0, 1080, 2400)
    private val shot = Shot(screen, 655, 1456)
    private val own = "io.github.ivenge.sleutel"

    private fun n(cls: String, text: String? = null, b: Rect = Rect(0, 0, 100, 100), pkg: String = "com.example.mail", desc: String? = null,
                  password: Boolean = false, clickable: Boolean = false, editable: Boolean = false, vararg kids: Node) =
        Node(cls, text, desc, b, pkg, password = password, clickable = clickable, editable = editable, children = kids.toList())

    @Test fun aLinePerNodeWithItsRoleTextAndWhereItIsInThePixelsOfTheShot() {
        val mail = WindowNodes("com.example.mail", layer = 1, root = n("android.widget.FrameLayout", b = screen, kids = arrayOf(
            n("android.widget.TextView", "Inbox", Rect(40, 100, 400, 180)),
            n("android.widget.Button", null, Rect(900, 2200, 1060, 2380), desc = "Compose", clickable = true),
            n("android.view.View", null, Rect(0, 300, 1080, 400)),
            n("android.widget.EditText", "hello\nworld", Rect(0, 500, 1080, 600), editable = true),
        )))
        val r = ScreenText.of(listOf(mail), blanked = emptySet(), own = own, shot = shot, hide = true)
        assertEquals(listOf(
            "TextView “Inbox” at 133, 85 (24, 61 to 243, 109)",
            "Button “Compose” at 594, 1389 (546, 1335 to 643, 1444)",
            "EditText “hello⟦U+000A⟧world” at 328, 334 (0, 303 to 654, 364)",
        ), r.text.lines())
        assertEquals(0, r.hidden)
    }

    @Test fun blankedAppsTheAppItselfAndPasswordFieldsAreLeftOut() {
        val bank = WindowNodes("com.example.bank", layer = 2, root = n("android.widget.FrameLayout", pkg = "com.example.bank", b = screen, kids = arrayOf(
            n("android.widget.TextView", "Balance 1234", pkg = "com.example.bank"))))
        val self = WindowNodes(own, layer = 3, root = n("android.widget.Button", "Allow once", pkg = own, clickable = true))
        val login = WindowNodes("com.example.mail", layer = 1, root = n("android.widget.LinearLayout", b = screen, kids = arrayOf(
            n("android.widget.EditText", "owner@example.test", Rect(0, 0, 1080, 100), editable = true),
            n("android.widget.EditText", "hunter2", Rect(0, 100, 1080, 200), password = true, editable = true),
            n("android.widget.TextView", "an ad of the bank inside", Rect(0, 200, 1080, 300), pkg = "com.example.bank"),
        )))
        val text = ScreenText.of(listOf(login, bank, self), blanked = setOf("com.example.bank"), own = own, shot = shot, hide = true).text
        assertFalse(text, "Balance" in text || "Allow once" in text || "hunter2" in text || "an ad of the bank" in text)
        assertTrue(text, "EditText [password field] at" in text)
        assertEquals("the left-out windows come first, as the topmost", listOf("[left out: a window Sleutel may not read]", "[left out: a window Sleutel may not read]"), text.lines().take(2))
        assertTrue("owner@example.test" in text)
    }

    @Test fun keysOnTheScreenAreHiddenAsInCommandOutputAndTheTextIsCut() {
        val secret = "TOKEN=" + "x".repeat(30)
        val w = WindowNodes("com.example.mail", layer = 1, root = n("android.widget.TextView", secret, Rect(0, 0, 100, 100)))
        val r = ScreenText.of(listOf(w), emptySet(), own, shot, hide = true)
        assertEquals("TextView “TOKEN=[hidden on the device: looks like a token]” at 30, 30 (0, 0 to 61, 61)", r.text); assertEquals(1, r.hidden)
        val many = WindowNodes("com.example.mail", layer = 1, root = n("android.widget.FrameLayout", b = screen, kids = Array(2000) { n("android.widget.TextView", "line $it", Rect(0, it, 100, it + 1)) }))
        val cut = ScreenText.of(listOf(many), emptySet(), own, shot, hide = false).text
        assertTrue(cut.length <= ScreenText.MAX)
        assertTrue(cut.lines().last(), Regex("^\\[cut: \\d+ more lines\\]$").matches(cut.lines().last()))
    }

    @Test fun aTreeDeeperThanTheLimitIsReadWithoutOverflowing() {
        var deep = n("android.widget.TextView", "bottom")
        repeat(5000) { deep = n("android.widget.FrameLayout", b = screen, kids = arrayOf(deep)) }
        val r = ScreenText.of(listOf(WindowNodes("com.example.mail", layer = 1, root = deep)), emptySet(), own, shot, hide = false)
        assertTrue(r.text.isEmpty() || r.text.length <= ScreenText.MAX)
    }

    @Test fun aWindowWhoseAppAndroidDoesNotNameIsLeftOutWhileAnyAppIsBlankedAsInThePicture() {
        val secret = Node("android.widget.TextView", "Balance 4,210.55", null, Rect(0, 100, 1080, 200), null)
        val unnamed = WindowNodes(null, 2, Node("android.widget.FrameLayout", null, null, screen, null, children = listOf(secret)))
        assertEquals("the screenshot paints it black, so screen_text reads none of it", ScreenText.LEFT_OUT, ScreenText.of(listOf(unnamed), setOf("com.example.bank"), own, shot, hide = true).text)
        assertTrue("with no app blanked it is read", ScreenText.of(listOf(unnamed), emptySet(), own, shot, hide = true).text.contains("4,210.55"))
        // A node Android names no app for is its window's: in a window of Mail it is read, as Mail's.
        val mail = WindowNodes("com.example.mail", 1, n("android.widget.FrameLayout", b = screen, kids = arrayOf(
            Node("android.widget.TextView", "Inbox", null, Rect(40, 100, 400, 180), null))))
        assertTrue(ScreenText.of(listOf(mail), setOf("com.example.bank"), own, shot, hide = true).text.contains("Inbox"))
    }
}

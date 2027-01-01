// About (DESIGN device-control §6.5): the app's name and version, its id (the same reverse-domain name on every
// platform), and the server this phone is paired with.
package io.github.ivenge.sleutel

import android.os.Bundle
import io.github.ivenge.sleutel.core.Protocol
import io.github.ivenge.sleutel.core.Texts

class AboutActivity : SecureActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val p = core.agent.state().pairing
        page(Texts.SCREENS[5]) {
            heading(Texts.FIRST_RUN_TITLE, 18f)
            text(Texts.version(core.version()))
            text(packageName, 14f)
            text(if (p != null) Texts.pairedWith(Protocol.hostOf(p.origin), p.name) else Texts.NOT_PAIRED)
        }
    }
}

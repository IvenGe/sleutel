// The phone's update notice (DESIGN device-control §6.6, P12, decision 3). Once a day the app asks its server which
// client version its checkout carries (GET /api/client/version) and GitHub's list of the project's releases; a version
// newer than its own shows "Sleutel client 0.5.0 is available." with Open the release page and Not now. The rules are
// the desktop client's (clients/desktop/internal/update), and the tests of both read them from
// clients/protocol/vectors/update.json. The app never downloads or installs an APK itself: the release page holds it,
// and Android checks, when the person installs it, that it is signed with the same key as this app. So a server or a
// list that names any version can at most show a notice with a link to that version's page on GitHub.
package io.github.ivenge.sleutel.core

import java.io.IOException

object Update {
    const val DAY_MS = 86_400_000L
    const val OPEN = "Open the release page"
    const val NOT_NOW = "Not now"
    /** The project's repository: the app's id is io.github.ivenge.sleutel, as the desktop client reads its own. */
    const val REPOSITORY = "https://github.com/ivenge/sleutel"
    const val RELEASES = "https://api.github.com/repos/ivenge/sleutel/releases?per_page=30"
    /** GitHub's list of 30 releases is some hundreds of KB; more is no list of releases. */
    const val MAX_LIST = 4 shl 20

    // x.y.z only, each part 1 to 6 ASCII digits: a v prefix, a pre-release, spaces or other digits are no version.
    private val SEMVER = Regex("([0-9]{1,6})\\.([0-9]{1,6})\\.([0-9]{1,6})")

    fun text(version: String) = "Sleutel client $version is available."

    /** The page of one release on GitHub, where its APK is. */
    fun page(version: String) = "$REPOSITORY/releases/tag/client-v$version"

    fun isVersion(v: String) = SEMVER.matches(v)

    /** Whether version a is newer than b, compared part by part as numbers. */
    fun newer(a: String, b: String): Boolean {
        val x = SEMVER.matchEntire(a)?.groupValues ?: return false
        val y = SEMVER.matchEntire(b)?.groupValues ?: return false
        for (i in 1..3) {
            val p = x[i].toInt()
            val q = y[i].toInt()
            if (p != q) return p > q
        }
        return false
    }

    /** Whether a day has gone by since the last check (null: never checked); a clock set back is no day gone by. */
    fun due(last: Long?, now: Long) = last == null || now - last >= DAY_MS

    class Release(val tag: String, val draft: Boolean, val prerelease: Boolean)

    /** GitHub's list of releases, or null when the answer is none: not OK, no JSON list, or past MAX_LIST. */
    fun releasesOf(a: HttpAnswer): List<Release>? {
        if (a.status != 200 || a.body.size > MAX_LIST) return null
        val list = try { Json.parse(String(a.body, Charsets.UTF_8)) as? List<*> } catch (e: Json.Error) { null } ?: return null
        return list.mapNotNull { r ->
            val m = r as? Map<*, *> ?: return@mapNotNull null
            val tag = m["tag_name"] as? String ?: return@mapNotNull null
            Release(tag, m["draft"] == true, m["prerelease"] == true)
        }
    }

    /** The highest client-vX.Y.Z of the list that is neither a draft nor a pre-release. */
    private fun newestOf(releases: List<Release>?): String? {
        var best: String? = null
        for (r in releases.orEmpty()) {
            val v = r.tag.removePrefix("client-v").takeIf { r.tag.startsWith("client-v") && !r.draft && !r.prerelease && isVersion(it) } ?: continue
            if (best == null || newer(v, best)) best = v
        }
        return best
    }

    /**
     * The version the notice names, or null for none: GitHub's newest release (null: its list could not be read) when it
     * is newer than this app, else the server's word (null: it could not be asked, or it named no x.y.z), when that is
     * newer than this app and the person did not choose Not now for it. So a server that names a version GitHub has no
     * release of cannot hide a real release behind a notice of its own.
     */
    fun notice(current: String, server: String?, releases: List<Release>?, dismissed: String?): String? {
        val n = newestOf(releases)?.takeIf { newer(it, current) } ?: server?.takeIf { isVersion(it) } ?: return null
        return n.takeIf { newer(it, current) && it != dismissed }
    }
}

/**
 * One check: the server's word (GET /api/client/version, which needs no signature) and GitHub's list, each a plain GET
 * with the app's user agent and nothing else of the phone's. A server that is not paired yet (null) is not asked.
 */
class UpdateCheck(private val http: Http, private val version: String, private val releases: String = Update.RELEASES) {
    fun newest(server: String?, dismissed: String?): String? {
        val said = server?.let { try { Client.version(http, it, version).first } catch (e: ClientError) { null } catch (e: Json.Error) { null } }
        val list = try {
            Update.releasesOf(http.send(HttpRequest("GET", releases, mapOf("accept" to "application/vnd.github+json", "user-agent" to Client.userAgent(version)), null)))
        } catch (e: IOException) { null }
        return Update.notice(version, said, list, dismissed)
    }
}

/** What the notice keeps between the app's starts (the app keeps it in its own preferences). */
interface UpdateKept {
    /** When the app last checked, in ms; null: never. */
    var last: Long?
    /** The version the person chose Not now for. */
    var dismissed: String?
    /** The version the last check that found one named. */
    var notice: String?
}

/**
 * The notice of one app: a check at most once a day, the notice kept until the app is that version or the person put
 * it off with Not now, which hides that version only. [check] is given the version put off, and names the newest one.
 */
class Updates(private val kept: UpdateKept, private val current: String, private val clock: () -> Long, private val check: (String?) -> String?) {
    /** The notice to show now, or null. */
    @Synchronized fun shown(): String? = kept.notice?.takeIf { Update.newer(it, current) && it != kept.dismissed }

    /**
     * Checks when a day has gone by since the last check, and gives the version it found, for the notification; null when
     * no check was due or it found none. A check that finds nothing (no network, say) leaves the last notice as it was.
     * The check itself runs outside the lock: the screen reads shown() meanwhile and never waits for the network.
     */
    fun daily(): String? {
        val dismissed = synchronized(this) {
            val now = clock()
            if (!Update.due(kept.last, now)) return null
            kept.last = now
            kept.dismissed
        }
        val v = check(dismissed) ?: return null
        synchronized(this) { kept.notice = v }
        return v
    }

    /** Not now: hides the notice of this version until a newer one comes. */
    @Synchronized fun notNow(version: String) { kept.dismissed = version }
}

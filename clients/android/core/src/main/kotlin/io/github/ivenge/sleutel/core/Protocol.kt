// The Sleutel client protocol as the phone speaks it (clients/protocol/PROTOCOL.md): the texts a device signs, the
// headers of a signed request, pairing codes as typed, check codes, origins and pairing links, and the ids it reads.
package io.github.ivenge.sleutel.core

import java.net.URI
import java.security.MessageDigest
import java.security.SecureRandom

object Protocol {
    class AddressError(message: String) : IllegalArgumentException(message)

    const val ADDRESS_WORDS = "This is not the address of a Sleutel. Use the address that Pair a device… shows, as https://sleutel.example.org."
    const val LINK_WORDS = "This is not a pairing link. Copy it from Pair a device… in Sleutel, or give the address and the code."
    const val CODE_WORDS = "This pairing code has expired or was already used. Make a new one in Sleutel."

    fun requestText(origin: String, device: String, method: String, path: String, time: Long, nonce: String, run: String, bodySha: String): String =
        listOf("SLEUTEL-CLIENT-2", origin, device, method.uppercase(), path, time.toString(), nonce, run, bodySha).joinToString("\n")

    fun pairText(origin: String, code: String, key: String): String = listOf("SLEUTEL-PAIR-2", origin, code, key).joinToString("\n")

    fun rotateText(origin: String, device: String, key: String): String = listOf("SLEUTEL-ROTATE-2", origin, device, key).joinToString("\n")

    fun bodySha(body: ByteArray): String = hex(MessageDigest.getInstance("SHA-256").digest(body))

    fun hex(b: ByteArray): String = b.joinToString("") { "%02x".format(it.toInt() and 0xff) }

    // Android 11 and later seed SecureRandom from the kernel; the warning for Android 4.3 and older does not apply (minSdk 30).
    @Suppress("TrulyRandom")
    private val random = SecureRandom()

    /** 16 random bytes in lower-case hex: a nonce for every request, a run id for every start. */
    fun nonce(): String = ByteArray(16).also { random.nextBytes(it) }.let(::hex)

    /** The headers of a signed request (PROTOCOL.md, Signed requests), over the exact bytes of the body as sent. */
    fun signedHeaders(key: DeviceKey, origin: String, device: String, method: String, path: String, time: Long, nonce: String, run: String, body: ByteArray): Map<String, String> =
        linkedMapOf(
            "x-sleutel" to "1", "content-type" to "application/json", "x-sleutel-device" to device, "x-sleutel-time" to time.toString(),
            "x-sleutel-nonce" to nonce, "x-sleutel-run" to run,
            "x-sleutel-sig" to key.sign(requestText(origin, device, method, path, time, nonce, run, bodySha(body))),
        )

    /** The check code both sides show: sha256 of the key's SPKI bytes, its first 8 bytes as a number, modulo 1,000,000. */
    fun checkCode(key: String): String {
        val s = MessageDigest.getInstance("SHA-256").digest(java.util.Base64.getDecoder().decode(key))
        var n = 0UL
        for (k in 0 until 8) n = (n shl 8) or (s[k].toULong() and 0xffUL)
        return "%06d".format((n % 1_000_000UL).toLong())
    }

    fun showCheck(code: String): String = if (code.length == 6) code.substring(0, 3) + " " + code.substring(3) else code

    private val codeRe = Regex("[0-9A-HJKMNP-TV-Z]{8}")

    /** A pairing code as typed: any case, with or without its dash or spaces, O for 0, I and L for 1; empty when it is none. */
    fun normalCode(typed: String): String {
        val c = typed.uppercase().replace(" ", "").replace("\t", "").replace("\n", "").replace("-", "").replace('O', '0').replace('I', '1').replace('L', '1')
        return if (codeRe.matches(c)) c else ""
    }

    fun shownCode(code: String): String = if (code.length == 8) code.substring(0, 4) + "-" + code.substring(4) else code

    private val jobId = Regex("j-[0-9a-hjkmnp-tv-z]{12}")
    private val deviceId = Regex("pd-[0-9a-hjkmnp-tv-z]{16}")

    /** A job id as the server makes it: j- and 12 characters of Crockford's base32. Nothing else goes into a file name or a script. */
    fun isJobId(id: String): Boolean = jobId.matches(id)
    fun isDeviceId(id: String): Boolean = deviceId.matches(id)

    /** The origin of a server's address as a browser writes it; an address without a scheme is https. */
    fun originOf(address: String): String {
        var a = address.trim()
        if (a.isEmpty()) throw AddressError(ADDRESS_WORDS)
        if (!a.contains("://")) {
            if (a.contains(":") && !a.contains(".") && !a.startsWith("[") && !a.contains("localhost")) throw AddressError(ADDRESS_WORDS)
            a = "https://$a"
        }
        val u = try { URI(a) } catch (e: Exception) { throw AddressError(ADDRESS_WORDS) }
        val scheme = u.scheme?.lowercase()
        if ((scheme != "https" && scheme != "http") || u.rawAuthority.isNullOrEmpty() || u.rawUserInfo != null || u.isOpaque) throw AddressError(ADDRESS_WORDS)
        var host = u.host?.lowercase() ?: throw AddressError(ADDRESS_WORDS)
        if (host.isEmpty()) throw AddressError(ADDRESS_WORDS)
        if (host.contains(":") && !host.startsWith("[")) host = "[$host]"
        val port = u.port
        if (port != -1 && (port < 1 || port > 65535)) throw AddressError(ADDRESS_WORDS)
        if (port == -1 && u.rawAuthority.endsWith(":")) throw AddressError(ADDRESS_WORDS)
        return if (port == -1 || (scheme == "https" && port == 443) || (scheme == "http" && port == 80)) "$scheme://$host" else "$scheme://$host:$port"
    }

    fun hostOf(origin: String): String = try { URI(origin).rawAuthority ?: origin } catch (e: Exception) { origin }

    /** A pairing link, <origin>/#pair=<code>: its origin and its code. */
    fun parseLink(link: String): Pair<String, String> {
        val l = link.trim()
        val i = l.indexOf("#pair=")
        if (i < 0) throw AddressError(LINK_WORDS)
        val code = normalCode(l.substring(i + "#pair=".length))
        if (code.isEmpty()) throw AddressError(CODE_WORDS)
        return originOf(l.substring(0, i)) to code
    }
}

// How the core sends an HTTP request: a request and its answer as plain data, and HttpURLConnection behind them (the
// platform's own, on the phone and in the JVM alike, DESIGN device-control §6.5), so that the tests put a server by
// script in its place. Redirects are never followed: a redirect is Cloudflare Access's sign-in page, never Sleutel.
package io.github.ivenge.sleutel.core

import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.util.Collections

class HttpRequest(val method: String, val url: String, val headers: Map<String, String>, val body: ByteArray?)

/** An answer: its status, its headers (names in lower case), its body. */
class HttpAnswer(val status: Int, headers: Map<String, String>, val body: ByteArray) {
    val headers: Map<String, String> = headers.mapKeys { it.key.lowercase() }
    fun header(name: String): String = headers[name.lowercase()] ?: ""
}

/** Sends a request and gives its answer; throws IOException when the server cannot be reached. */
fun interface Http {
    @Throws(IOException::class)
    fun send(r: HttpRequest): HttpAnswer
}

/** The platform's HttpURLConnection. The read timeout is above the server's 50-second poll; abort() ends every open request. */
class JavaHttp(private val connectMs: Int = 20_000, private val readMs: Int = 80_000) : Http {
    private val open = Collections.synchronizedSet(HashSet<HttpURLConnection>())

    override fun send(r: HttpRequest): HttpAnswer {
        val c = URI(r.url).toURL().openConnection() as HttpURLConnection
        open += c
        try {
            c.instanceFollowRedirects = false
            c.useCaches = false
            c.connectTimeout = connectMs
            c.readTimeout = readMs
            c.requestMethod = r.method
            for ((k, v) in r.headers) c.setRequestProperty(k, v)
            if (r.body != null) {
                // Not in fixed-length streaming mode: there a 401 comes back without its body (HttpURLConnection keeps
                // it for an authentication it would retry), and "revoked" would read as a server that is not Sleutel.
                c.doOutput = true
                c.outputStream.use { it.write(r.body) }
            }
            val status = c.responseCode
            val stream: InputStream? = if (status >= 400) c.errorStream else c.inputStream
            val body = stream?.use { readUpTo(it, MAX_BODY) } ?: ByteArray(0)
            val headers = LinkedHashMap<String, String>()
            for ((k, v) in c.headerFields) if (k != null && v.isNotEmpty()) headers[k] = v.joinToString(", ")
            return HttpAnswer(status, headers, body)
        } finally {
            open -= c
            c.disconnect()
        }
    }

    /** Ends every request that is open now (the connection stops): each of them throws. */
    fun abort() { synchronized(open) { open.toList() }.forEach { it.disconnect() } }

    private fun readUpTo(s: InputStream, max: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buf = ByteArray(16_384)
        while (true) {
            val n = s.read(buf)
            if (n < 0) break
            if (out.size() + n > max) throw IOException("the answer is larger than $max bytes")
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    companion object { const val MAX_BODY = 32 shl 20 }
}

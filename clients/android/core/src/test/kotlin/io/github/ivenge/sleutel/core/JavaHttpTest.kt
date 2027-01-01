// The platform's HttpURLConnection as the core sends with it, against a real HTTP server on this machine: every answer
// the protocol gives reaches the core with its status and its body, the refusals (401 revoked, 401 with no body, 403,
// 429) as much as the 200s, because the phone stops, pauses or waits by them. An answer lost as "not reached" would
// keep an unpaired phone polling for ever.
package io.github.ivenge.sleutel.core

import com.sun.net.httpserver.HttpServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import java.net.InetSocketAddress

class JavaHttpTest {
    private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
    private var status = 200
    private var answer = """{"ok":true}"""
    private var got = ByteArray(0)

    init {
        server.createContext("/") { x ->
            got = x.requestBody.readBytes()
            val b = answer.toByteArray()
            x.responseHeaders.add("content-type", "application/json")
            x.sendResponseHeaders(status, if (b.isEmpty()) -1 else b.size.toLong())
            if (b.isNotEmpty()) x.responseBody.use { it.write(b) } else x.close()
        }
        server.start()
    }

    @After fun stop() = server.stop(0)

    private fun post(body: String) = JavaHttp().send(HttpRequest("POST", "http://127.0.0.1:${server.address.port}/api/client/poll", mapOf("content-type" to "application/json"), body.toByteArray()))

    @Test fun everyAnswerOfTheProtocolComesBackWithItsStatusAndBody() {
        assertEquals(200, post("""{"acked":[]}""").status)
        assertEquals("""{"acked":[]}""", String(got))
        for ((s, body) in listOf(401 to """{"error":"revoked"}""", 401 to """{"error":"cloned"}""", 401 to "{}", 403 to """{"error":"refused"}""", 429 to """{"error":"busy"}""", 500 to """{"error":"x"}""")) {
            status = s; answer = body
            val a = post("""{"acked":[]}""")
            assertEquals("status of $body", s, a.status)
            assertEquals(body, String(a.body))
        }
        status = 401; answer = """{"error":"revoked"}"""
        assertEquals(Why.REVOKED, Answers.classify(post("{}"))?.why)
    }
}

// Reads clients/protocol from the repository at test time (the path comes from the build), so that every vector and
// every shared list is tested as it is now, never as a copy made earlier.
package io.github.ivenge.sleutel.core

import java.io.File

object Vectors {
    val protocol: File = File(System.getProperty("sleutel.protocol") ?: error("the build sets sleutel.protocol"))

    fun file(name: String): File = File(protocol, name)

    @Suppress("UNCHECKED_CAST")
    fun read(name: String): Map<String, Any?> = Json.parse(File(protocol, "vectors/$name").readText()) as Map<String, Any?>

    @Suppress("UNCHECKED_CAST")
    fun cases(name: String, key: String): List<Map<String, Any?>> = read(name)[key] as List<Map<String, Any?>>
}

fun Map<String, Any?>.str(k: String): String = this[k] as String? ?: ""
fun Map<String, Any?>.long(k: String): Long = (this[k] as Number?)?.toLong() ?: 0L
fun Map<String, Any?>.int(k: String): Int = (this[k] as Number?)?.toInt() ?: 0
fun Map<String, Any?>.bool(k: String): Boolean = this[k] as Boolean? ?: false
@Suppress("UNCHECKED_CAST")
fun Map<String, Any?>.map(k: String): Map<String, Any?> = this[k] as Map<String, Any?>? ?: emptyMap()
@Suppress("UNCHECKED_CAST")
fun Map<String, Any?>.strings(k: String): List<String> = this[k] as List<String>? ?: emptyList()

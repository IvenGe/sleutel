// The device key (PROTOCOL.md, Keys and signatures): ECDSA P-256, its public half as SPKI DER in standard base64, a
// signature as DER ECDSA over SHA-256 in base64url without padding. On the phone the key is the Android Keystore's and
// cannot leave it; SoftKey holds one in memory for the tests, and verify() checks a signature as the server does.
package io.github.ivenge.sleutel.core

import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.Base64

/** What signs the client's requests: the Keystore's key on the phone. */
interface DeviceKey {
    val publicKey: String
    fun sign(text: String): String
}

object Keys {
    const val ALGORITHM = "SHA256withECDSA"

    fun publicOf(spkiDer: ByteArray): String = Base64.getEncoder().encodeToString(spkiDer)

    /** A DER signature as the protocol writes it. */
    fun sigOf(der: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(der)

    fun signWith(key: PrivateKey, text: String): String =
        sigOf(Signature.getInstance(ALGORITHM).run { initSign(key); update(text.toByteArray(Charsets.UTF_8)); sign() })

    fun verify(pub: String, text: String, sig: String): Boolean = try {
        val k = KeyFactory.getInstance("EC").generatePublic(X509EncodedKeySpec(Base64.getDecoder().decode(pub)))
        Signature.getInstance(ALGORITHM).run { initVerify(k); update(text.toByteArray(Charsets.UTF_8)); verify(Base64.getUrlDecoder().decode(sig)) }
    } catch (e: Exception) {
        false
    }
}

/** A key pair in memory (tests, and a check of the Keystore's output): never what the phone pairs with. */
class SoftKey(private val pair: KeyPair) : DeviceKey {
    override val publicKey: String = Keys.publicOf(pair.public.encoded)
    override fun sign(text: String): String = Keys.signWith(pair.private, text)

    companion object {
        fun generate(): SoftKey = SoftKey(KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair())
    }
}

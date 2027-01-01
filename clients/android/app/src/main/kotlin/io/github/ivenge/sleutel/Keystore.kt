// The phone's keys in the Android Keystore (DESIGN device-control §3.4, PROTOCOL.md Keys and signatures): the device key,
// ECDSA P-256 that signs every request with SHA256withECDSA and cannot be exported, its public half as SPKI DER; and the
// HMAC-SHA256 key of the terms' MAC. Termux, which runs the commands, is another user id and can reach neither.
package io.github.ivenge.sleutel

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import io.github.ivenge.sleutel.core.DeviceKey
import io.github.ivenge.sleutel.core.Keys
import io.github.ivenge.sleutel.core.Sealer
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.spec.ECGenParameterSpec
import javax.crypto.KeyGenerator
import javax.crypto.Mac
import javax.crypto.SecretKey

object DeviceKeys {
    private const val STORE = "AndroidKeyStore"
    const val DEVICE = "sleutel-device"
    const val TERMS = "sleutel-terms"

    fun store(): KeyStore = KeyStore.getInstance(STORE).apply { load(null) }

    /** A new device key for a new pairing; the old one, if any, is deleted first. */
    fun create(): KeystoreKey {
        delete()
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, STORE).apply {
            initialize(KeyGenParameterSpec.Builder(DEVICE, KeyProperties.PURPOSE_SIGN)
                .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
                .setDigests(KeyProperties.DIGEST_SHA256)
                .build())
        }.generateKeyPair()
        return KeystoreKey(DEVICE)
    }

    /** The device key of the pairing, or null when there is none. */
    fun load(): KeystoreKey? = if (store().containsAlias(DEVICE)) KeystoreKey(DEVICE) else null

    fun delete() { store().let { if (it.containsAlias(DEVICE)) it.deleteEntry(DEVICE) } }
}

/** A key the Keystore holds: it signs inside the Keystore; only its public half is read out. */
class KeystoreKey(private val alias: String) : DeviceKey {
    override val publicKey: String by lazy { Keys.publicOf(DeviceKeys.store().getCertificate(alias).publicKey.encoded) }
    override fun sign(text: String): String {
        val key = DeviceKeys.store().getKey(alias, null) as PrivateKey
        return Keys.signWith(key, text)
    }
}

/** The MAC of the terms, with an HMAC key the Keystore makes at the first save and never lets out. */
class KeystoreSealer(private val alias: String = DeviceKeys.TERMS) : Sealer {
    override fun exists() = DeviceKeys.store().containsAlias(alias)

    private fun key(): SecretKey {
        val ks = DeviceKeys.store()
        if (!ks.containsAlias(alias)) {
            KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_HMAC_SHA256, "AndroidKeyStore").apply {
                init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN).build())
            }.generateKey()
        }
        return DeviceKeys.store().getKey(alias, null) as SecretKey
    }

    override fun mac(body: ByteArray): ByteArray = Mac.getInstance("HmacSHA256").run { init(key()); doFinal(body) }
}

package expo.modules.nodelink

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import expo.modules.nodelink.core.NodeLinkError
import expo.modules.nodelink.core.Vault
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The pairings, sealed with an AES-GCM key that Android Keystore made and never gives out, in a
 * file Android doesn't back up or move to another phone. Without that key (a wiped Keystore)
 * the file is unreadable: that is an error, and only forgetAll() starts over.
 */
internal class KeystoreVault(context: Context) : Vault {
  private val file = AtomicFile(File(context.noBackupFilesDir, "node-link.sealed"))

  override fun load(): String? = guarded {
    if (!file.baseFile.exists()) return@guarded null
    val sealed = file.readFully()
    val key = keys().getKey(ALIAS, null) as SecretKey? ?: throw IllegalStateException("no key")
    val cipher = Cipher.getInstance(CIPHER)
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, sealed, 0, IV))
    String(cipher.doFinal(sealed, IV, sealed.size - IV))
  }

  override fun save(text: String) = guarded {
    val cipher = Cipher.getInstance(CIPHER)
    cipher.init(Cipher.ENCRYPT_MODE, keys().getKey(ALIAS, null) as SecretKey? ?: newKey())
    val sealed = cipher.iv + cipher.doFinal(text.toByteArray())
    val out = file.startWrite()
    try {
      out.write(sealed)
      file.finishWrite(out)
    } catch (e: Exception) {
      file.failWrite(out)
      throw e
    }
  }

  override fun erase() = guarded {
    file.delete()
    keys().deleteEntry(ALIAS)
  }

  private fun keys(): KeyStore = KeyStore.getInstance(PROVIDER).apply { load(null) }

  private fun newKey(): SecretKey = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER).run {
    init(
      KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256)
        .build()
    )
    generateKey()
  }

  private fun <T> guarded(work: () -> T): T = try {
    work()
  } catch (e: Exception) {
    throw NodeLinkError(NodeLinkError.STORAGE, "This phone's secure storage failed (${e.javaClass.simpleName}).")
  }

  private companion object {
    const val PROVIDER = "AndroidKeyStore"
    const val ALIAS = "mystical.node-link.v1"
    const val CIPHER = "AES/GCM/NoPadding"
    const val IV = 12
  }
}

package expo.modules.nodelink.core

import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Where the pairings are kept: one sealed text, replaced whole. KeystoreVault on a phone. */
interface Vault {
  fun load(): String?
  fun save(text: String)
  fun erase()
}

/** A paired desktop, secret included. It never leaves native code: JavaScript gets [public]. */
internal class NodeRecord(
  val id: String,
  val name: String,
  val endpoint: Endpoint,
  val fingerprint: String,
  val secret: String,
  val pairedAt: Long
) {
  fun with(endpoint: Endpoint, name: String) = NodeRecord(id, name, endpoint, fingerprint, secret, pairedAt)

  /** PairedNode of shared/node/link.ts. */
  fun public(): Map<String, Any> = mapOf(
    "id" to id, "name" to name,
    "endpoint" to mapOf("transport" to endpoint.network, "host" to endpoint.host, "port" to endpoint.port)
  )

  fun toJson(): JSONObject = JSONObject()
    .put("id", id).put("name", name).put("network", endpoint.network).put("host", endpoint.host)
    .put("port", endpoint.port).put("fingerprint", fingerprint).put("secret", secret).put("pairedAt", pairedAt)
    .put("route", endpoint.route ?: JSONObject.NULL)

  companion object {
    fun from(o: JSONObject) = NodeRecord(
      o.getString("id"), o.getString("name"), Endpoint(o.getString("network"), o.getString("host"), o.getInt("port"), if (o.isNull("route")) null else o.getString("route")),
      o.getString("fingerprint"), o.getString("secret"), o.getLong("pairedAt")
    )
  }
}

/** This phone's own id and the desktops it is paired with. Saved before it counts. */
internal class NodeBook(private val vault: Vault) {
  private var loaded: Pair<String, Map<String, NodeRecord>>? = null

  @Synchronized fun deviceId(): String = read().first
  @Synchronized fun all(): List<NodeRecord> = read().second.values.toList()
  @Synchronized fun find(id: String): NodeRecord? = read().second[id]
  @Synchronized fun put(r: NodeRecord) = write(read().first, read().second + (r.id to r))
  @Synchronized fun remove(id: String) = write(read().first, read().second - id)

  /** Replaces `was`, unless it was paired again or forgotten meanwhile. */
  @Synchronized fun replace(was: NodeRecord, now: NodeRecord): Boolean {
    if (find(was.id)?.secret != was.secret) return false
    put(now)
    return true
  }

  @Synchronized fun erase() {
    vault.erase()
    loaded = null
  }

  private fun read(): Pair<String, Map<String, NodeRecord>> {
    loaded?.let { return it }
    // What can't be read is an error and never an empty list: saving over it would lose every pairing.
    val text = vault.load()
    if (text == null) {
      write(Protocol.nonce(16), emptyMap())
      return loaded!!
    }
    return try {
      val o = JSONObject(text)
      val nodes = o.getJSONArray("nodes")
      val map = (0 until nodes.length()).map { NodeRecord.from(nodes.getJSONObject(it)) }.associateBy { it.id }
      (o.getString("deviceId") to map).also { loaded = it }
    } catch (e: JSONException) {
      fail(NodeLinkError.STORAGE, "The saved pairings can't be read.")
    }
  }

  private fun write(deviceId: String, nodes: Map<String, NodeRecord>) {
    val list = JSONArray()
    nodes.values.forEach { list.put(it.toJson()) }
    vault.save(JSONObject().put("v", 1).put("deviceId", deviceId).put("nodes", list).toString())
    loaded = deviceId to nodes
  }
}

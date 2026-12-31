package expo.modules.nodelink.core

import java.io.Closeable
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import org.json.JSONException
import org.json.JSONObject

/** How long to wait, in milliseconds. */
class Limits(
  val connect: Int = 15_000,
  /** A waiting read is held for 25 s there. */
  val read: Int = 45_000,
  /** The node port itself waits up to 120 s for its dashboard, and then says so. */
  val write: Int = 130_000,
  /**
   * How long a quiet connection is used again. The desktop closes it after 30 s. Much shorter,
   * because a request on a connection that died unnoticed ends as "it may have arrived".
   */
  val keep: Int = 5_000,
  /** How often a terminal's link is pinged. The desktop drops one that was silent for 60 s. */
  val ping: Int = 20_000,
  /** How long the answer to a ping may take. */
  val pong: Int = 60_000
)

/**
 * This phone's side of a paired desktop, as bridge/node_client.py is a computer's: NodeLink and
 * NodePairing of shared/node/link.ts.
 *
 * Every call blocks; the module runs them off the main thread. A pairing has one address and
 * only that one is dialled. Nothing here tries another, and nothing sends a request twice.
 */
class NodeLink(
  vault: Vault,
  private val deviceName: String,
  private val dialer: Dialer = NetworkDialer(),
  private val limits: Limits = Limits(),
  private val nowMs: () -> Long = System::currentTimeMillis
) {
  private val book = NodeBook(vault)
  private val lines = HashMap<String, Line>()
  private val terminals = Terminals(limits)

  fun self(): Map<String, String> = mapOf("deviceId" to book.deviceId(), "name" to deviceName)

  fun list(): List<Map<String, Any>> = book.all().map { it.public() }

  // ── pairing ───────────────────────────────────────────────────────────────

  fun pair(network: String, address: String, port: Int?, code: String): Map<String, Any> {
    val to = Endpoint.parse(network, address, port).also(dialer::askedFor)
    val typed = Protocol.normalizeCode(code)
    val me = book.deviceId() // before anything is sent: a vault that doesn't work can't keep a pairing
    val mine = Protocol.nonce(16)

    val hello: JSONObject
    val fingerprint: String
    Connection.open(to, null, dialer, limits.connect).use { c ->
      fingerprint = c.fingerprint
      val r = try {
        c.exchange("POST", "/node/pair/hello", emptyMap(), JSONObject().put("nonce", mine).bytes(), limits.connect)
      } catch (e: NodeLinkError) {
        // A nonce went out and no proof did, so this phone is surely not paired.
        fail(NodeLinkError.NOT_SENT, "The desktop stopped answering. Nothing was paired.")
      }
      if (r.status == 403) fail(NodeLinkError.CLOSED, r.said("error") ?: "The desktop isn't taking pairings now.")
      if (r.status != 200) fail(NodeLinkError.ADDRESS, "What answers there isn't Mystical.")
      hello = try { r.json() } catch (e: NodeLinkError) { fail(NodeLinkError.ADDRESS, "What answers there isn't Mystical.") }
    }
    val theirs = hello.optString("nonce")
    if (theirs.isEmpty() || !Protocol.same(Protocol.proof(typed, "node", fingerprint, mine, theirs), hello.optString("proof"))) {
      fail(NodeLinkError.WRONG_CODE, "That code doesn't match this desktop, or another machine answers at its address.")
    }
    val finish = JSONObject().put("nonce", mine).put("proof", Protocol.proof(typed, "device", fingerprint, mine, theirs))
      .put("device", JSONObject().put("id", me).put("name", deviceName.take(40)))
    val record = Connection.open(to, fingerprint, dialer, limits.connect).use { c ->
      try {
        // Sent once. From here on only its answer says whether this phone is paired.
        val r = c.exchange("POST", "/node/pair/finish", emptyMap(), finish.bytes(), limits.connect)
        if (r.status in 400..499) {
          val why = r.said("error")
          fail(if (why == "wrong code") NodeLinkError.WRONG_CODE else NodeLinkError.CLOSED, why ?: "The desktop refused this phone.")
        }
        val done = r.json().takeIf { r.status == 200 } ?: unknownPairing()
        val id = done.optString("id")
        val secret = done.optString("secret")
        if (id != hello.optString("id") || !ID.matches(id) || secret.length < 32) unknownPairing()
        NodeRecord(id, done.optString("name").ifEmpty { to.host }, to, fingerprint, secret, nowMs()).also(book::put)
      } catch (e: NodeLinkError) {
        // Also when saving failed: listed there, and nothing held here.
        if (e.code == NodeLinkError.NO_REPLY || e.code == NodeLinkError.STORAGE) unknownPairing() else throw e
      }
    }
    disconnect(record.id)
    return record.public()
  }

  private fun unknownPairing(): Nothing = fail(
    NodeLinkError.UNKNOWN,
    "This phone may or may not be paired now. Look at the desktop's paired devices before you make another code."
  )

  // ── addresses ─────────────────────────────────────────────────────────────

  /** Saves another address once this very desktop answered there and let this phone in. Else nothing changes. */
  fun move(id: String, network: String, address: String, port: Int?): Map<String, Any> {
    val was = record(id)
    val to = Endpoint.parse(network, address, port, was.endpoint.route).also(dialer::askedFor)
    val reply = Connection.open(to, was.fingerprint, dialer, limits.connect).use {
      signed(it, was, "GET", "/node/info", NOTHING, limits.connect)
    }
    if (reply.status == 401 || reply.status == 403) {
      fail(NodeLinkError.CLOSED, reply.said("error") ?: "The desktop doesn't let this phone in that way.")
    }
    if (reply.status != 200) fail(NodeLinkError.ADDRESS, "The desktop answered with an error (HTTP ${reply.status}).")
    val info = reply.json()
    if (info.optString("id") != id) fail(NodeLinkError.WRONG_MACHINE, "Another desktop answers at that address.")
    val now = was.with(to, info.optString("name").ifEmpty { was.name })
    if (!book.replace(was, now)) fail(NodeLinkError.NOT_PAIRED, "This desktop was removed or paired again meanwhile.")
    disconnect(id)
    return now.public()
  }

  // ── requests ──────────────────────────────────────────────────────────────

  fun request(id: String, method: String, path: String, body: String?): Reply {
    val data = body?.toByteArray() ?: NOTHING
    if (data.size > Protocol.MAX_BODY) fail(NodeLinkError.NOT_SENT, "That is too large to send.")
    return send(id, method, path, data, Most.ANY)
  }

  /**
   * A POST of a recording's sound, as it is. The desktop writes it out before it answers, which can
   * take longer than the sound itself does, so the time to wait grows with it.
   */
  fun upload(id: String, path: String, data: ByteArray): Reply {
    if (data.size > Protocol.MAX_BODY) fail(NodeLinkError.NOT_SENT, "That is too large to send.")
    return send(id, "POST", path, data, Most.ANY, limits.write + data.size / SOUND_BYTES_PER_MS * 2)
  }

  /** A GET for a file, a picture in a chat. One longer than `maxBytes` is a 413, and isn't read. */
  fun bytes(id: String, path: String, maxBytes: Int): Reply =
    send(id, "GET", path, NOTHING, Most(maxBytes.coerceIn(0, Protocol.MAX_BODY), quietly = true))

  private fun send(
    id: String, method: String, path: String, data: ByteArray, most: Most,
    timeoutMs: Int = if (method == "GET") limits.read else limits.write
  ): Reply {
    Protocol.checkRequest(method, path)
    record(id)
    val line = synchronized(lines) { lines.getOrPut(id) { Line() } }
    if (!line.slots.tryAcquire(limits.connect.toLong(), TimeUnit.MILLISECONDS)) {
      fail(NodeLinkError.NOT_SENT, "Too many requests to this desktop are still open.")
    }
    try {
      // Read after taking the line: a move saves first and then ends the line, so this is either
      // the new address or a line that is already over.
      val r = record(id)
      val c = line.take(limits.keep) ?: line.open(r, dialer, limits.connect)
      return line.run(c) { signed(it, r, method, path, data, timeoutMs, most) }
    } finally {
      line.slots.release()
    }
  }

  private fun signed(
    c: Connection, r: NodeRecord, method: String, path: String, body: ByteArray, timeoutMs: Int, most: Most = Most.ANY
  ): Reply = c.exchange(
    method, path, Protocol.signedHeaders(book.deviceId(), r.secret, method, path, body, nowMs() / 1000), body, timeoutMs, most
  )

  // ── terminals ─────────────────────────────────────────────────────────────

  /**
   * Opens a terminal's stream: at once a number that no other open gets, and the rest through it.
   * `heard` is called, never on this thread, when takeTerminal(number) has something.
   */
  fun openTerminal(id: String, path: String, heard: (Int) -> Unit): Int = terminals.open(id, heard) { t ->
    Protocol.checkTerminal(path)
    // Read after it is listed: a move saves first and then ends what is listed, so this is either
    // the new address or a stream that is already over.
    val r = record(id)
    val c = Connection.open(r.endpoint, r.fingerprint, dialer, limits.connect, t::hold)
    try {
      val headers = Protocol.signedHeaders(book.deviceId(), r.secret, "GET", path, NOTHING, nowMs() / 1000)
      t.run(c, c.upgrade(path, headers, limits.connect))
    } finally {
      c.close()
    }
  }

  fun takeTerminal(number: Int): List<TerminalEvent> = terminals.take(number)
  fun sendTerminal(number: Int, message: ByteArray): Boolean = terminals.send(number, message)
  fun closeTerminal(number: Int) = terminals.close(number)

  /** Off the screen every terminal's stream ends, and none opens. The shells go on. */
  fun onScreen(yes: Boolean) = terminals.onScreen(yes)

  // ── lifecycle ─────────────────────────────────────────────────────────────

  /** Ends every connection to one desktop, or to all, terminals too. What was under way fails; the next request dials again. */
  fun disconnect(id: String? = null) {
    val gone = synchronized(lines) {
      if (id != null) listOfNotNull(lines.remove(id)) else lines.values.toList().also { lines.clear() }
    }
    gone.forEach { it.end() }
    terminals.cut(id)
  }

  /** Erases this phone's side. The desktop goes on listing the phone until someone removes it there. */
  fun forget(id: String) {
    if (book.find(id) != null) book.remove(id)
    disconnect(id)
  }

  /** Erases every pairing and this phone's id, also when they can't be read any more. */
  fun forgetAll() {
    book.erase()
    disconnect()
  }

  private fun record(id: String): NodeRecord =
    book.find(id) ?: fail(NodeLinkError.NOT_PAIRED, "This phone isn't paired with that desktop.")

  /** One desktop's connections. Ended for good by disconnect(), so nothing on an old address lives on. */
  private class Line {
    val slots = Semaphore(MAX_CONNECTIONS)
    @Volatile var ended = false
      private set
    private val idle = ArrayDeque<Connection>()
    private val open = HashSet<Closeable>()

    fun open(r: NodeRecord, dialer: Dialer, timeoutMs: Int): Connection {
      var link: Closeable? = null
      try {
        return Connection.open(r.endpoint, r.fingerprint, dialer, timeoutMs) {
          link = it
          synchronized(this) {
            if (ended) fail(NodeLinkError.NOT_SENT, "Disconnected.")
            open += it
          }
        }
      } catch (e: Throwable) {
        synchronized(this) { open -= link ?: return@synchronized }
        throw e
      }
    }

    /** The newest kept connection. One that was quiet for longer is closed. */
    @Synchronized fun take(keepMs: Int): Connection? {
      idle.filter { (System.nanoTime() - it.idleSince) / 1_000_000 > keepMs }.forEach { idle -= it; finish(it) }
      return idle.removeLastOrNull()
    }

    fun run(c: Connection, work: (Connection) -> Reply): Reply {
      var keep = false
      try {
        return work(c).also { keep = c.reusable }
      } finally {
        synchronized(this) {
          if (keep && !ended) {
            c.idleSince = System.nanoTime()
            idle += c
          } else finish(c)
        }
      }
    }

    private fun finish(c: Connection) {
      c.close()
      open -= c.link
    }

    fun end() {
      val all = synchronized(this) {
        ended = true
        idle.clear()
        open.toList().also { open.clear() }
      }
      all.forEach { it.close() }
    }
  }

  private companion object {
    const val MAX_CONNECTIONS = 6
    /** PCM16 at 16 kHz. */
    const val SOUND_BYTES_PER_MS = 32
    val NOTHING = ByteArray(0)
    val ID = Regex("[A-Za-z0-9]{1,64}")

    fun JSONObject.bytes() = toString().toByteArray()
    fun Reply.json(): JSONObject = try { JSONObject(String(body)) } catch (e: JSONException) {
      fail(NodeLinkError.NO_REPLY, "That isn't an answer Mystical gives.")
    }
    fun Reply.said(key: String): String? = try { JSONObject(String(body)).optString(key).take(300).ifEmpty { null } } catch (e: JSONException) { null }
  }
}

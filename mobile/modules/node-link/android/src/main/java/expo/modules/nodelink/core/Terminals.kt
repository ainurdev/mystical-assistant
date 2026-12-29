package expo.modules.nodelink.core

import java.io.Closeable
import java.io.IOException
import java.security.SecureRandom
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import okhttp3.internal.ws.WebSocketReader
import okhttp3.internal.ws.WebSocketWriter
import okio.Buffer
import okio.ByteString
import okio.ByteString.Companion.toByteString
import okio.Sink
import okio.Source
import okio.Timeout
import okio.buffer

/** StreamEvents of shared/terminals/stream.ts, in the order they came. */
sealed class TerminalEvent {
  /** What JavaScript hasn't taken yet is counted by this. */
  internal open val size: Int get() = 0

  object Opened : TerminalEvent()
  class Output(val bytes: ByteArray) : TerminalEvent() { override val size get() = bytes.size }
  class Control(val text: String) : TerminalEvent() { override val size get() = text.length }

  sealed class Ended : TerminalEvent()
  class Closed(val code: Int, val reason: String) : Ended()
  class Refused(val reply: Reply) : Ended()
  class Failed(val error: NodeLinkError) : Ended()
  object Dropped : Ended()
}

/**
 * The live terminals of paired desktops: TerminalStreams of shared/terminals/stream.ts.
 *
 * Everything goes by the number open() gave. There is no terminal "of a desktop" here and no
 * current one, so an old screen's number reaches nothing but its own stream. Nothing is opened
 * again, and no key is kept for another stream.
 *
 * What a terminal says and takes is never logged, nor put in an error: keys may be a password.
 */
internal class Terminals(private val limits: Limits) {
  private val all = HashMap<Int, Terminal>()
  private var last = 0
  private var away = false

  fun open(id: String, heard: (Int) -> Unit, connect: (Terminal) -> Unit): Int {
    val t = synchronized(this) {
      Terminal(++last, id, limits, heard).also { all[it.number] = it }
    }
    Thread({ start(t, connect) }, "node-link-terminal").apply { isDaemon = true }.start()
    return t.number
  }

  private fun start(t: Terminal, connect: (Terminal) -> Unit) {
    try {
      synchronized(this) {
        if (away) fail(NodeLinkError.NOT_SENT, "The app isn't on the screen.")
        if (all.values.count { it.id == t.id && !it.over } > MAX) fail(NodeLinkError.NOT_SENT, "Too many terminals of this desktop are open.")
      }
      connect(t)
    } catch (e: NodeLinkError) {
      t.end(TerminalEvent.Failed(e))
    } catch (e: Exception) {
      // This thread is nobody's to catch for, and the app must not go down with a stream.
      t.end(TerminalEvent.Failed(NodeLinkError(NodeLinkError.NO_REPLY, "The connection failed.")))
    }
  }

  fun take(number: Int): List<TerminalEvent> {
    val got = find(number)?.take() ?: return emptyList()
    if (got.lastOrNull() is TerminalEvent.Ended) synchronized(this) { all.remove(number) }
    return got
  }

  fun send(number: Int, message: ByteArray): Boolean = find(number)?.send(message) ?: false

  fun close(number: Int) { synchronized(this) { all.remove(number) }?.leave() }

  fun cut(id: String?) = synchronized(this) { all.values.filter { id == null || it.id == id } }.forEach { it.cut() }

  fun onScreen(yes: Boolean) {
    synchronized(this) { away = !yes }
    if (!yes) cut(null)
  }

  private fun find(number: Int) = synchronized(this) { all[number] }

  private companion object { const val MAX = 4 }
}

/**
 * One stream, from open() to its end. A thread reads and another writes, so a desktop that takes
 * nothing doesn't stop its output here, nor the other way round.
 *
 * OkHttp's own reader and writer do the framing. They are its internals, public in 4.9.2: OkHttp's
 * WebSocket itself can't run on a stream that is open already.
 */
internal class Terminal(val number: Int, val id: String, private val limits: Limits, private val heard: (Int) -> Unit) {
  private val lock = Object()
  private var link: Closeable? = null
  private var open = false
  /** JavaScript let go of it: no event any more, and what wasn't sent never is. */
  private var left = false
  @Volatile var over = false
    private set

  private val came = ArrayDeque<TerminalEvent>()
  private var waiting = 0
  private var told = false

  private val out = ArrayDeque<ByteString>()
  private var unsent = 0
  private var ping = false
  private var pong: ByteString? = null
  private var ponged = 0L
  private var pings: ScheduledFuture<*>? = null

  // ── what JavaScript calls: none of it waits for the network ───────────────

  fun take(): List<TerminalEvent> = synchronized(lock) {
    told = false
    waiting = 0
    came.toList().also { came.clear() }
  }

  /** Whole and in turn, or not at all. True: this stream has it. Not that the desktop does. */
  fun send(message: ByteArray): Boolean = synchronized(lock) {
    if (!open || over || left || message.isEmpty() || unsent + message.size > BACKLOG) return false
    out += message.toByteString()
    unsent += message.size
    lock.notifyAll()
    true
  }

  /** Leaves with 1000. The shell goes on. */
  fun leave() {
    val wait = synchronized(lock) {
      left = true
      came.clear()
      out.clear()
      lock.notifyAll()
      open && !over
    }
    // The writer says goodbye. This is for a desktop that doesn't answer it, or takes nothing.
    if (wait) Connection.clock.schedule({ cut() }, GOODBYE_MS, TimeUnit.MILLISECONDS) else cut()
  }

  /** Ends it from this side, at once. What wasn't taken or sent is gone. */
  fun cut() {
    val was = synchronized(lock) {
      if (!over) came.clear()
      open
    }
    end(if (was) TerminalEvent.Dropped else TerminalEvent.Failed(NodeLinkError(NodeLinkError.NOT_SENT, "Disconnected.")))
  }

  // ── its connection ────────────────────────────────────────────────────────

  fun hold(l: Closeable) = synchronized(lock) {
    if (over || left) fail(NodeLinkError.NOT_SENT, "Disconnected.")
    link = l
  }

  /** The first end is the end. */
  fun end(e: TerminalEvent.Ended) {
    synchronized(lock) {
      if (over) return
      over = true
      out.clear()
      pings?.cancel(false)
      lock.notifyAll()
    }
    link?.close()
    tell(e)
  }

  /** Everything after the desktop's answer, on the thread that opened it. */
  fun run(c: Connection, refusal: Reply?) {
    if (refusal != null) return end(TerminalEvent.Refused(refusal))
    synchronized(lock) {
      if (over || left) return
      open = true
      ponged = System.nanoTime()
      pings = Connection.clock.scheduleAtFixedRate(::ping, limits.ping.toLong(), limits.ping.toLong(), TimeUnit.MILLISECONDS)
    }
    tell(TerminalEvent.Opened)
    Thread({ write(c) }, "node-link-terminal-out").apply { isDaemon = true }.start()
    val from = Incoming(c)
    val frames = WebSocketReader(true, from.buffer(), object : WebSocketReader.FrameCallback {
      override fun onReadMessage(text: String) { from.since = 0; say(TerminalEvent.Control(text)) }
      override fun onReadMessage(bytes: ByteString) { from.since = 0; say(TerminalEvent.Output(bytes.toByteArray())) }
      override fun onReadPing(payload: ByteString) = synchronized(lock) { pong = payload; lock.notifyAll() }
      override fun onReadPong(payload: ByteString) = synchronized(lock) { ponged = System.nanoTime() }
      override fun onReadClose(code: Int, reason: String) = end(TerminalEvent.Closed(code, reason))
    }, false, false)
    try {
      while (!over) frames.processNextFrame()
    } catch (e: Exception) {
      end(TerminalEvent.Dropped)
    }
  }

  /** Output nobody takes ends the stream: attaching again gets the last of it from the desktop. */
  private fun say(e: TerminalEvent) {
    val full = synchronized(lock) {
      (waiting + e.size > BACKLOG || came.size >= MAX_EVENTS).also { if (it && !over) came.clear() }
    }
    if (full) end(TerminalEvent.Dropped) else tell(e)
  }

  private fun tell(e: TerminalEvent) {
    val first = synchronized(lock) {
      if (left || (over && e !is TerminalEvent.Ended)) return
      came += e
      waiting += e.size
      !told.also { told = true }
    }
    try { if (first) heard(number) } catch (e: Exception) { } // the app is going away
  }

  private fun ping() {
    val sent = System.nanoTime()
    synchronized(lock) { ping = true; lock.notifyAll() }
    // From here and not from when it left: a write that is stuck is a dead link too.
    Connection.clock.schedule({
      if (synchronized(lock) { ponged < sent }) end(TerminalEvent.Dropped)
    }, limits.pong.toLong(), TimeUnit.MILLISECONDS)
  }

  private fun write(c: Connection) {
    val to = WebSocketWriter(true, Outgoing(c).buffer(), SecureRandom(), false, false, 0)
    try {
      while (true) {
        var data: ByteString? = null
        var alive = false
        var answer: ByteString? = null
        val bye = synchronized(lock) {
          while (!over && !left && out.isEmpty() && !ping && pong == null) lock.wait()
          if (over) return
          answer = pong.also { pong = null }
          alive = ping.also { ping = false }
          data = out.removeFirstOrNull()
          left
        }
        if (bye) {
          // The desktop answers it and closes. Closing first could overtake it.
          to.writeClose(1000, ByteString.EMPTY)
          return
        }
        answer?.let(to::writePong)
        if (alive) to.writePing(ByteString.EMPTY)
        data?.let {
          to.writeMessageFrame(BINARY, it) // one message, one masked frame
          synchronized(lock) { unsent -= it.size }
        }
      }
    } catch (e: Exception) {
      end(TerminalEvent.Dropped)
    }
  }

  /** `since`: what came after the last whole message, so that one without an end can't fill the memory. */
  private class Incoming(private val c: Connection) : Source {
    var since = 0L
    private val chunk = ByteArray(8 * 1024)

    override fun read(sink: Buffer, byteCount: Long): Long {
      if (since > BACKLOG + chunk.size) throw IOException("too long")
      val into = if (byteCount < chunk.size) ByteArray(byteCount.toInt()) else chunk
      val n = c.read(into)
      if (n < 0) return -1
      sink.write(into, 0, n)
      since += n
      return n.toLong()
    }

    override fun timeout() = Timeout.NONE
    override fun close() = c.close()
  }

  private class Outgoing(private val c: Connection) : Sink {
    override fun write(source: Buffer, byteCount: Long) = source.readByteArray(byteCount).let { c.write(it, it.size) }
    override fun flush() {}
    override fun timeout() = Timeout.NONE
    override fun close() = c.close()
  }

  private companion object {
    const val BINARY = 2
    /** Each way. */
    const val BACKLOG = 1024 * 1024
    /** So that a million messages of one byte are too much as well. */
    const val MAX_EVENTS = 10_000
    const val GOODBYE_MS = 1_000L
  }
}

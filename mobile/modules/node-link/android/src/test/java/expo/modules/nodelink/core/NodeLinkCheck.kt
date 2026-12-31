package expo.modules.nodelink.core

import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketAddress
import java.net.URL
import java.net.URLEncoder
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.util.concurrent.Executors
import java.util.concurrent.Semaphore
import java.util.concurrent.TimeUnit
import javax.net.SocketFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager
import okhttp3.Dns
import okhttp3.OkHttpClient
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Assume.assumeTrue
import org.junit.Test

/** Run by checks/run.sh, which starts the desktops of checks/desktop.py and says where they are. */
class NodeLinkCheck {
  private val where = System.getenv("NODE_LINK_CHECK")?.let(::JSONObject)
  private val code get() = where!!.getString("code")

  private class MemoryVault : Vault {
    var text: String? = null
    var broken = false
    override fun load() = text
    override fun save(text: String) {
      if (broken) throw NodeLinkError(NodeLinkError.STORAGE, "full")
      this.text = text
    }
    override fun erase() { text = null }
  }

  private val vault = MemoryVault()
  /** Made-up addresses, each a desktop on loopback. An address not in here is silent. */
  private val at = HashMap<String, Int>()
  private val dialed = ArrayList<String>()
  private var skewMs = 0L
  private var tunnelMs = 0L
  private val link by lazy { client(trusted = true) }

  private fun client(trusted: Boolean, limits: Limits = Limits(read = 2_000)): NodeLink {
    val tunnel by lazy { CloudflareDialer(edgeClient(trusted)) { System.nanoTime() / 1_000_000 + tunnelMs } }
    val dialer = object : Dialer {
      override fun dial(to: Endpoint, timeoutMs: Int): ByteLink {
        synchronized(dialed) { dialed += to.host }
        return if (to.network == CLOUDFLARE) tunnel.dial(to, timeoutMs)
        else TcpLink.open(InetSocketAddress("127.0.0.1", at[to.host] ?: 1), timeoutMs)
      }
      override fun askedFor(to: Endpoint) { if (to.network == CLOUDFLARE) tunnel.askedFor(to) }
    }
    return NodeLink(vault, "Test phone", dialer, limits, { System.currentTimeMillis() + skewMs })
  }

  private val edge get() = where!!.getJSONObject("edge")
  private fun route(name: String) = edge.getJSONObject("routes").getString(name)
  private fun address(route: String) = "https://${edge.getString("host")}/node/cf#$route"
  private fun dials(route: String) = ask("/edge?route=$route").getInt("dials")
  private fun edgeReads(text: String) = ask("/edge?text=" + URLEncoder.encode(text, "UTF-8")).getBoolean("reads")

  /** OkHttp as the app has it, but the name leads to the edge on loopback. `trusted`: and its CA counts. */
  private fun edgeClient(trusted: Boolean): OkHttpClient {
    val b = OkHttpClient.Builder()
      .dns(object : Dns { override fun lookup(hostname: String) = listOf(InetAddress.getLoopbackAddress()) })
      .socketFactory(object : SocketFactory() {
        override fun createSocket() = object : Socket() {
          override fun connect(endpoint: SocketAddress, timeout: Int) =
            super.connect(InetSocketAddress("127.0.0.1", edge.getInt("port")), timeout)
        }
        override fun createSocket(h: String, p: Int) = throw UnsupportedOperationException()
        override fun createSocket(h: String, p: Int, l: InetAddress, lp: Int) = throw UnsupportedOperationException()
        override fun createSocket(h: InetAddress, p: Int) = throw UnsupportedOperationException()
        override fun createSocket(h: InetAddress, p: Int, l: InetAddress, lp: Int) = throw UnsupportedOperationException()
      })
    if (!trusted) return b.build()
    val store = KeyStore.getInstance(KeyStore.getDefaultType()).apply {
      load(null)
      setCertificateEntry("edge", CertificateFactory.getInstance("X.509").generateCertificate(edge.getString("ca").byteInputStream()))
    }
    val trust = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply { init(store) }.trustManagers
    val tls = SSLContext.getInstance("TLS").apply { init(null, trust, null) }
    return b.sslSocketFactory(tls.socketFactory, trust[0] as X509TrustManager).build()
  }

  private fun port(name: String) = where!!.getJSONObject("desktops").getJSONObject(name).getInt("port")
  private fun ask(path: String) = JSONObject(URL("http://127.0.0.1:${where!!.getInt("control")}$path").readText())
  private fun seen(name: String) = ask("/seen?of=$name").getJSONArray("seen").let { a -> List(a.length()) { a.get(it) } } // no toList() on Android

  private fun paired(name: String = "good"): String {
    assumeTrue("run checks/run.sh", where != null)
    at["192.168.1.20"] = port(name)
    return link.pair(LAN, "192.168.1.20", null, code)["id"] as String
  }

  private fun code(work: () -> Any?): String {
    try { work() } catch (e: NodeLinkError) { return e.code }
    fail("it went through")
    throw AssertionError()
  }

  private fun get(id: String, path: String) = link.request(id, "GET", "/node/api/$path", null)
  private fun host() = (link.list().single()["endpoint"] as Map<*, *>)["host"]
  private fun json(r: Reply) = JSONObject(String(r.body))

  @Test fun pairsAndAsks() {
    val id = paired()
    val node = link.list().single()
    assertEquals(id, node["id"])
    assertEquals("nothing else reaches JavaScript", setOf("id", "name", "endpoint"), node.keys)
    val body = JSONObject().put("prompt", "é ✓ \n").toString()
    val r = link.request(id, "POST", "/node/api/run?a=1&b=%20", body)
    assertEquals(200, r.status)
    assertEquals(Protocol.sha256(body.toByteArray()), json(r).getString("sha"))
    assertTrue(get(id, "big").body.size > 3_000_000)
    val large = link.request(id, "POST", "/node/api/run", "\"${"y".repeat(2_000_000)}\"")
    assertEquals(2_000_002, json(large).getInt("size"))
    assertEquals("a redirect is an answer, never followed", 302, get(id, "moved").status)
    assertEquals(200, link.request(id, "GET", "/node/info", null).status)
    // Another start of the app reads the same pairing.
    assertEquals(link.list(), NodeLink(vault, "x").list())
  }

  @Test fun keepsOneConnectionAndEndsIt() {
    val id = paired()
    val first = json(get(id, "a")).getLong("connection")
    assertEquals(first, json(get(id, "b")).getLong("connection"))
    link.disconnect(id)
    assertNotEquals(first, json(get(id, "c")).getLong("connection"))
    val pool = Executors.newSingleThreadExecutor()
    val slow = pool.submit<String> { code { get(id, "slow") } }
    Thread.sleep(500)
    link.disconnect()
    assertEquals(NodeLinkError.NO_REPLY, slow.get(2, TimeUnit.SECONDS))
    pool.shutdown()
  }

  @Test fun aWrongCodeOrCertificatePairsNothing() {
    assumeTrue(where != null)
    at["192.168.1.20"] = port("other")
    assertEquals(NodeLinkError.WRONG_CODE, code { link.pair(LAN, "192.168.1.20", null, "AAAA-AAAA-AAAA-AAAA") })
    assertEquals("nothing after a wrong proof", listOf("POST /node/pair/hello"), seen("other").distinct())
    at["192.168.1.21"] = port("swapped")
    assertEquals(NodeLinkError.WRONG_MACHINE, code { link.pair(LAN, "192.168.1.21", null, code) })
    at["192.168.1.22"] = port("lost")
    assertEquals(NodeLinkError.UNKNOWN, code { link.pair(LAN, "192.168.1.22", null, code) })
    assertEquals("never sent twice", 1, seen("lost").count { it == "POST /node/pair/finish" })
    assertTrue(link.list().isEmpty())
  }

  @Test fun anotherMachineGetsNoRequest() {
    val id = paired()
    get(id, "a")
    at["192.168.1.20"] = port("impostor")
    link.disconnect(id)
    assertEquals(NodeLinkError.WRONG_MACHINE, code { get(id, "private") })
    assertTrue(seen("impostor").isEmpty())
  }

  @Test fun anAddressIsSavedOnlyWhenThisDesktopAnswersThere() {
    val id = paired()
    at["192.168.1.66"] = port("impostor")
    at["100.64.0.9"] = port("good")
    assertEquals(NodeLinkError.WRONG_MACHINE, code { link.move(id, LAN, "192.168.1.66", null) })
    assertEquals(NodeLinkError.NOT_SENT, code { link.move(id, LAN, "192.168.1.99", null) })
    assertEquals(NodeLinkError.ADDRESS, code { link.move(id, LAN, "100.64.0.9", null) })
    assertEquals("192.168.1.20", host())
    get(id, "a")
    link.move(id, TAILSCALE, "100.64.0.9", null)
    assertEquals("100.64.0.9", host())
    dialed.clear()
    get(id, "a")
    at.remove("100.64.0.9")
    link.disconnect()
    assertEquals(NodeLinkError.NOT_SENT, code { get(id, "a") })
    assertEquals("only the saved address, also when it is silent", setOf("100.64.0.9"), dialed.toSet())
  }

  @Test fun aLostAnswerIsNotSentAgain() {
    val id = paired()
    get(id, "a") // so that the next ones find a kept connection
    val before = seen("good").size
    assertEquals(NodeLinkError.NO_REPLY, code { link.request(id, "POST", "/node/api/drop-once?p=${before}", "{}") })
    assertEquals(1, seen("good").count { it == "POST /node/api/drop-once?p=$before" })
    get(id, "a")
    assertEquals("nor is a read", NodeLinkError.NO_REPLY, code { get(id, "drop-once?g=$before") })
    assertEquals(1, seen("good").count { it == "GET /node/api/drop-once?g=$before" })
    assertEquals(NodeLinkError.NO_REPLY, code { get(id, "cut") })
    assertEquals(NodeLinkError.NO_REPLY, code { get(id, "endless") })
    val start = System.nanoTime()
    assertEquals(NodeLinkError.NO_REPLY, code { get(id, "slow") })
    assertTrue((System.nanoTime() - start) / 1_000_000 < 4000)
  }

  @Test fun removedThereKeepsItHereUntilForgotten() {
    val id = paired("other")
    ask("/unpair?of=other")
    val r = get(id, "a")
    assertEquals(401, r.status)
    assertEquals("unpaired", json(r).getString("why"))
    assertEquals(NodeLinkError.CLOSED, code { link.move(id, LAN, "192.168.1.20", null) })
    assertEquals(1, link.list().size)
    link.forget(id)
    assertFalse(vault.text!!.contains(id))
    assertEquals(NodeLinkError.NOT_PAIRED, code { get(id, "a") })
    link.forgetAll()
    assertNull(vault.text)
  }

  @Test fun storageThatFailsIsAnErrorAndLosesNothing() {
    val id = paired()
    val kept = vault.text
    vault.broken = true
    at["100.64.0.9"] = port("good")
    assertEquals(NodeLinkError.STORAGE, code { link.move(id, TAILSCALE, "100.64.0.9", null) })
    assertEquals("192.168.1.20", host())
    // The desktop paired it, and this phone couldn't keep it: only the desktop's list can tell.
    assertEquals(NodeLinkError.UNKNOWN, code { link.pair(LAN, "192.168.1.20", null, code) })
    vault.broken = false
    vault.text = "garbage"
    assertEquals(NodeLinkError.STORAGE, code { NodeLink(vault, "x").list() })
    assertEquals("garbage", vault.text)
    vault.text = kept
  }

  @Test fun addressesAndPaths() {
    fun ok(network: String, a: String) = try { Endpoint.parse(network, a, null); true } catch (e: NodeLinkError) { false }
    for (a in listOf("192.168.1.2", "10.0.2.2", "172.31.0.1", "169.254.1.1", "fe80::1", "[fd00::1]", "::ffff:192.168.1.2")) assertTrue(a, ok(LAN, a))
    for (a in listOf("100.64.0.1", "100.127.255.254", "fd7a:115c:a1e0::5")) { assertTrue(a, ok(TAILSCALE, a)); assertFalse(a, ok(LAN, a)) }
    for (a in listOf("127.0.0.1", "::1", "8.8.8.8", "100.128.0.1", "172.32.0.1", "desktop.local", "cafe", "192.168.1", "192.168.1.300", "010.0.0.1", "0.0.0.0", "", "192.168.1.2:80", "2001:db8::1")) {
      assertFalse(a, ok(LAN, a) || ok(TAILSCALE, a))
    }
    for (p in listOf("/node/info", "/node/api/files/read?path=a%2Fb&x=../y")) Protocol.checkRequest("GET", p)
    for (p in listOf("/node/pair/hello", "/node/term/ab", "/node/api/", "/node/api/a//b", "/node/api/../info", "/node/api/a%2fb", "/node/api/a b", "/node/api/a\r\nX: y", "/node/api/a?q=\n", "/local/state", "/node/api/é")) {
      assertEquals(p, NodeLinkError.NOT_SENT, code { Protocol.checkRequest("GET", p) })
    }
    assertEquals(NodeLinkError.NOT_SENT, code { Protocol.checkRequest("DELETE", "/node/info") })
  }

  @Test fun aTunnelCarriesThePinnedConnectionAndReadsNothing() {
    assumeTrue(where != null)
    val route = route("good")
    val id = link.pair(CLOUDFLARE, address(route), null, code)["id"] as String
    assertEquals(edge.getString("host"), host())
    assertFalse("the route stays native", link.list().toString().contains(route))
    val big = "\"${"y".repeat(2_000_000)}\""
    assertEquals(Protocol.sha256(big.toByteArray()), json(link.request(id, "POST", "/node/api/tunnelled", big)).getString("sha"))
    assertTrue(get(id, "big").body.size > 3_000_000)
    assertEquals(json(get(id, "a")).getLong("connection"), json(get(id, "b")).getLong("connection"))
    assertTrue("the edge does read its own part", edgeReads(route))
    val secret = JSONObject(vault.text!!).toString().let { Regex("\"secret\":\"([^\"]+)").find(it)!!.groupValues[1] }
    for (text in listOf("/node/api", "yyyyyyyy", "xxxxxxxx", secret, "X-Node-Sig", "proof")) assertFalse(text, edgeReads(text))

    val pool = Executors.newSingleThreadExecutor()
    val slow = pool.submit<String> { code { get(id, "slow") } }
    Thread.sleep(500)
    link.disconnect()
    assertEquals(NodeLinkError.NO_REPLY, slow.get(1, TimeUnit.SECONDS))
    pool.shutdown()

    // Another certificate inside a tunnel that itself is fine.
    assertEquals(NodeLinkError.WRONG_MACHINE, code { link.move(id, CLOUDFLARE, address(route("impostor")), null) })
    assertTrue(seen("impostor").isEmpty())
    at["192.168.1.20"] = port("good")
    link.move(id, LAN, "192.168.1.20", null)
    dialed.clear()
    get(id, "a")
    assertEquals(listOf("192.168.1.20"), dialed)
  }

  /** The same way in as request(): NodeLink.bytes of the contract. */
  private fun picture(id: String) {
    val path = "/node/api/attachment?path=%2Fup%2F1-plan.png"
    val r = link.bytes(id, path, 307_208)
    assertEquals(listOf(200, "image/png", where!!.getString("picture")), listOf(r.status, r.contentType, Protocol.sha256(r.body)))
    val long = link.bytes(id, path, 307_207)
    assertEquals(listOf(413, 0), listOf(long.status, long.body.size))
    assertEquals("the connection after it is a good one", 200, link.bytes(id, path, 1_000_000).status)
    val none = link.bytes(id, "/node/api/attachment?path=%2Fup%2Fnone.png", 1)
    assertEquals("a refusal is read, however small the limit", "not found", json(none).getString("error"))
    assertEquals(404, none.status)
  }

  @Test fun aPictureComesThroughWholeOrNotAtAll() {
    val id = paired("album")
    picture(id)
    assertEquals("an endless one isn't read", 413, link.bytes(id, "/node/api/endless", 1_000_000).status)
    assertEquals(NodeLinkError.NO_REPLY, code { link.bytes(id, "/node/api/cut", 1_000) })
    for (p in listOf("/node/term/ab", "/local/attachment?path=x", "/node/api/../info")) {
      assertEquals(NodeLinkError.NOT_SENT, code { link.bytes(id, p, 1_000) })
    }
    link.move(id, CLOUDFLARE, address(route("album")), null)
    picture(id)
    assertFalse(edgeReads("ABCDEFGHIJKLMNOP")) // in the picture; three letters would turn up in its cipher text by chance
    ask("/unpair?of=album")
    val r = link.bytes(id, "/node/api/attachment?path=%2Fup%2F1-plan.png", 1_000_000)
    assertEquals(listOf(401, "unpaired"), listOf(r.status, json(r).getString("why")))
    val mine = paired()
    at["192.168.1.20"] = port("impostor")
    link.disconnect()
    assertEquals(NodeLinkError.WRONG_MACHINE, code { link.bytes(mine, "/node/api/attachment", 9) })
  }

  @Test fun aRecordingArrivesAsItIs() {
    val id = paired("sound")
    val sound = ByteArray(400_001) { (it * 7).toByte() }
    fun sent() {
      val r = link.upload(id, "/node/api/sound?id=a&clean=1", sound)
      assertEquals(listOf(200, Protocol.sha256(sound), sound.size), listOf(r.status, json(r).getString("sha256"), json(r).getInt("bytes")))
    }
    sent()
    link.move(id, CLOUDFLARE, address(route("sound")), null)
    sent()
    assertEquals(NodeLinkError.NOT_SENT, code { link.upload(id, "/local/dictation", sound) })
    assertEquals(NodeLinkError.NOT_SENT, code { link.upload(id, "/node/api/sound", ByteArray(Protocol.MAX_BODY + 1)) })
  }

  @Test fun aTunnelThatFailsWaitsAndThenStops() {
    assumeTrue(where != null)
    val untrusted = client(trusted = false)
    val before = dials(route("good"))
    assertEquals(NodeLinkError.NOT_SENT, code { untrusted.pair(CLOUDFLARE, address(route("good")), null, code) })
    assertEquals("no route for a certificate that doesn't check", before, dials(route("good")))
    val login = dials(route("login"))
    assertEquals(NodeLinkError.NOT_SENT, code { link.pair(CLOUDFLARE, address(route("login")), null, code) })
    assertEquals("not followed", login + 1, dials(route("login")))

    val route = route("kotlin")
    val id = link.pair(CLOUDFLARE, address(route), null, code)["id"] as String
    link.disconnect()
    ask("/edge?route=$route&to=503")
    repeat(5) { assertEquals(NodeLinkError.NOT_SENT, code { get(id, "a") }); tunnelMs += 61_000 }
    ask("/edge?route=$route&to=404")
    val n = dials(route)
    repeat(3) { assertEquals(NodeLinkError.NOT_SENT, code { get(id, "a") }) }
    assertEquals("it waits before the next try", n + 1, dials(route))
    repeat(3) { tunnelMs += 61_000; assertEquals(NodeLinkError.NOT_SENT, code { get(id, "a") }) }
    tunnelMs += 3_600_000
    assertEquals(NodeLinkError.ADDRESS, code { get(id, "a") })
    assertEquals("four strangers, then nobody gets it", n + 4, dials(route))
    // A person asks again, with the hostname alone: the route is the one it had.
    assertEquals(NodeLinkError.NOT_SENT, code { link.move(id, CLOUDFLARE, edge.getString("host"), null) })
    assertEquals(n + 5, dials(route))
  }

  // ── terminals ─────────────────────────────────────────────────────────────

  /** One open stream, and what was taken from it. */
  private inner class Stream(id: String, term: String, private val by: NodeLink = link) {
    val events = ArrayList<TerminalEvent>()
    private val rung = Semaphore(0)
    val number = by.openTerminal(id, "/node/term/$term?replay=1") { rung.release() }

    fun take() { events += by.takeTerminal(number) }
    fun until(what: String, done: () -> Boolean) {
      val end = System.nanoTime() + 5_000_000_000
      while (!done()) {
        assertTrue("$what: ${said()}", rung.tryAcquire(end - System.nanoTime(), TimeUnit.NANOSECONDS))
        take()
      }
    }
    fun live() = apply { until("live") { "live" in said() } }
    fun ended(): TerminalEvent { until("an end") { events.lastOrNull() is TerminalEvent.Ended }; return events.last() }
    fun send(text: String) = by.sendTerminal(number, text.toByteArray())
    fun output() = events.filterIsInstance<TerminalEvent.Output>().map { String(it.bytes, Charsets.ISO_8859_1) }
    fun said() = events.map {
      when (it) {
        is TerminalEvent.Opened -> "opened"
        is TerminalEvent.Output -> "output"
        is TerminalEvent.Control -> JSONObject(it.text).getString("type")
        is TerminalEvent.Closed -> "closed ${it.code} ${it.reason}"
        is TerminalEvent.Refused -> "refused ${it.reply.status}"
        is TerminalEvent.Failed -> "failed ${it.error.code}"
        is TerminalEvent.Dropped -> "dropped"
      }
    }
    /** Nothing more comes, and nothing goes. */
    fun silent() {
      val n = events.size
      Thread.sleep(200)
      take()
      assertEquals(n, events.size)
      assertFalse(send("\u0000late"))
    }
  }

  private fun term(name: String) = where!!.getJSONObject("terminals").getString(name)
  private fun frames(of: String, name: String) =
    ask("/seen?of=$of").getJSONObject("frames").optJSONArray(term(name))?.toList().orEmpty().map { it as List<*> }

  private fun aTerminal(id: String) {
    val one = Stream(id, term("echo")).live()
    assertEquals(listOf("opened", "replay", "output", "live"), one.said())
    assertEquals(listOf("kept \u0000\u00ff"), one.output())
    val two = Stream(id, term("echo")).live()
    assertNotEquals(one.number, two.number)
    val before = frames("album", "echo").size
    val long = "\u0000" + "k".repeat(100_000)
    assertTrue(one.send("\u0000ls\r") && one.send("\u0001{}") && one.send(long))
    one.until("the echo") { one.output().size == 4 }
    assertEquals("whole and in order", listOf("\u0000ls\r", "\u0001{}", long), one.output().drop(1))
    val sent = frames("album", "echo").drop(before)
    assertEquals("each one final, masked and binary", List(3) { listOf(0x82, true) }, sent.map { it.take(2) })

    link.closeTerminal(one.number)
    one.silent()
    val left = System.nanoTime() + 2_000_000_000
    while (frames("album", "echo").last() != listOf(0x88, true, "03e8") && System.nanoTime() < left) Thread.sleep(20)
    assertEquals("it left with 1000", listOf(0x88, true, "03e8"), frames("album", "echo").last())
    assertTrue("and only it", two.send("\u0000still"))
    two.until("the echo") { two.output().last() == "\u0000still" }
    assertEquals("requests go on beside it", 200, get(id, "a").status)
    link.closeTerminal(two.number)
  }

  @Test fun aTerminalIsOneStreamDirectAndInTheTunnel() {
    val id = paired("album")
    aTerminal(id)
    link.move(id, CLOUDFLARE, address(route("album")), null)
    aTerminal(id)
    for (text in listOf("/node/term", "replay", "Sec-WebSocket-Version: 13\r\nX")) assertFalse(text, edgeReads(text))
  }

  @Test fun aTerminalEndsOnceAndSaysHow() {
    val id = paired("album")
    fun end(term: String) = Stream(id, term).run { ended(); silent(); assertEquals(1, events.count { it is TerminalEvent.Ended }); said() }
    assertEquals(listOf("opened", "replay", "output", "live", "output", "closed 4001 exited"), end(term("exits")))
    assertEquals(listOf("refused 403"), end(term("refused")))
    assertEquals("an answer that doesn't check", listOf("failed no_reply"), end(term("forged")))
    Stream(id, term("drops")).live().run { assertTrue(send("\u0000x")); ended(); assertEquals("dropped", said().last()); silent() }
    dialed.clear()
    for (bad in listOf("abc", "g".repeat(8), "a".repeat(33), "ABCDEF", "abcdef/../info", "abcdef?x=1&")) assertEquals(listOf("failed not_sent"), end(bad))
    assertEquals(NodeLinkError.NOT_SENT, code { Protocol.checkTerminal("/node/term/abcdef") })
    assertEquals(NodeLinkError.NOT_SENT, code { Protocol.checkTerminal("/node/api/terminals?replay=1") })
    assertEquals(listOf("failed not_paired"), Stream("nobody", term("echo")).run { ended(); said() })
    assertTrue("none of these left the phone", dialed.isEmpty())
    at["192.168.1.20"] = port("impostor")
    assertEquals(listOf("failed wrong_machine"), end(term("echo")))
    assertTrue(seen("impostor").isEmpty())
  }

  @Test fun aTerminalNobodyReadsOrAnswersDoesntPileUp() {
    val id = paired("album")
    val taken = Stream(id, term("flood"))
    taken.until("all of it") { taken.output().lastOrNull() == "end" }
    val all = taken.output().drop(1).dropLast(1)
    assertEquals("in order, message for message", (0 until 96).map { it.toChar().toString().repeat(32768) }, all)
    assertEquals("no output moved past a control", listOf("mark", "output"), taken.said().takeLast(2))
    link.closeTerminal(taken.number)

    val left = link.openTerminal(id, "/node/term/${term("flood")}?replay=1") {}
    Thread.sleep(1500)
    val got = link.takeTerminal(left)
    assertEquals("what waited went with it", 1, got.size)
    assertTrue(got[0] is TerminalEvent.Dropped)

    val stuck = Stream(id, term("stuck")).live()
    val block = "\u0000" + "y".repeat(65_535)
    val start = System.nanoTime()
    var n = 0
    while (n < 1000 && stuck.send(block)) { n++; Thread.sleep(1) }
    assertTrue("$n blocks", n in 16..500)
    link.closeTerminal(stuck.number)
    stuck.silent()
    assertTrue("never waited for the network", (System.nanoTime() - start) / 1_000_000 < 3000)
  }

  @Test fun aSilentDesktopIsADeadLink() {
    paired("album").let { id ->
      val quick = client(trusted = true, limits = Limits(read = 2_000, ping = 100, pong = 500))
      val alive = Stream(id, term("echo"), quick).live()
      assertEquals("dropped", Stream(id, term("mute"), quick).live().run { ended(); said().last() })
      Thread.sleep(700)
      assertTrue("one that answers stays", alive.send("\u0000x"))
      assertTrue(frames("album", "echo").any { it[0] == 0x89 })
      quick.closeTerminal(alive.number)
    }
  }

  @Test fun terminalsEndWithTheirDesktopAndTheScreen() {
    val id = paired("album")
    fun ends(why: () -> Unit) = Stream(id, term("echo")).live().run { why(); ended(); assertEquals("dropped", said().last()); silent() }
    ends { link.disconnect(id) }
    at["100.64.0.9"] = port("album")
    ends { link.move(id, TAILSCALE, "100.64.0.9", null) }
    ends { link.onScreen(false) }
    assertEquals(listOf("failed not_sent"), Stream(id, term("echo")).run { ended(); said() })
    link.onScreen(true)
    // Before it is even connected.
    val early = Stream(id, term("echo"))
    link.disconnect()
    assertTrue(early.run { ended(); said().last() } in listOf("failed not_sent", "dropped"))
    early.silent()
    val many = List(4) { Stream(id, term("echo")).live() }
    assertEquals(listOf("failed not_sent"), Stream(id, term("echo")).run { ended(); said() })
    assertTrue(many.all { it.send("\u0000x") })
    link.forget(id)
    many.forEach { it.ended(); it.silent() }
    assertEquals(listOf("failed not_paired"), Stream(id, term("echo")).run { ended(); said() })
  }

  /** node_peer's own upgrade, frames and access checks. The terminal behind them is a pretend one. */
  private fun realTerminal(id: String, me: String) {
    val s = Stream(id, "abc123").live()
    assertEquals(listOf("opened", "replay", "output", "live"), s.said())
    assertTrue(s.send("\u0001{\"type\":\"resize\",\"cols\":50,\"rows\":20}") && s.send("\u0000ls\r"))
    s.until("the echo") { s.output().size == 2 }
    assertEquals(listOf("kept", "echo:ls\r"), s.output())
    assertEquals("[[\"abc123\",50,20]]", ask("/do?code=" + URLEncoder.encode("[term.sizes.pop()]", "UTF-8")).getJSONArray("got").toString())
    ask("/do?code=" + URLEncoder.encode("(node_trust.set_peer_access('$me', level='run'), node_peer.recheck())", "UTF-8"))
    s.ended()
    assertEquals("cut when its access changed", "dropped", s.said().last())
    assertEquals(listOf("refused 403"), Stream(id, "abc123").run { ended(); said() })
    ask("/do?code=" + URLEncoder.encode("node_trust.set_peer_access('$me', level='admin')", "UTF-8"))
    val gone = Stream(id, "abcdef").run { ended(); said() }
    assertEquals("closed 4004 no such terminal", gone.last())
    val exits = Stream(id, "abc123").live()
    ask("/do?code=term.exit()")
    exits.ended()
    assertEquals("closed 4001 exited", exits.said().last())
  }

  @Test fun tunnelAddresses() {
    val route = "a".repeat(43)
    val e = Endpoint.parse(CLOUDFLARE, " https://Nodes.Example.test/node/cf#$route ", null)
    assertEquals(listOf("nodes.example.test", 443, route), listOf(e.host, e.port, e.route))
    assertEquals(route, Endpoint.parse(CLOUDFLARE, "other.example.test", null, route).route)
    for (a in listOf("nodes.example.test", "http://nodes.example.test/node/cf#$route", "https://nodes.example.test/node/cf#${route}a",
      "https://nodes.example.test:8443/node/cf#$route", "https://u@nodes.example.test/node/cf#$route", "https://192.168.1.2/node/cf#$route",
      "https://nodes.example.test/x#$route", "https://localhost/node/cf#$route", "https://nodes.example.test/node/cf#", "")) {
      assertEquals(a, NodeLinkError.ADDRESS, code { Endpoint.parse(CLOUDFLARE, a, null) })
    }
  }

  /** What the desktop's code makes of invented inputs: contract/vectors.json. */
  @Test fun theContractsVectors() {
    val v = where?.optJSONObject("vectors")
    assumeTrue("no contract/vectors.json", v != null)
    val p = v!!.getJSONObject("pairing")
    for (role in listOf("node", "device")) {
      val ours = Protocol.proof(Protocol.normalizeCode(p.getString("code")), role, p.getString("fingerprint"), p.getString("nonce_client"), p.getString("nonce_node"))
      assertEquals(p.getString("proof_$role"), ours)
    }
    val all = v.getJSONArray("signatures")
    assertTrue(all.length() > 0)
    for (i in 0 until all.length()) all.getJSONObject(i).run {
      Protocol.checkRequest(getString("method"), getString("path"))
      val body = getString("body").toByteArray()
      assertEquals(getString("body_sha256"), Protocol.sha256(body))
      assertEquals(getString("signature"), Protocol.signature(getString("secret"), getString("method"), getString("path"), getString("ts"), getString("nonce"), body))
    }
  }

  /** The desktop's own node port (run.sh --source): the same client, the code it has to agree with. */
  @Test fun theRealNodePort() {
    val real = where?.optJSONObject("real")
    assumeTrue("no --source", real != null)
    at["192.168.1.30"] = real!!.getInt("port")
    at["100.64.0.30"] = real.getInt("tailscale")
    fun run(python: String) = ask("/do?code=" + URLEncoder.encode(python, "UTF-8")).get("got")

    val invite = ask("/invite?network=lan")
    // Nobody comes in over Tailscale yet, so it hangs up before TLS.
    assertEquals(NodeLinkError.NOT_SENT, code { link.pair(TAILSCALE, "100.64.0.30", null, invite.getString("code")) })
    val id = link.pair(LAN, "192.168.1.30", null, invite.getString("code").lowercase())["id"] as String
    assertEquals(real.getString("id"), id)
    val me = JSONObject(vault.text!!).getString("deviceId")
    val r = json(link.request(id, "POST", "/node/api/run?x=1", """{"a":"✓"}"""))
    assertEquals("/local/run?x=1", r.getString("path"))
    assertEquals(me, r.getString("via"))
    assertEquals(9 + 2, r.getInt("size"))
    assertEquals(NodeLinkError.CLOSED, code { link.pair(LAN, "192.168.1.30", null, invite.getString("code")) })

    picture(id)
    realTerminal(id, me)

    // Not let in on the other network until the desktop says so, and then only there. An open
    // code for a network opens that door, so the desktop answers and says why.
    ask("/invite?network=tailscale")
    assertEquals(NodeLinkError.CLOSED, code { link.move(id, TAILSCALE, "100.64.0.30", null) })
    run("node_trust.set_peer_access('$me', 'tailscale')")
    ask("/invite?network=lan")
    assertEquals("network", json(get(id, "state")).getString("why"))
    link.move(id, TAILSCALE, "100.64.0.30", null)
    assertEquals(200, get(id, "state").status)

    // Through its real Cloudflare entrance, behind the stand-in edge.
    val far = ask("/invite?network=cloudflare")
    assertEquals(id, link.pair(CLOUDFLARE, far.getString("address"), null, far.getString("code"))["id"])
    val large = json(link.request(id, "POST", "/node/api/run", "\"${"y".repeat(1_000_000)}\""))
    assertEquals(1_000_002, large.getInt("size"))
    link.move(id, CLOUDFLARE, edge.getString("host"), null)
    assertEquals(200, get(id, "state").status)
    picture(id)
    realTerminal(id, me)
    val another = run("allow('$me')") as String
    link.disconnect()
    assertEquals("its old route has ended", NodeLinkError.NOT_SENT, code { get(id, "state") })
    link.move(id, CLOUDFLARE, another, null)
    assertEquals(200, get(id, "state").status)
    run("node_trust.set_peer_access('$me', 'tailscale')")
    link.move(id, TAILSCALE, "100.64.0.30", null)

    skewMs = 600_000
    assertEquals("clock", json(get(id, "state")).getString("why"))
    skewMs = 0
    run("node_trust.remove_peer('$me')")
    link.disconnect()
    assertTrue(code { if (json(get(id, "state")).getString("why") == "unpaired") fail(NodeLinkError.CLOSED, "") }
      in listOf(NodeLinkError.CLOSED, NodeLinkError.NOT_SENT))
  }
}

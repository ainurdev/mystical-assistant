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

  private fun client(trusted: Boolean): NodeLink {
    val tunnel by lazy { CloudflareDialer(edgeClient(trusted)) { System.nanoTime() / 1_000_000 + tunnelMs } }
    val dialer = object : Dialer {
      override fun dial(to: Endpoint, timeoutMs: Int): ByteLink {
        synchronized(dialed) { dialed += to.host }
        return if (to.network == CLOUDFLARE) tunnel.dial(to, timeoutMs)
        else TcpLink.open(InetSocketAddress("127.0.0.1", at[to.host] ?: 1), timeoutMs)
      }
      override fun askedFor(to: Endpoint) { if (to.network == CLOUDFLARE) tunnel.askedFor(to) }
    }
    return NodeLink(vault, "Test phone", dialer, Limits(read = 2_000), { System.currentTimeMillis() + skewMs })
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

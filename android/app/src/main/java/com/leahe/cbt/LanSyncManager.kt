package com.leahe.cbt

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import java.io.OutputStreamWriter
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

data class LanPeerInfo(
    val device_id: String,
    val device_name: String,
    val url: String,
    val last_seen: String,
)

object LanPeerSyncClient {

    fun syncWithPeer(
        store: LeaheStore,
        peerUrlRaw: String,
        token: String? = null,
    ): Map<String, Any?> {
        val peerUrl = peerUrlRaw.trim().trimEnd('/')
        if (peerUrl.isEmpty()) {
            return linkedMapOf("status" to "error", "error" to "Peer URL is required")
        }
        val normalizedUrl = if (peerUrl.startsWith("http://") || peerUrl.startsWith("https://")) {
            peerUrl
        } else {
            "http://$peerUrl"
        }

        // 1. Fetch peer manifest
        val manifestResp = httpJson("GET", "$normalizedUrl/api/sync/v1/manifest", null, token)
        @Suppress("UNCHECKED_CAST")
        val peerRecordsRaw = (manifestResp["records"] as? Map<String, Map<String, Any?>>) ?: emptyMap()
        val peerManifest = LinkedHashMap<String, SyncManifestEntry>()
        for ((key, info) in peerRecordsRaw) {
            peerManifest[key] = SyncManifestEntry(
                updated_at = TimeUtils.normalizeUtcTimestamp(JsonHelpers.asString(info["updated_at"])),
                device_id = JsonHelpers.asString(info["device_id"]) ?: "",
                deleted = JsonHelpers.asBool(info["deleted"]) ?: false,
            )
        }

        val localManifest = store.getSyncManifest()
        val keysToPull = mutableListOf<String>()
        val keysToPush = mutableListOf<String>()

        for ((key, peerEntry) in peerManifest) {
            val localEntry = localManifest[key]
            if (localEntry == null) {
                keysToPull.add(key)
            } else {
                val cmp = PortableStore.compareLww(
                    peerEntry.updated_at,
                    peerEntry.device_id,
                    localEntry.updated_at,
                    localEntry.device_id,
                )
                if (cmp > 0) {
                    keysToPull.add(key)
                } else if (cmp < 0) {
                    keysToPush.add(key)
                }
            }
        }
        for (key in localManifest.keys) {
            if (!peerManifest.containsKey(key)) {
                keysToPush.add(key)
            }
        }

        var pulledCount = 0
        var conflictsResolved = 0
        if (keysToPull.isNotEmpty()) {
            val pullResp = httpJson(
                "POST",
                "$normalizedUrl/api/sync/v1/pull",
                linkedMapOf("keys" to keysToPull),
                token,
            )
            @Suppress("UNCHECKED_CAST")
            val pulledList = (pullResp["records"] as? List<Map<String, Any?>>) ?: emptyList()
            val envelopes = pulledList.mapNotNull { PortableStore.parseEnvelope(LeaheJson.gson.toJson(it)) }
            val applyStats = PortableStore.applySyncEnvelopes(store, envelopes)
            pulledCount = (applyStats["imported"] ?: 0) + (applyStats["updated"] ?: 0) + (applyStats["tombstones_applied"] ?: 0)
            conflictsResolved += (applyStats["updated"] ?: 0)
        }

        var pushedCount = 0
        if (keysToPush.isNotEmpty()) {
            val allLocal = store.exportSyncRecords(includeDeleted = true)
            val pushKeySet = keysToPush.toSet()
            val envelopesToSend = allLocal
                .filter { pushKeySet.contains("${it.entity_type}:${it.uuid}") }
                .map { LeaheJson.envelopeToMap(it) }
            if (envelopesToSend.isNotEmpty()) {
                val pushResp = httpJson(
                    "POST",
                    "$normalizedUrl/api/sync/v1/push",
                    linkedMapOf(
                        "device_id" to store.getDeviceId(),
                        "records" to envelopesToSend,
                    ),
                    token,
                )
                pushedCount = JsonHelpers.asInt(pushResp["accepted"]) ?: envelopesToSend.size
                conflictsResolved += JsonHelpers.asInt(pushResp["conflicts_resolved"]) ?: 0
            }
        }

        val cfg = store.getSyncConfig()
        cfg.last_sync.lan = TimeUtils.utcNowIso()
        if (!cfg.lan.peers.contains(normalizedUrl)) {
            cfg.lan.peers = (cfg.lan.peers + normalizedUrl).distinct()
        }
        store.saveSyncConfig(cfg)

        return linkedMapOf(
            "status" to "synced",
            "pulled" to pulledCount,
            "pushed" to pushedCount,
            "conflicts_resolved" to conflictsResolved,
        )
    }

    private fun httpJson(
        method: String,
        urlStr: String,
        body: Map<String, Any?>?,
        token: String?,
    ): Map<String, Any?> {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 8000
            readTimeout = 15000
            setRequestProperty("Accept", "application/json")
            if (!token.isNullOrBlank()) {
                setRequestProperty("X-Leahe-Sync-Token", token)
            }
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
        }
        if (body != null) {
            OutputStreamWriter(conn.outputStream, StandardCharsets.UTF_8).use { writer ->
                writer.write(LeaheJson.gson.toJson(body))
            }
        }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() } ?: "{}"
        if (code !in 200..299) {
            throw IllegalStateException("LAN peer HTTP $code: $text")
        }
        return LeaheJson.gson.fromJson(text, LeaheJson.mapType) ?: emptyMap()
    }
}

class LanSyncManager(
    private val context: Context?,
    private val store: LeaheStore,
    private val catalogProvider: CatalogProvider,
    private val assetProvider: AssetProvider,
) {
    companion object {
        const val SERVICE_TYPE = "_leahe-sync._tcp."
        const val UDP_DISCOVERY_PORT = 14202
    }

    private var lanServer: LocalApiServer? = null
    private var multicastLock: WifiManager.MulticastLock? = null
    private var nsdManager: NsdManager? = null
    private var registrationListener: NsdManager.RegistrationListener? = null
    private var discoveryListener: NsdManager.DiscoveryListener? = null
    private var scheduler: ScheduledExecutorService? = null
    private var udpSocket: DatagramSocket? = null
    private val running = AtomicBoolean(false)
    private val discoveredPeers = ConcurrentHashMap<String, LanPeerInfo>()

    @Synchronized
    fun startLanServer(port: Int = 14201, token: String = ""): Map<String, Any?> {
        stopLanServer()

        val cfg = store.getSyncConfig()
        cfg.lan.enabled = true
        cfg.lan.port = port
        if (token.isNotBlank()) cfg.lan.token = token
        store.saveSyncConfig(cfg)

        val server = LocalApiServer(
            store = store,
            catalogProvider = catalogProvider,
            assetProvider = assetProvider,
            host = "0.0.0.0",
            requestedPort = port,
            lanMode = true,
            lanTokenProvider = { store.getSyncConfig().lan.token },
            lanSyncManager = this,
        )
        server.start()
        lanServer = server
        val actualPort = server.port
        running.set(true)

        startDiscoveryAndBeacon(actualPort)
        return getStatus()
    }

    @Synchronized
    fun stopLanServer(): Map<String, Any?> {
        running.set(false)
        try {
            scheduler?.shutdownNow()
        } catch (_: Exception) {
        }
        scheduler = null

        try {
            udpSocket?.close()
        } catch (_: Exception) {
        }
        udpSocket = null

        try {
            lanServer?.stop()
        } catch (_: Exception) {
        }
        lanServer = null

        if (context != null) {
            try {
                registrationListener?.let { nsdManager?.unregisterService(it) }
            } catch (_: Exception) {
            }
            try {
                discoveryListener?.let { nsdManager?.stopServiceDiscovery(it) }
            } catch (_: Exception) {
            }
            try {
                if (multicastLock?.isHeld == true) {
                    multicastLock?.release()
                }
            } catch (_: Exception) {
            }
        }
        registrationListener = null
        discoveryListener = null
        multicastLock = null

        val cfg = store.getSyncConfig()
        cfg.lan.enabled = false
        store.saveSyncConfig(cfg)
        return getStatus()
    }

    fun getStatus(): Map<String, Any?> {
        val cfg = store.getSyncConfig()
        val srv = lanServer
        val isRunning = running.get() && srv != null
        return linkedMapOf(
            "running" to isRunning,
            "host" to getLocalIpAddress(),
            "port" to (srv?.port ?: cfg.lan.port),
            "device_id" to store.getDeviceId(),
            "device_name" to store.getDeviceName(),
            "auth_required" to cfg.lan.token.isNotBlank(),
        )
    }

    fun getPeers(): List<Map<String, Any?>> {
        val out = mutableListOf<Map<String, Any?>>()
        val seenUrls = mutableSetOf<String>()
        for (p in discoveredPeers.values) {
            seenUrls.add(p.url)
            out.add(
                linkedMapOf(
                    "device_id" to p.device_id,
                    "device_name" to p.device_name,
                    "url" to p.url,
                    "last_seen" to p.last_seen,
                ),
            )
        }
        for (savedUrl in store.getSyncConfig().lan.peers) {
            if (!seenUrls.contains(savedUrl)) {
                out.add(
                    linkedMapOf(
                        "device_id" to "",
                        "device_name" to savedUrl,
                        "url" to savedUrl,
                        "last_seen" to "",
                    ),
                )
            }
        }
        return out
    }

    fun syncWithPeer(peerUrl: String, token: String? = null): Map<String, Any?> {
        val effectiveToken = token?.takeIf { it.isNotBlank() } ?: store.getSyncConfig().lan.token
        return LanPeerSyncClient.syncWithPeer(store, peerUrl, effectiveToken)
    }

    private fun startDiscoveryAndBeacon(actualPort: Int) {
        if (context != null) {
            try {
                val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                val lock = wifi?.createMulticastLock("leahe-lan-sync")
                lock?.setReferenceCounted(false)
                lock?.acquire()
                multicastLock = lock
            } catch (_: Exception) {
            }

            try {
                val nsd = context.getSystemService(Context.NSD_SERVICE) as? NsdManager
                nsdManager = nsd
                if (nsd != null) {
                    val regInfo = NsdServiceInfo().apply {
                        serviceName = "leahe-${store.getDeviceId().take(8)}"
                        serviceType = SERVICE_TYPE
                        port = actualPort
                    }
                    val regListener = object : NsdManager.RegistrationListener {
                        override fun onServiceRegistered(info: NsdServiceInfo) {}
                        override fun onRegistrationFailed(info: NsdServiceInfo, err: Int) {}
                        override fun onServiceUnregistered(info: NsdServiceInfo) {}
                        override fun onUnregistrationFailed(info: NsdServiceInfo, err: Int) {}
                    }
                    registrationListener = regListener
                    nsd.registerService(regInfo, NsdManager.PROTOCOL_DNS_SD, regListener)

                    val discListener = object : NsdManager.DiscoveryListener {
                        override fun onDiscoveryStarted(regType: String) {}
                        override fun onServiceFound(serviceInfo: NsdServiceInfo) {
                            if (serviceInfo.serviceType == SERVICE_TYPE && !serviceInfo.serviceName.contains(store.getDeviceId().take(8))) {
                                @Suppress("DEPRECATION")
                                nsd.resolveService(
                                    serviceInfo,
                                    object : NsdManager.ResolveListener {
                                        override fun onResolveFailed(si: NsdServiceInfo, errorCode: Int) {}
                                        override fun onServiceResolved(si: NsdServiceInfo) {
                                            @Suppress("DEPRECATION")
                                            val hostAddr = si.host?.hostAddress ?: return
                                            val url = "http://$hostAddr:${si.port}"
                                            discoveredPeers[si.serviceName] = LanPeerInfo(
                                                device_id = si.serviceName,
                                                device_name = si.serviceName,
                                                url = url,
                                                last_seen = TimeUtils.utcNowIso(),
                                            )
                                        }
                                    },
                                )
                            }
                        }
                        override fun onServiceLost(serviceInfo: NsdServiceInfo) {
                            discoveredPeers.remove(serviceInfo.serviceName)
                        }
                        override fun onDiscoveryStopped(serviceType: String) {}
                        override fun onStartDiscoveryFailed(serviceType: String, errorCode: Int) {}
                        override fun onStopDiscoveryFailed(serviceType: String, errorCode: Int) {}
                    }
                    discoveryListener = discListener
                    nsd.discoverServices(SERVICE_TYPE, NsdManager.PROTOCOL_DNS_SD, discListener)
                }
            } catch (_: Exception) {
            }
        }

        // Start UDP broadcast beacon & listener
        val sched = Executors.newScheduledThreadPool(2)
        scheduler = sched
        sched.scheduleAtFixedRate({
            if (!running.get()) return@scheduleAtFixedRate
            try {
                val announcement = LeaheJson.gson.toJson(
                    linkedMapOf(
                        "app" to "leahe",
                        "device_id" to store.getDeviceId(),
                        "device_name" to store.getDeviceName(),
                        "port" to actualPort,
                        "protocol" to 1,
                    ),
                ).toByteArray(StandardCharsets.UTF_8)
                DatagramSocket().use { sock ->
                    sock.broadcast = true
                    val pkt = DatagramPacket(
                        announcement,
                        announcement.size,
                        InetAddress.getByName("255.255.255.255"),
                        UDP_DISCOVERY_PORT,
                    )
                    sock.send(pkt)
                }
            } catch (_: Exception) {
            }
        }, 0, 5, TimeUnit.SECONDS)

        sched.submit {
            try {
                val sock = DatagramSocket(null).apply {
                    reuseAddress = true
                    soTimeout = 2000
                    bind(InetSocketAddress(UDP_DISCOVERY_PORT))
                }
                udpSocket = sock
                val buf = ByteArray(2048)
                val selfId = store.getDeviceId()
                while (running.get() && !sock.isClosed) {
                    try {
                        val pkt = DatagramPacket(buf, buf.size)
                        sock.receive(pkt)
                        val msg = String(pkt.data, pkt.offset, pkt.length, StandardCharsets.UTF_8)
                        val map: Map<String, Any?> = LeaheJson.gson.fromJson(msg, LeaheJson.mapType) ?: continue
                        if (JsonHelpers.asString(map["app"]) != "leahe") continue
                        val peerDevId = JsonHelpers.asString(map["device_id"]) ?: continue
                        if (peerDevId == selfId) continue
                        val peerPort = JsonHelpers.asInt(map["port"]) ?: continue
                        val peerName = JsonHelpers.asString(map["device_name"]) ?: peerDevId
                        val senderIp = pkt.address?.hostAddress ?: continue
                        val url = "http://$senderIp:$peerPort"
                        discoveredPeers[peerDevId] = LanPeerInfo(
                            device_id = peerDevId,
                            device_name = peerName,
                            url = url,
                            last_seen = TimeUtils.utcNowIso(),
                        )
                    } catch (_: Exception) {
                    }
                }
            } catch (_: Exception) {
            }
        }
    }

    private fun getLocalIpAddress(): String {
        return try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return "127.0.0.1"
            for (intf in interfaces) {
                if (intf.isLoopback || !intf.isUp) continue
                for (addr in intf.inetAddresses) {
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        return addr.hostAddress ?: "127.0.0.1"
                    }
                }
            }
            "127.0.0.1"
        } catch (_: Exception) {
            "127.0.0.1"
        }
    }
}

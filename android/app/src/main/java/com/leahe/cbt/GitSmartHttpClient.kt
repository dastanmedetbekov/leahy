package com.leahe.cbt

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.time.Instant
import java.util.Base64
import java.util.zip.Deflater
import java.util.zip.Inflater

class GitSyncException(message: String, val isNonFastForward: Boolean = false) : Exception(message)

data class GitSyncResult(
    val status: String,
    val exported: Int = 0,
    val imported: Int = 0,
    val conflicts_resolved: Int = 0,
    val pushed: Boolean = false,
    val commit: String? = null,
    val error: String? = null,
    val local_only: Boolean = false,
) {
    fun toApiMap(): Map<String, Any?> {
        val m = linkedMapOf<String, Any?>(
            "status" to status,
            "exported" to exported,
            "imported" to imported,
            "conflicts_resolved" to conflicts_resolved,
            "pushed" to pushed,
            "commit" to commit,
        )
        if (error != null) m["error"] = error
        if (local_only) m["local_only"] = true
        return m
    }
}

class GitSmartHttpClient {
    companion object {
        const val ZERO_SHA1 = "0000000000000000000000000000000000000000"
        private const val OBJ_COMMIT = 1
        private const val OBJ_TREE = 2
        private const val OBJ_BLOB = 3
        private const val OBJ_TAG = 4
        private const val OBJ_OFS_DELTA = 6
        private const val OBJ_REF_DELTA = 7
    }

    data class GitObject(
        val type: String, // "commit", "tree", "blob", "tag"
        val data: ByteArray,
        val sha1: String,
    )

    private data class PktItem(val isFlush: Boolean, val data: ByteArray)

    private data class RefDiscovery(
        val refs: Map<String, String>,
        val capabilities: Set<String>,
    )

    private data class PendingDelta(
        val startOffset: Long,
        val baseOffset: Long?,
        val baseSha1: String?,
        val delta: ByteArray,
    )

    private sealed class TreeNode {
        class Blob(val mode: String, val sha1: String, val data: ByteArray?) : TreeNode()
        class Dir(val children: LinkedHashMap<String, TreeNode> = LinkedHashMap()) : TreeNode()
    }

    fun sync(
        store: LeaheStore,
        repoDir: File,
        remoteUrl: String?,
        branch: String = "main",
        username: String = "",
        token: String = "",
        authorName: String = "",
        authorEmail: String = "",
        localOnly: Boolean = false,
        notesDir: File? = null,
    ): GitSyncResult {
        val cleanBranch = branch.trim().ifBlank { "main" }
        val cleanRemote = remoteUrl?.trim()?.trimEnd('/') ?: ""

        if (cleanRemote.isEmpty()) {
            if (localOnly) {
                val res = PortableStore.reconcileDirectory(store, repoDir, notesDir)
                val cfg = store.getSyncConfig()
                cfg.last_sync.git = TimeUtils.utcNowIso()
                store.saveSyncConfig(cfg)
                return GitSyncResult(
                    status = "synced",
                    exported = res.exported,
                    imported = res.imported + res.updated + res.tombstones_applied,
                    conflicts_resolved = res.conflicts_resolved,
                    pushed = false,
                    commit = null,
                    local_only = true,
                )
            }
            return GitSyncResult(
                status = "error",
                pushed = false,
                error = "Remote URL is required for remote Git push/pull on Android",
            )
        }

        // Retry once automatically on concurrent non-fast-forward rejection
        var attempt = 0
        while (true) {
            attempt++
            try {
                return performRemoteSyncOnce(
                    store = store,
                    repoDir = repoDir,
                    remoteUrl = cleanRemote,
                    branch = cleanBranch,
                    username = username.trim(),
                    token = token.trim(),
                    authorName = authorName.trim(),
                    authorEmail = authorEmail.trim(),
                    notesDir = notesDir,
                )
            } catch (e: GitSyncException) {
                if (e.isNonFastForward && attempt < 2) {
                    continue
                }
                return GitSyncResult(
                    status = "error",
                    pushed = false,
                    error = e.message ?: "Git sync failed",
                )
            } catch (e: Exception) {
                return GitSyncResult(
                    status = "error",
                    pushed = false,
                    error = e.message ?: "Git sync failed",
                )
            }
        }
    }

    private fun performRemoteSyncOnce(
        store: LeaheStore,
        repoDir: File,
        remoteUrl: String,
        branch: String,
        username: String,
        token: String,
        authorName: String,
        authorEmail: String,
        notesDir: File?,
    ): GitSyncResult {
        val refName = "refs/heads/$branch"

        // 1. Discover upload-pack refs
        val discovery = discoverRefs(remoteUrl, "git-upload-pack", username, token)
        val remoteTipSha1 = discovery.refs[refName]?.takeIf { it != ZERO_SHA1 }

        val remoteObjects = HashMap<String, GitObject>()
        var rootTree = TreeNode.Dir()
        val remoteFiles = LinkedHashMap<String, ByteArray>()

        if (remoteTipSha1 != null) {
            val packBytes = fetchPack(remoteUrl, remoteTipSha1, discovery.capabilities, username, token)
            if (packBytes.isNotEmpty()) {
                val unpacked = parsePackfile(packBytes)
                remoteObjects.putAll(unpacked)
            }
            val tipCommit = remoteObjects[remoteTipSha1]
                ?: throw GitSyncException("Fetched pack missing tip commit $remoteTipSha1")
            val treeSha1 = parseCommitTreeSha1(tipCommit.data)
                ?: throw GitSyncException("Tip commit $remoteTipSha1 missing tree reference")
            rootTree = loadTreeNode(treeSha1, remoteObjects)
            collectSyncFiles(rootTree, "", remoteFiles)
        }

        // 2. Materialize remote records/ & notes/ into repoDir and reconcile via LWW
        PortableStore.ensureSyncDirs(repoDir)
        var importedCount = 0
        var conflictsResolved = 0

        // Parse remote records via LWW against local store
        val remoteEnvelopes = LinkedHashMap<String, SyncEnvelope>()
        for ((path, bytes) in remoteFiles) {
            if (path.startsWith("records/") && path.endsWith(".json")) {
                val env = PortableStore.parseEnvelope(bytes.toString(StandardCharsets.UTF_8)) ?: continue
                val key = "${env.entity_type}:${env.uuid}"
                val prev = remoteEnvelopes[key]
                if (prev == null || PortableStore.isBetterEnvelope(env, prev)) {
                    remoteEnvelopes[key] = env
                }
            }
        }

        val localBefore = store.exportSyncRecords(includeDeleted = true).associateBy { "${it.entity_type}:${it.uuid}" }
        val toApply = mutableListOf<SyncEnvelope>()
        for ((key, rEnv) in remoteEnvelopes) {
            val lEnv = localBefore[key]
            if (lEnv == null) {
                toApply.add(rEnv)
            } else {
                val cmp = PortableStore.compareLww(rEnv.updated_at, rEnv.device_id, lEnv.updated_at, lEnv.device_id)
                if (cmp > 0) {
                    toApply.add(rEnv)
                    conflictsResolved++
                }
            }
        }
        if (toApply.isNotEmpty()) {
            val stats = PortableStore.applySyncEnvelopes(store, toApply)
            importedCount += (stats["imported"] ?: 0) + (stats["updated"] ?: 0) + (stats["tombstones_applied"] ?: 0)
        }

        // Reconcile local repoDir as well (also handles notes)
        val localRes = PortableStore.reconcileDirectory(store, repoDir, notesDir)
        importedCount += localRes.imported + localRes.updated + localRes.tombstones_applied
        conflictsResolved += localRes.conflicts_resolved

        // 3. Build updated virtual root tree non-destructively (preserving unrelated files!)
        val finalRecords = store.exportSyncRecords(includeDeleted = true)
        var exportedCount = 0
        var treeChanged = remoteTipSha1 == null

        for (env in finalRecords) {
            val relPath = "records/${env.entity_type}/${env.uuid}.json"
            val canonicalBytes = PortableStore.toCanonicalJson(env).toByteArray(StandardCharsets.UTF_8)
            val existingRemoteBytes = remoteFiles[relPath]
            if (existingRemoteBytes == null || !existingRemoteBytes.contentEquals(canonicalBytes)) {
                setFileInTree(rootTree, relPath, canonicalBytes)
                exportedCount++
                treeChanged = true
            }
        }

        // Update notes/ in tree (add/update active entry notes, delete tombstoned note files)
        val activeEntries = store.getAllEntries(includeDeleted = false)
        val expectedNotePaths = HashSet<String>()
        for (entry in activeEntries) {
            val relNotePath = "notes/${PortableStore.noteFilename(entry, useUuid8 = true)}"
            expectedNotePaths.add(relNotePath)
            val noteBytes = PortableStore.entryToMarkdown(entry).toByteArray(StandardCharsets.UTF_8)
            val existingRemoteNote = remoteFiles[relNotePath]
            if (existingRemoteNote == null || !existingRemoteNote.contentEquals(noteBytes)) {
                setFileInTree(rootTree, relNotePath, noteBytes)
                treeChanged = true
            }
        }
        // Remove note files from tree that correspond to deleted entries
        val deletedUuids8 = store.getAllEntries(includeDeleted = true)
            .filter { it.deleted }
            .map { it.uuid.replace("-", "").take(8) }
            .toSet()
        for (existingPath in remoteFiles.keys) {
            if (existingPath.startsWith("notes/") && existingPath.endsWith(".md") && !expectedNotePaths.contains(existingPath)) {
                val shouldDelete = deletedUuids8.any { existingPath.contains("-$it.md") }
                if (shouldDelete) {
                    deleteFileInTree(rootTree, existingPath)
                    treeChanged = true
                }
            }
        }

        if (!treeChanged && remoteTipSha1 != null) {
            val cfg = store.getSyncConfig()
            cfg.last_sync.git = TimeUtils.utcNowIso()
            store.saveSyncConfig(cfg)
            return GitSyncResult(
                status = "synced",
                exported = 0,
                imported = importedCount,
                conflicts_resolved = conflictsResolved,
                pushed = false,
                commit = remoteTipSha1,
            )
        }

        // 4. Serialize modified tree & create commit + packfile
        val newObjects = LinkedHashMap<String, GitObject>()
        val newTreeSha1 = serializeTreeNode(rootTree, remoteObjects, newObjects)
        val commitObj = buildCommitObject(
            treeSha1 = newTreeSha1,
            parentSha1 = remoteTipSha1,
            deviceId = store.getDeviceId(),
            authorName = authorName,
            authorEmail = authorEmail,
        )
        newObjects[commitObj.sha1] = commitObj

        // 5. Discover receive-pack and verify head hasn't moved concurrently
        val receiveDiscovery = discoverRefs(remoteUrl, "git-receive-pack", username, token)
        val currentReceiveTip = receiveDiscovery.refs[refName] ?: ZERO_SHA1
        val expectedOld = remoteTipSha1 ?: ZERO_SHA1
        if (currentReceiveTip != expectedOld) {
            throw GitSyncException("Remote branch $branch advanced concurrently ($expectedOld -> $currentReceiveTip)", isNonFastForward = true)
        }

        val packToPush = buildPackfile(newObjects.values.toList())
        pushPack(
            remoteUrl = remoteUrl,
            refName = refName,
            oldSha1 = expectedOld,
            newSha1 = commitObj.sha1,
            packBytes = packToPush,
            capabilities = receiveDiscovery.capabilities,
            username = username,
            token = token,
        )

        val cfg = store.getSyncConfig()
        cfg.last_sync.git = TimeUtils.utcNowIso()
        store.saveSyncConfig(cfg)

        return GitSyncResult(
            status = "synced",
            exported = exportedCount,
            imported = importedCount,
            conflicts_resolved = conflictsResolved,
            pushed = true,
            commit = commitObj.sha1,
        )
    }

    // --- Smart HTTP Transport ---

    private fun openAuthConnection(
        urlStr: String,
        method: String,
        username: String,
        token: String,
    ): HttpURLConnection {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 15000
            readTimeout = 30000
            instanceFollowRedirects = true
        }
        if (username.isNotBlank() || token.isNotBlank()) {
            val user = username.ifBlank { "x-access-token" }
            val creds = Base64.getEncoder().encodeToString("$user:$token".toByteArray(StandardCharsets.UTF_8))
            conn.setRequestProperty("Authorization", "Basic $creds")
        }
        return conn
    }

    private fun discoverRefs(
        remoteUrl: String,
        service: String,
        username: String,
        token: String,
    ): RefDiscovery {
        val conn = openAuthConnection("$remoteUrl/info/refs?service=$service", "GET", username, token)
        conn.setRequestProperty("Accept", "application/x-$service-advertisement")
        val code = conn.responseCode
        val raw = readAllBytes(if (code in 200..299) conn.inputStream else conn.errorStream)
        if (code !in 200..299) {
            throw GitSyncException("Git discovery ($service) HTTP $code: ${raw.toString(StandardCharsets.UTF_8)}")
        }

        val pkts = parsePktStream(raw)
        val refs = LinkedHashMap<String, String>()
        val caps = LinkedHashSet<String>()
        for (pkt in pkts) {
            if (pkt.isFlush) continue
            val line = pkt.data.toString(StandardCharsets.UTF_8).trimEnd('\n', '\r')
            if (line.startsWith("# service=")) continue
            val nulIdx = line.indexOf('\u0000')
            val refPart = if (nulIdx >= 0) line.substring(0, nulIdx) else line
            if (nulIdx >= 0) {
                val capStr = line.substring(nulIdx + 1).trim()
                capStr.split(' ').filter { it.isNotBlank() }.forEach { caps.add(it) }
            }
            val spaceIdx = refPart.indexOf(' ')
            if (spaceIdx == 40) {
                val sha = refPart.substring(0, 40)
                val name = refPart.substring(41).trim()
                if (name != "capabilities^{}" && sha != ZERO_SHA1) {
                    refs[name] = sha
                }
            }
        }
        return RefDiscovery(refs, caps)
    }

    private fun fetchPack(
        remoteUrl: String,
        wantSha1: String,
        serverCaps: Set<String>,
        username: String,
        token: String,
    ): ByteArray {
        val reqCaps = mutableListOf<String>()
        val useSideBand64k = "side-band-64k" in serverCaps
        val useSideBand = !useSideBand64k && ("side-band" in serverCaps)
        if (useSideBand64k) reqCaps.add("side-band-64k") else if (useSideBand) reqCaps.add("side-band")
        if ("ofs-delta" in serverCaps) reqCaps.add("ofs-delta")
        reqCaps.add("agent=leahe/1.0")

        val reqBody = ByteArrayOutputStream()
        reqBody.write(pktLine("want $wantSha1 ${reqCaps.joinToString(" ")}\n"))
        reqBody.write(flushPkt())
        reqBody.write(pktLine("done\n"))

        val conn = openAuthConnection("$remoteUrl/git-upload-pack", "POST", username, token)
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/x-git-upload-pack-request")
        conn.setRequestProperty("Accept", "application/x-git-upload-pack-result")
        conn.outputStream.use { it.write(reqBody.toByteArray()) }

        val code = conn.responseCode
        val raw = readAllBytes(if (code in 200..299) conn.inputStream else conn.errorStream)
        if (code !in 200..299) {
            throw GitSyncException("git-upload-pack HTTP $code: ${raw.toString(StandardCharsets.UTF_8)}")
        }

        if (!useSideBand64k && !useSideBand) {
            val packIdx = indexOfMagic(raw, "PACK".toByteArray(StandardCharsets.US_ASCII))
            return if (packIdx >= 0) raw.copyOfRange(packIdx, raw.size) else ByteArray(0)
        }

        val packOut = ByteArrayOutputStream()
        val pkts = parsePktStream(raw)
        for (pkt in pkts) {
            if (pkt.isFlush || pkt.data.isEmpty()) continue
            val ch = pkt.data[0].toInt() and 0xFF
            if (pkt.data.size >= 3 && (ch !in 1..3)) {
                val txt = pkt.data.toString(StandardCharsets.UTF_8).trim()
                if (txt == "NAK" || txt.startsWith("ACK ")) continue
            }
            when (ch) {
                1 -> packOut.write(pkt.data, 1, pkt.data.size - 1)
                2 -> { /* progress */ }
                3 -> {
                    val errText = String(pkt.data, 1, pkt.data.size - 1, StandardCharsets.UTF_8).trim()
                    throw GitSyncException("Remote upload-pack error: $errText")
                }
                else -> {
                    val txt = pkt.data.toString(StandardCharsets.UTF_8).trim()
                    if (txt != "NAK" && !txt.startsWith("ACK ")) {
                        // Raw fallback
                    }
                }
            }
        }
        return packOut.toByteArray()
    }

    private fun pushPack(
        remoteUrl: String,
        refName: String,
        oldSha1: String,
        newSha1: String,
        packBytes: ByteArray,
        capabilities: Set<String>,
        username: String,
        token: String,
    ) {
        val reqCaps = mutableListOf<String>()
        if ("report-status" in capabilities || capabilities.isEmpty()) {
            reqCaps.add("report-status")
        }
        if ("ofs-delta" in capabilities) {
            reqCaps.add("ofs-delta")
        }
        reqCaps.add("agent=leahe/1.0")

        val reqBody = ByteArrayOutputStream()
        reqBody.write(pktLine("$oldSha1 $newSha1 $refName\u0000${reqCaps.joinToString(" ")}\n"))
        reqBody.write(flushPkt())
        reqBody.write(packBytes)

        val conn = openAuthConnection("$remoteUrl/git-receive-pack", "POST", username, token)
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/x-git-receive-pack-request")
        conn.setRequestProperty("Accept", "application/x-git-receive-pack-result")
        conn.outputStream.use { it.write(reqBody.toByteArray()) }

        val code = conn.responseCode
        val raw = readAllBytes(if (code in 200..299) conn.inputStream else conn.errorStream)
        if (code !in 200..299) {
            throw GitSyncException("git-receive-pack HTTP $code: ${raw.toString(StandardCharsets.UTF_8)}")
        }

        // Parse report-status
        val pkts = parsePktStream(raw)
        var unpackOk = false
        var refOk = false
        val errors = mutableListOf<String>()
        var nonFf = false

        for (pkt in pkts) {
            if (pkt.isFlush || pkt.data.isEmpty()) continue
            val payload = if (pkt.data[0].toInt() == 1) {
                String(pkt.data, 1, pkt.data.size - 1, StandardCharsets.UTF_8)
            } else if (pkt.data[0].toInt() == 3) {
                val e = String(pkt.data, 1, pkt.data.size - 1, StandardCharsets.UTF_8).trim()
                errors.add(e)
                continue
            } else {
                pkt.data.toString(StandardCharsets.UTF_8)
            }
            for (line in payload.lines()) {
                val trimmed = line.trim()
                if (trimmed.isEmpty()) continue
                when {
                    trimmed == "unpack ok" -> unpackOk = true
                    trimmed.startsWith("unpack ") -> errors.add(trimmed)
                    trimmed == "ok $refName" -> refOk = true
                    trimmed.startsWith("ng ") -> {
                        errors.add(trimmed)
                        if (trimmed.contains("non-fast-forward", ignoreCase = true) ||
                            trimmed.contains("fetch first", ignoreCase = true)
                        ) {
                            nonFf = true
                        }
                    }
                }
            }
        }

        if (errors.isNotEmpty() || (!unpackOk && pkts.isNotEmpty()) || (!refOk && pkts.isNotEmpty())) {
            throw GitSyncException(
                errors.joinToString("; ").ifEmpty { "Push rejected by remote" },
                isNonFastForward = nonFf,
            )
        }
    }

    // --- Packfile v2 Parser & Delta Reconstruction ---

    fun parsePackfile(pack: ByteArray): Map<String, GitObject> {
        if (pack.size < 32) throw GitSyncException("Packfile too short (${pack.size} bytes)")
        if (pack[0] != 'P'.code.toByte() || pack[1] != 'A'.code.toByte() ||
            pack[2] != 'C'.code.toByte() || pack[3] != 'K'.code.toByte()
        ) {
            throw GitSyncException("Invalid packfile magic")
        }
        val version = readInt32BE(pack, 4)
        if (version != 2) throw GitSyncException("Unsupported packfile version: $version")
        val numObjects = readInt32BE(pack, 8)

        val expectedChecksum = pack.copyOfRange(pack.size - 20, pack.size)
        val actualChecksum = sha1Bytes(pack, 0, pack.size - 20)
        if (!expectedChecksum.contentEquals(actualChecksum)) {
            throw GitSyncException("Packfile SHA-1 checksum mismatch")
        }

        val bySha1 = HashMap<String, GitObject>()
        val byOffset = HashMap<Long, GitObject>()
        val pending = mutableListOf<PendingDelta>()

        var pos = 12
        for (idx in 0 until numObjects) {
            val startOffset = pos.toLong()
            var b = pack[pos++].toInt() and 0xFF
            val typeCode = (b ushr 4) and 0x07
            var size = (b and 0x0F).toLong()
            var shift = 4
            while ((b and 0x80) != 0) {
                b = pack[pos++].toInt() and 0xFF
                size = size or ((b and 0x7F).toLong() shl shift)
                shift += 7
            }

            when (typeCode) {
                OBJ_COMMIT, OBJ_TREE, OBJ_BLOB, OBJ_TAG -> {
                    val (inflated, consumed) = inflateEntry(pack, pos, size.toInt())
                    pos += consumed
                    val typeStr = when (typeCode) {
                        OBJ_COMMIT -> "commit"
                        OBJ_TREE -> "tree"
                        OBJ_BLOB -> "blob"
                        else -> "tag"
                    }
                    val sha1 = computeObjectSha1(typeStr, inflated)
                    val obj = GitObject(typeStr, inflated, sha1)
                    bySha1[sha1] = obj
                    byOffset[startOffset] = obj
                }
                OBJ_OFS_DELTA -> {
                    var ob = pack[pos++].toInt() and 0xFF
                    var negOffset = (ob and 0x7F).toLong()
                    while ((ob and 0x80) != 0) {
                        ob = pack[pos++].toInt() and 0xFF
                        negOffset = ((negOffset + 1L) shl 7) or (ob and 0x7F).toLong()
                    }
                    val baseOffset = startOffset - negOffset
                    val (deltaBytes, consumed) = inflateEntry(pack, pos, size.toInt())
                    pos += consumed
                    pending.add(PendingDelta(startOffset, baseOffset, null, deltaBytes))
                }
                OBJ_REF_DELTA -> {
                    val baseSha1 = toHex(pack.copyOfRange(pos, pos + 20))
                    pos += 20
                    val (deltaBytes, consumed) = inflateEntry(pack, pos, size.toInt())
                    pos += consumed
                    pending.add(PendingDelta(startOffset, null, baseSha1, deltaBytes))
                }
                else -> throw GitSyncException("Unsupported pack object type: $typeCode")
            }
        }

        // Iteratively resolve all OFS_DELTA / REF_DELTA chains
        var remaining = pending.toMutableList()
        while (remaining.isNotEmpty()) {
            var progressed = false
            val nextRemaining = mutableListOf<PendingDelta>()
            for (d in remaining) {
                val base = if (d.baseOffset != null) byOffset[d.baseOffset] else bySha1[d.baseSha1]
                if (base == null) {
                    nextRemaining.add(d)
                    continue
                }
                val target = applyGitDelta(base.data, d.delta)
                val sha1 = computeObjectSha1(base.type, target)
                val obj = GitObject(base.type, target, sha1)
                bySha1[sha1] = obj
                byOffset[d.startOffset] = obj
                progressed = true
            }
            if (!progressed) {
                throw GitSyncException("Unresolved delta base in packfile (${nextRemaining.size} deltas remaining)")
            }
            remaining = nextRemaining
        }

        return bySha1
    }

    fun applyGitDelta(base: ByteArray, delta: ByteArray): ByteArray {
        var pos = 0

        fun readVarInt(): Int {
            var res = 0
            var shift = 0
            while (true) {
                val b = delta[pos++].toInt() and 0xFF
                res = res or ((b and 0x7F) shl shift)
                if ((b and 0x80) == 0) break
                shift += 7
            }
            return res
        }

        val baseSize = readVarInt()
        if (base.size != baseSize) {
            throw GitSyncException("Delta base size mismatch: expected $baseSize, got ${base.size}")
        }
        val targetSize = readVarInt()
        val out = ByteArrayOutputStream(targetSize)

        while (pos < delta.size) {
            val cmd = delta[pos++].toInt() and 0xFF
            if ((cmd and 0x80) != 0) {
                var cpOffset = 0
                var cpSize = 0
                if ((cmd and 0x01) != 0) cpOffset = cpOffset or (delta[pos++].toInt() and 0xFF)
                if ((cmd and 0x02) != 0) cpOffset = cpOffset or ((delta[pos++].toInt() and 0xFF) shl 8)
                if ((cmd and 0x04) != 0) cpOffset = cpOffset or ((delta[pos++].toInt() and 0xFF) shl 16)
                if ((cmd and 0x08) != 0) cpOffset = cpOffset or ((delta[pos++].toInt() and 0xFF) shl 24)
                if ((cmd and 0x10) != 0) cpSize = cpSize or (delta[pos++].toInt() and 0xFF)
                if ((cmd and 0x20) != 0) cpSize = cpSize or ((delta[pos++].toInt() and 0xFF) shl 8)
                if ((cmd and 0x40) != 0) cpSize = cpSize or ((delta[pos++].toInt() and 0xFF) shl 16)
                if (cpSize == 0) cpSize = 0x10000
                out.write(base, cpOffset, cpSize)
            } else if (cmd > 0) {
                out.write(delta, pos, cmd)
                pos += cmd
            } else {
                throw GitSyncException("Invalid zero delta opcode")
            }
        }

        val result = out.toByteArray()
        if (result.size != targetSize) {
            throw GitSyncException("Delta target size mismatch: expected $targetSize, got ${result.size}")
        }
        return result
    }

    private fun inflateEntry(pack: ByteArray, offset: Int, expectedSize: Int): Pair<ByteArray, Int> {
        val inflater = Inflater(false)
        try {
            inflater.setInput(pack, offset, pack.size - offset)
            val out = ByteArrayOutputStream(expectedSize.coerceAtLeast(64))
            val buf = ByteArray(4096)
            while (!inflater.finished()) {
                val count = inflater.inflate(buf)
                if (count == 0) {
                    if (inflater.needsInput() || inflater.needsDictionary()) {
                        throw GitSyncException("Truncated zlib stream in packfile at offset $offset")
                    }
                    break
                }
                out.write(buf, 0, count)
            }
            val consumed = inflater.bytesRead.toInt()
            val bytes = out.toByteArray()
            if (bytes.size != expectedSize) {
                throw GitSyncException("Inflated object size mismatch: expected $expectedSize, got ${bytes.size}")
            }
            return bytes to consumed
        } finally {
            inflater.end()
        }
    }

    fun buildPackfile(objects: List<GitObject>): ByteArray {
        val out = ByteArrayOutputStream()
        out.write("PACK".toByteArray(StandardCharsets.US_ASCII))
        writeInt32BE(out, 2)
        writeInt32BE(out, objects.size)

        for (obj in objects) {
            val typeCode = when (obj.type) {
                "commit" -> OBJ_COMMIT
                "tree" -> OBJ_TREE
                "blob" -> OBJ_BLOB
                "tag" -> OBJ_TAG
                else -> throw GitSyncException("Unknown object type ${obj.type}")
            }
            var size = obj.data.size.toLong()
            var first = ((typeCode shl 4) or (size and 0x0F).toInt())
            size = size ushr 4
            if (size > 0) first = first or 0x80
            out.write(first)
            while (size > 0) {
                var b = (size and 0x7F).toInt()
                size = size ushr 7
                if (size > 0) b = b or 0x80
                out.write(b)
            }

            val deflater = Deflater()
            try {
                deflater.setInput(obj.data)
                deflater.finish()
                val buf = ByteArray(4096)
                while (!deflater.finished()) {
                    val n = deflater.deflate(buf)
                    if (n > 0) out.write(buf, 0, n)
                }
            } finally {
                deflater.end()
            }
        }

        val body = out.toByteArray()
        val checksum = sha1Bytes(body, 0, body.size)
        val full = ByteArrayOutputStream(body.size + 20)
        full.write(body)
        full.write(checksum)
        return full.toByteArray()
    }

    // --- Virtual Git Tree & Commit Helpers ---

    private fun parseCommitTreeSha1(commitBytes: ByteArray): String? {
        val text = commitBytes.toString(StandardCharsets.UTF_8)
        for (line in text.lines()) {
            if (line.isEmpty()) break
            if (line.startsWith("tree ")) {
                return line.substring(5).trim()
            }
        }
        return null
    }

    private fun loadTreeNode(treeSha1: String, objects: Map<String, GitObject>): TreeNode.Dir {
        val obj = objects[treeSha1] ?: throw GitSyncException("Missing tree object $treeSha1")
        if (obj.type != "tree") throw GitSyncException("Object $treeSha1 is ${obj.type}, expected tree")
        val data = obj.data
        val dir = TreeNode.Dir()
        var pos = 0
        while (pos < data.size) {
            val spaceIdx = indexOfByte(data, pos, ' '.code.toByte())
            if (spaceIdx < 0) break
            val mode = String(data, pos, spaceIdx - pos, StandardCharsets.US_ASCII)
            val nulIdx = indexOfByte(data, spaceIdx + 1, 0)
            if (nulIdx < 0) break
            val name = String(data, spaceIdx + 1, nulIdx - (spaceIdx + 1), StandardCharsets.UTF_8)
            val sha1 = toHex(data.copyOfRange(nulIdx + 1, nulIdx + 21))
            pos = nulIdx + 21
            if (mode == "40000" || mode == "040000") {
                dir.children[name] = loadTreeNode(sha1, objects)
            } else {
                val blobData = objects[sha1]?.data
                dir.children[name] = TreeNode.Blob(mode, sha1, blobData)
            }
        }
        return dir
    }

    private fun collectSyncFiles(dir: TreeNode.Dir, prefix: String, out: MutableMap<String, ByteArray>) {
        for ((name, node) in dir.children) {
            val path = if (prefix.isEmpty()) name else "$prefix/$name"
            when (node) {
                is TreeNode.Dir -> collectSyncFiles(node, path, out)
                is TreeNode.Blob -> {
                    if ((path.startsWith("records/") || path.startsWith("notes/")) && node.data != null) {
                        out[path] = node.data
                    }
                }
            }
        }
    }

    private fun setFileInTree(root: TreeNode.Dir, path: String, data: ByteArray) {
        val parts = path.split('/').filter { it.isNotEmpty() }
        var cur = root
        for (i in 0 until parts.size - 1) {
            val seg = parts[i]
            val existing = cur.children[seg]
            cur = if (existing is TreeNode.Dir) {
                existing
            } else {
                val created = TreeNode.Dir()
                cur.children[seg] = created
                created
            }
        }
        val fileName = parts.last()
        val sha1 = computeObjectSha1("blob", data)
        cur.children[fileName] = TreeNode.Blob("100644", sha1, data)
    }

    private fun deleteFileInTree(root: TreeNode.Dir, path: String) {
        val parts = path.split('/').filter { it.isNotEmpty() }
        if (parts.isEmpty()) return
        var cur: TreeNode.Dir = root
        for (i in 0 until parts.size - 1) {
            val next = cur.children[parts[i]] as? TreeNode.Dir ?: return
            cur = next
        }
        cur.children.remove(parts.last())
    }

    private fun serializeTreeNode(
        dir: TreeNode.Dir,
        remoteObjects: Map<String, GitObject>,
        newObjects: LinkedHashMap<String, GitObject>,
    ): String {
        val sortedEntries = dir.children.entries.sortedWith { a, b ->
            val ka = (if (a.value is TreeNode.Dir) "${a.key}/" else a.key).toByteArray(StandardCharsets.UTF_8)
            val kb = (if (b.value is TreeNode.Dir) "${b.key}/" else b.key).toByteArray(StandardCharsets.UTF_8)
            compareUnsignedBytes(ka, kb)
        }

        val buf = ByteArrayOutputStream()
        for ((name, node) in sortedEntries) {
            when (node) {
                is TreeNode.Dir -> {
                    val subSha1 = serializeTreeNode(node, remoteObjects, newObjects)
                    buf.write("40000 $name".toByteArray(StandardCharsets.UTF_8))
                    buf.write(0)
                    buf.write(fromHex(subSha1))
                }
                is TreeNode.Blob -> {
                    if (!remoteObjects.containsKey(node.sha1) && node.data != null) {
                        newObjects[node.sha1] = GitObject("blob", node.data, node.sha1)
                    }
                    buf.write("${node.mode} $name".toByteArray(StandardCharsets.UTF_8))
                    buf.write(0)
                    buf.write(fromHex(node.sha1))
                }
            }
        }
        val rawTree = buf.toByteArray()
        val treeSha1 = computeObjectSha1("tree", rawTree)
        if (!remoteObjects.containsKey(treeSha1)) {
            newObjects[treeSha1] = GitObject("tree", rawTree, treeSha1)
        }
        return treeSha1
    }

    private fun buildCommitObject(
        treeSha1: String,
        parentSha1: String?,
        deviceId: String,
        authorName: String = "",
        authorEmail: String = "",
    ): GitObject {
        val cleanName = authorName.trim().ifBlank { "Leahe Sync" }
        val cleanEmail = authorEmail.trim().ifBlank { "sync@leahe.local" }
        val epoch = Instant.now().epochSecond
        val sb = StringBuilder()
        sb.append("tree ").append(treeSha1).append('\n')
        if (parentSha1 != null) {
            sb.append("parent ").append(parentSha1).append('\n')
        }
        sb.append("author ").append(cleanName).append(" <").append(cleanEmail).append("> ").append(epoch).append(" +0000\n")
        sb.append("committer ").append(cleanName).append(" <").append(cleanEmail).append("> ").append(epoch).append(" +0000\n\n")
        sb.append("leahe sync: ").append(deviceId).append(' ').append(TimeUtils.utcNowIso()).append('\n')
        val raw = sb.toString().toByteArray(StandardCharsets.UTF_8)
        return GitObject("commit", raw, computeObjectSha1("commit", raw))
    }

    // --- Low-Level Helpers ---

    private fun pktLine(text: String): ByteArray = pktLine(text.toByteArray(StandardCharsets.UTF_8))

    private fun pktLine(data: ByteArray): ByteArray {
        val len = data.size + 4
        val header = "%04x".format(len).toByteArray(StandardCharsets.US_ASCII)
        val out = ByteArray(header.size + data.size)
        System.arraycopy(header, 0, out, 0, 4)
        System.arraycopy(data, 0, out, 4, data.size)
        return out
    }

    private fun flushPkt(): ByteArray = "0000".toByteArray(StandardCharsets.US_ASCII)

    private fun parsePktStream(raw: ByteArray): List<PktItem> {
        val items = mutableListOf<PktItem>()
        var pos = 0
        while (pos + 4 <= raw.size) {
            val lenHex = String(raw, pos, 4, StandardCharsets.US_ASCII)
            pos += 4
            if (lenHex == "0000") {
                items.add(PktItem(true, ByteArray(0)))
                continue
            }
            val len = lenHex.toIntOrNull(16) ?: break
            if (len < 4) break
            val payloadLen = len - 4
            if (pos + payloadLen > raw.size) break
            items.add(PktItem(false, raw.copyOfRange(pos, pos + payloadLen)))
            pos += payloadLen
        }
        return items
    }

    private fun readAllBytes(stream: InputStream?): ByteArray {
        if (stream == null) return ByteArray(0)
        return stream.use { it.readBytes() }
    }

    private fun computeObjectSha1(type: String, data: ByteArray): String {
        val header = "$type ${data.size}\u0000".toByteArray(StandardCharsets.US_ASCII)
        val md = MessageDigest.getInstance("SHA-1")
        md.update(header)
        md.update(data)
        return toHex(md.digest())
    }

    private fun sha1Bytes(data: ByteArray, offset: Int, length: Int): ByteArray {
        val md = MessageDigest.getInstance("SHA-1")
        md.update(data, offset, length)
        return md.digest()
    }

    private fun toHex(bytes: ByteArray): String {
        val sb = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            sb.append("%02x".format(b.toInt() and 0xFF))
        }
        return sb.toString()
    }

    private fun fromHex(hex: String): ByteArray {
        val out = ByteArray(hex.length / 2)
        for (i in out.indices) {
            out[i] = hex.substring(i * 2, i * 2 + 2).toInt(16).toByte()
        }
        return out
    }

    private fun readInt32BE(bytes: ByteArray, offset: Int): Int {
        return ((bytes[offset].toInt() and 0xFF) shl 24) or
            ((bytes[offset + 1].toInt() and 0xFF) shl 16) or
            ((bytes[offset + 2].toInt() and 0xFF) shl 8) or
            (bytes[offset + 3].toInt() and 0xFF)
    }

    private fun writeInt32BE(out: ByteArrayOutputStream, value: Int) {
        out.write((value ushr 24) and 0xFF)
        out.write((value ushr 16) and 0xFF)
        out.write((value ushr 8) and 0xFF)
        out.write(value and 0xFF)
    }

    private fun indexOfByte(data: ByteArray, from: Int, target: Byte): Int {
        for (i in from until data.size) {
            if (data[i] == target) return i
        }
        return -1
    }

    private fun indexOfMagic(data: ByteArray, magic: ByteArray): Int {
        outer@ for (i in 0..(data.size - magic.size)) {
            for (j in magic.indices) {
                if (data[i + j] != magic[j]) continue@outer
            }
            return i
        }
        return -1
    }

    private fun compareUnsignedBytes(a: ByteArray, b: ByteArray): Int {
        val minLen = minOf(a.size, b.size)
        for (i in 0 until minLen) {
            val ai = a[i].toInt() and 0xFF
            val bi = b[i].toInt() and 0xFF
            if (ai != bi) return ai - bi
        }
        return a.size - b.size
    }
}

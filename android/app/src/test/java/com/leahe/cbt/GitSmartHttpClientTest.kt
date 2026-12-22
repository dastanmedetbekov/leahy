package com.leahe.cbt

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Integration tests for GitSmartHttpClient against a real local Git Smart HTTP server
 * backed by `/usr/bin/git http-backend` CGI.
 */
class GitSmartHttpClientTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    /** Minimal HTTP/1.1 -> CGI adapter for `git http-backend`. */
    private class LocalGitHttpBackendServer(private val projectRoot: File) {
        private var serverSocket: ServerSocket? = null
        private val pool = Executors.newCachedThreadPool()
        private val running = AtomicBoolean(false)

        val port: Int get() = serverSocket!!.localPort

        fun start() {
            serverSocket = ServerSocket(0, 32, InetAddress.getByName("127.0.0.1"))
            running.set(true)
            pool.submit {
                while (running.get() && serverSocket?.isClosed == false) {
                    try {
                        val sock = serverSocket!!.accept()
                        pool.submit { handle(sock) }
                    } catch (_: Exception) {
                        if (!running.get()) break
                    }
                }
            }
        }

        fun stop() {
            running.set(false)
            try { serverSocket?.close() } catch (_: Exception) {}
            pool.shutdownNow()
        }

        private fun handle(sock: Socket) {
            sock.use { s ->
                val input = BufferedInputStream(s.getInputStream())
                val headerBuf = ByteArrayOutputStream()
                var state = 0
                while (true) {
                    val b = input.read()
                    if (b == -1) return
                    headerBuf.write(b)
                    state = when (state) {
                        0 -> if (b == '\r'.code) 1 else 0
                        1 -> if (b == '\n'.code) 2 else if (b == '\r'.code) 1 else 0
                        2 -> if (b == '\r'.code) 3 else 0
                        3 -> if (b == '\n'.code) break else if (b == '\r'.code) 1 else 0
                        else -> 0
                    }
                }
                val lines = headerBuf.toString(StandardCharsets.ISO_8859_1).split("\r\n")
                val reqParts = lines[0].split(" ")
                val method = reqParts[0]
                val target = reqParts[1]
                val qIdx = target.indexOf('?')
                val pathInfo = if (qIdx >= 0) target.substring(0, qIdx) else target
                val queryString = if (qIdx >= 0) target.substring(qIdx + 1) else ""

                val headers = HashMap<String, String>()
                for (i in 1 until lines.size) {
                    val c = lines[i].indexOf(':')
                    if (c > 0) headers[lines[i].substring(0, c).trim().lowercase()] = lines[i].substring(c + 1).trim()
                }
                val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
                val body = ByteArray(contentLength)
                var read = 0
                while (read < contentLength) {
                    val n = input.read(body, read, contentLength - read)
                    if (n < 0) break
                    read += n
                }

                val pb = ProcessBuilder("git", "http-backend")
                pb.environment().apply {
                    put("GIT_PROJECT_ROOT", projectRoot.absolutePath)
                    put("GIT_HTTP_EXPORT_ALL", "1")
                    put("PATH_INFO", pathInfo)
                    put("QUERY_STRING", queryString)
                    put("REQUEST_METHOD", method)
                    put("REMOTE_USER", "testuser")
                    put("REMOTE_ADDR", "127.0.0.1")
                    headers["content-type"]?.let { put("CONTENT_TYPE", it) }
                    if (contentLength > 0) put("CONTENT_LENGTH", contentLength.toString())
                }
                val proc = pb.start()
                if (body.isNotEmpty()) {
                    proc.outputStream.use { it.write(body) }
                } else {
                    proc.outputStream.close()
                }
                val cgiRaw = proc.inputStream.readBytes()
                proc.waitFor()

                // Split CGI headers & body on \r\n\r\n or \n\n
                val sepCrlf = indexOf(cgiRaw, "\r\n\r\n".toByteArray(StandardCharsets.ISO_8859_1))
                val sepLf = indexOf(cgiRaw, "\n\n".toByteArray(StandardCharsets.ISO_8859_1))
                val (cgiHdr, cgiBody) = when {
                    sepCrlf >= 0 && (sepLf < 0 || sepCrlf < sepLf) ->
                        cgiRaw.copyOfRange(0, sepCrlf) to cgiRaw.copyOfRange(sepCrlf + 4, cgiRaw.size)
                    sepLf >= 0 ->
                        cgiRaw.copyOfRange(0, sepLf) to cgiRaw.copyOfRange(sepLf + 2, cgiRaw.size)
                    else -> ByteArray(0) to cgiRaw
                }

                var statusLine = "200 OK"
                val outHeaders = StringBuilder()
                for (hLine in cgiHdr.toString(StandardCharsets.ISO_8859_1).lines()) {
                    if (hLine.isBlank()) continue
                    if (hLine.startsWith("Status:", ignoreCase = true)) {
                        statusLine = hLine.substringAfter(":").trim()
                    } else {
                        outHeaders.append(hLine).append("\r\n")
                    }
                }
                outHeaders.append("Content-Length: ").append(cgiBody.size).append("\r\n")
                outHeaders.append("Connection: close\r\n\r\n")

                val resp = ("HTTP/1.1 $statusLine\r\n$outHeaders").toByteArray(StandardCharsets.ISO_8859_1)
                s.getOutputStream().write(resp)
                s.getOutputStream().write(cgiBody)
                s.getOutputStream().flush()
            }
        }

        private fun indexOf(haystack: ByteArray, needle: ByteArray): Int {
            outer@ for (i in 0..(haystack.size - needle.size)) {
                for (j in needle.indices) {
                    if (haystack[i + j] != needle[j]) continue@outer
                }
                return i
            }
            return -1
        }
    }

    private fun runGit(workDir: File, vararg args: String): String {
        val pb = ProcessBuilder(listOf("git") + args.toList()).directory(workDir)
        pb.redirectErrorStream(true)
        val p = pb.start()
        val out = p.inputStream.readBytes().toString(StandardCharsets.UTF_8)
        val rc = p.waitFor()
        if (rc != 0) throw IllegalStateException("git ${args.joinToString(" ")} failed ($rc): $out")
        return out
    }

    @Test
    fun emptyRemoteUrlReturnsClearErrorOrLocalSnapshot() {
        val client = GitSmartHttpClient()
        val store = InMemoryLeaheStore("android-empty")
        store.saveEntry(MoodEntry(situation = "Local only note", initialMood = 7, primaryEmotion = "Calm"))
        val repoDir = tempFolder.newFolder("local_repo")

        val errRes = client.sync(store, repoDir, remoteUrl = "", localOnly = false)
        assertEquals("error", errRes.status)
        assertFalse(errRes.pushed)
        assertNotNull(errRes.error)
        assertTrue(errRes.error!!.contains("Remote URL", ignoreCase = true))

        val localRes = client.sync(store, repoDir, remoteUrl = "", localOnly = true)
        assertEquals("synced", localRes.status)
        assertTrue(localRes.local_only)
        assertFalse(localRes.pushed)
        assertTrue(File(repoDir, "records/entry").listFiles()?.isNotEmpty() == true)
    }

    @Test
    fun roundTripPushPullDeltaPackAndNonDestructiveTreeMerge() {
        val gitRoot = tempFolder.newFolder("git_root")
        val bareRepo = File(gitRoot, "leahe.git")
        bareRepo.mkdirs()
        runGit(bareRepo, "init", "--bare", "-b", "main")
        runGit(bareRepo, "config", "http.receivepack", "true")
        runGit(bareRepo, "config", "http.uploadpack", "true")

        val server = LocalGitHttpBackendServer(gitRoot)
        server.start()
        try {
            val remoteUrl = "http://127.0.0.1:${server.port}/leahe.git"
            val client = GitSmartHttpClient()

            // 1. Device A pushes initial record to empty bare remote (orphan root commit)
            val storeA = InMemoryLeaheStore("android-device-a")
            val entry1 = MoodEntry(
                situation = "First entry from Android",
                initialMood = 4,
                primaryEmotion = "Anxious",
                entryType = "cbt_record",
                distortions = listOf("catastrophizing"),
            )
            storeA.saveEntry(entry1)
            val repoDirA = tempFolder.newFolder("repoA")

            val resA = client.sync(storeA, repoDirA, remoteUrl, branch = "main", username = "u", token = "t")
            assertEquals("synced", resA.status)
            assertTrue(resA.pushed)
            assertNotNull(resA.commit)

            // 2. External desktop git clone adds unrelated README.md + modifies entry + repacks with deltas (OFS_DELTA)
            val desktopWork = tempFolder.newFolder("desktop_clone")
            runGit(desktopWork.parentFile!!, "clone", bareRepo.absolutePath, desktopWork.name)
            runGit(desktopWork, "config", "user.name", "Desktop User")
            runGit(desktopWork, "config", "user.email", "desktop@leahe.local")
            File(desktopWork, "README.md").writeText("# Leahe Sync Repo\nKeep me untouched!\n", StandardCharsets.UTF_8)
            // Create a multi-commit history on an entry so git repack creates OFS_DELTA objects
            val largeText = "Detailed clinical note ".repeat(40)
            val e2Uuid = "22222222-3333-4444-5555-666666666666"
            val e2V1 = SyncEnvelope(
                schema_version = 1, entity_type = "entry", uuid = e2Uuid,
                updated_at = "2026-12-12T10:00:00.000000Z", device_id = "linux-desk",
                deleted = false, payload = mapOf(
                    "timestamp" to "2026-12-12T10:00:00", "entry_type" to "quick",
                    "initial_mood" to 5, "primary_emotion" to "Neutral",
                    "emotion_intensity_initial" to 50, "situation" to "Desktop v1 $largeText",
                ),
            )
            val e2File = File(desktopWork, "records/entry/$e2Uuid.json")
            e2File.parentFile?.mkdirs()
            e2File.writeText(PortableStore.toCanonicalJson(e2V1), StandardCharsets.UTF_8)
            runGit(desktopWork, "add", ".")
            runGit(desktopWork, "commit", "-m", "add readme and desktop v1")

            val e2V2 = e2V1.copy(
                updated_at = "2026-12-12T11:00:00.000000Z",
                payload = mapOf(
                    "timestamp" to "2026-12-12T10:00:00", "entry_type" to "quick",
                    "initial_mood" to 9, "primary_emotion" to "Relieved",
                    "emotion_intensity_initial" to 15, "situation" to "Desktop v2 $largeText",
                ),
            )
            e2File.writeText(PortableStore.toCanonicalJson(e2V2), StandardCharsets.UTF_8)
            runGit(desktopWork, "add", ".")
            runGit(desktopWork, "commit", "-m", "update desktop v2")
            runGit(desktopWork, "push", "origin", "main")
            runGit(bareRepo, "repack", "-a", "-d", "--depth=10", "--window=10")

            // 3. Device B pulls (unpacking delta objects!), merges, creates entry3, and pushes back
            val storeB = InMemoryLeaheStore("android-device-b")
            val entry3 = MoodEntry(situation = "Created on Android B", initialMood = 7, primaryEmotion = "Calm")
            storeB.saveEntry(entry3)
            val repoDirB = tempFolder.newFolder("repoB")

            val resB = client.sync(storeB, repoDirB, remoteUrl, branch = "main")
            assertEquals("synced", resB.status)
            assertTrue(resB.pushed)
            assertEquals(3, storeB.countEntries())
            assertEquals("Desktop v2 $largeText", storeB.getEntryByUuid(e2Uuid)?.situation)
            assertEquals(9, storeB.getEntryByUuid(e2Uuid)?.initialMood)

            // 4. Verify unrelated README.md was PRESERVED in the pushed remote tree!
            val verifyClone = tempFolder.newFolder("verify_clone")
            runGit(verifyClone.parentFile!!, "clone", bareRepo.absolutePath, verifyClone.name)
            val readme = File(verifyClone, "README.md")
            assertTrue("README.md must be preserved after non-destructive tree push", readme.exists())
            assertEquals("# Leahe Sync Repo\nKeep me untouched!\n", readme.readText(StandardCharsets.UTF_8))
            assertTrue(File(verifyClone, "records/entry/${entry1.uuid}.json").exists())
            assertTrue(File(verifyClone, "records/entry/$e2Uuid.json").exists())
            assertTrue(File(verifyClone, "records/entry/${entry3.uuid}.json").exists())
            runGit(bareRepo, "fsck", "--full")

            // 5. Device A syncs again and gets all 3 records
            val resA2 = client.sync(storeA, repoDirA, remoteUrl, branch = "main")
            assertEquals("synced", resA2.status)
            assertEquals(3, storeA.countEntries())
        } finally {
            server.stop()
        }
    }
}

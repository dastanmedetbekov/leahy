package com.leahe.cbt

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

class LocalApiServerTest {

    @get:Rule
    val tempFolder = TemporaryFolder()

    private fun resolveAssetsDir(): File {
        val cur = File(".").canonicalFile
        return if (File(cur, "src/main/assets").exists()) File(cur, "src/main/assets") else File(cur, "app/src/main/assets")
    }

    private fun http(method: String, urlStr: String, body: Any? = null, token: String? = null): Pair<Int, String> {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 5000
            readTimeout = 5000
            if (!token.isNullOrBlank()) setRequestProperty("X-Leahe-Sync-Token", token)
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
        }
        if (body != null) {
            OutputStreamWriter(conn.outputStream, StandardCharsets.UTF_8).use {
                it.write(if (body is String) body else LeaheJson.gson.toJson(body))
            }
        }
        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val text = stream?.bufferedReader(StandardCharsets.UTF_8)?.use { it.readText() } ?: ""
        return code to text
    }

    @Test
    fun servesStaticAssetsAndAllCoreApiEndpoints() {
        val assetsDir = resolveAssetsDir()
        val assetProvider = DirectoryAssetProvider(assetsDir)
        val catalogProvider = JsonCatalogProvider { assetProvider.readAssetText(it) }
        val store = InMemoryLeaheStore("android-api-test")
        val notesDir = tempFolder.newFolder("notes")
        val syncDir = tempFolder.newFolder("ext_sync")

        val server = LocalApiServer(
            store = store,
            catalogProvider = catalogProvider,
            assetProvider = assetProvider,
            host = "127.0.0.1",
            requestedPort = 0,
            notesDir = notesDir,
            defaultExternalSyncDir = syncDir,
        )
        server.start()
        try {
            val base = "http://127.0.0.1:${server.port}"

            // 1. Static index.html + traversal check
            val (idxCode, idxBody) = http("GET", "$base/")
            assertEquals(200, idxCode)
            assertTrue(idxBody.contains("<html"))
            val (travCode, _) = http("GET", "$base/../catalogs/distortions.json")
            assertEquals(403, travCode)

            // 2. Status & Catalogs
            val (stCode, stBody) = http("GET", "$base/api/status")
            assertEquals(200, stCode)
            val stMap: Map<String, Any?> = LeaheJson.gson.fromJson(stBody, LeaheJson.mapType)
            assertEquals("ok", stMap["status"])
            assertEquals("android", stMap["platform"])

            val (distCode, distBody) = http("GET", "$base/api/distortions")
            assertEquals(200, distCode)
            val distList: List<Map<String, Any?>> = LeaheJson.gson.fromJson(distBody, LeaheJson.listMapType)
            assertEquals(13, distList.size)

            val (methCode, methBody) = http("GET", "$base/api/methods")
            assertEquals(200, methCode)
            val methList: List<Map<String, Any?>> = LeaheJson.gson.fromJson(methBody, LeaheJson.listMapType)
            assertEquals(10, methList.size)

            // 3. Create entry + evaluate thought + stats + verify
            val (createCode, createBody) = http(
                "POST",
                "$base/api/entries",
                mapOf(
                    "entry_type" to "cbt_record",
                    "initial_mood" to 3,
                    "primary_emotion" to "Anxious",
                    "emotion_intensity_initial" to 85,
                    "situation" to "Test presentation",
                    "automatic_thought" to "I will fail completely",
                    "belief_initial" to 90,
                    "distortions" to listOf("all_or_nothing", "catastrophizing"),
                    "alternative_thought" to "I have prepared thoroughly and minor mistakes are normal.",
                    "belief_final" to 85,
                    "final_mood" to 7,
                    "emotion_intensity_final" to 25,
                    "action_plan" to "Rehearse slides once",
                    "technique_used" to "double_standard",
                ),
            )
            assertEquals(201, createCode)
            val created: Map<String, Any?> = LeaheJson.gson.fromJson(createBody, LeaheJson.mapType)
            assertEquals(4, (created["mood_delta"] as Number).toInt())

            val (evalCode, evalBody) = http(
                "POST",
                "$base/api/evaluate-thought",
                mapOf(
                    "automatic_thought" to "I am a total failure",
                    "alternative_thought" to "One bug does not erase months of solid engineering work.",
                    "belief_final" to 90,
                ),
            )
            assertEquals(200, evalCode)
            val evalMap: Map<String, Any?> = LeaheJson.gson.fromJson(evalBody, LeaheJson.mapType)
            assertEquals("EXCELLENT", evalMap["rating"])

            // 4. Ladders build + practice + cascade delete
            val (ladderCode, ladderBody) = http(
                "POST",
                "$base/api/ladders/build",
                mapOf(
                    "fear_theme" to "Public speaking",
                    "steps" to listOf(
                        mapOf("description" to "Speak in standup", "target_suds" to 30),
                        mapOf("description" to "Give team demo", "target_suds" to 65),
                    ),
                ),
            )
            assertEquals(201, ladderCode)
            val ladderRes: Map<String, Any?> = LeaheJson.gson.fromJson(ladderBody, LeaheJson.mapType)
            val ladderId = (ladderRes["id"] as Number).toLong()

            val (_, laddersJson) = http("GET", "$base/api/ladders")
            val ladders: List<Map<String, Any?>> = LeaheJson.gson.fromJson(laddersJson, LeaheJson.listMapType)
            assertEquals(1, ladders.size)
            @Suppress("UNCHECKED_CAST")
            val firstStep = (ladders[0]["steps"] as List<Map<String, Any?>>)[0]
            val stepId = (firstStep["id"] as Number).toLong()

            val (pracCode, pracBody) = http(
                "POST",
                "$base/api/exposure-steps/$stepId/practice",
                mapOf("pre_suds" to 40, "post_suds" to 15),
            )
            assertEquals(200, pracCode)
            val pracMap: Map<String, Any?> = LeaheJson.gson.fromJson(pracBody, LeaheJson.mapType)
            assertTrue(pracMap["is_mastered"] as Boolean)

            val (delLadCode, _) = http("DELETE", "$base/api/ladders/$ladderId")
            assertEquals(200, delLadCode)
            assertEquals(0, store.listExposureSteps().size)

            // 5. Demo seed + stats + clear
            val (seedCode, _) = http("POST", "$base/api/demo/seed", emptyMap<String, Any>())
            assertEquals(200, seedCode)
            val (statsCode, statsBody) = http("GET", "$base/api/stats")
            assertEquals(200, statsCode)
            val stats: Map<String, Any?> = LeaheJson.gson.fromJson(statsBody, LeaheJson.mapType)
            assertTrue((stats["total_entries"] as Number).toInt() >= 7)

            val (clearCode, clearBody) = http("POST", "$base/api/demo/clear", emptyMap<String, Any>())
            assertEquals(200, clearCode)
            val clearMap: Map<String, Any?> = LeaheJson.gson.fromJson(clearBody, LeaheJson.mapType)
            assertTrue((clearMap["tombstones_created"] as Number).toInt() > 0)
            assertEquals(0, store.countEntries())

            // 6. Notes CRUD + Sync status
            val (noteCreateCode, noteCreateBody) = http(
                "POST",
                "$base/api/notes",
                mapOf("title" to "Evening Note", "mood" to 7, "emotion" to "Calm", "content" to "Good day"),
            )
            assertEquals(201, noteCreateCode)
            val noteCreated: Map<String, Any?> = LeaheJson.gson.fromJson(noteCreateBody, LeaheJson.mapType)
            val noteFname = noteCreated["filename"].toString()
            val (noteGetCode, noteGetBody) = http("GET", "$base/api/notes/$noteFname")
            assertEquals(200, noteGetCode)
            assertTrue(noteGetBody.contains("Evening Note"))

            val (syncStCode, syncStBody) = http("GET", "$base/api/sync/status")
            assertEquals(200, syncStCode)
            val syncStMap: Map<String, Any?> = LeaheJson.gson.fromJson(syncStBody, LeaheJson.mapType)
            assertEquals("android-api-test", syncStMap["device_id"])
            assertTrue("Expected lan_server key in /api/sync/status", syncStMap.containsKey("lan_server"))
            assertFalse(syncStMap.containsKey("lan_status"))

            // 7. Empty stats keys, malformed JSON -> 400, technique_details Map JSON serialization, verify unresolved rule
            val (emptyStatsCode, emptyStatsBody) = http("GET", "$base/api/stats")
            assertEquals(200, emptyStatsCode)
            val emptyStats: Map<String, Any?> = LeaheJson.gson.fromJson(emptyStatsBody, LeaheJson.mapType)
            assertTrue(emptyStats.containsKey("avg_mood"))
            assertTrue(emptyStats.containsKey("improvement_rate"))
            assertTrue(emptyStats.containsKey("distortions"))
            assertTrue(emptyStats.containsKey("first_date"))
            assertTrue(emptyStats.containsKey("current_streak"))
            assertTrue(emptyStats.containsKey("exposure_stats"))

            val (badJsonCode, _) = http("POST", "$base/api/entries", "{not valid json")
            assertEquals(400, badJsonCode)

            val (tdCode, tdBody) = http(
                "POST",
                "$base/api/entries",
                mapOf(
                    "entry_type" to "cbt_record",
                    "initial_mood" to 4,
                    "final_mood" to 4, // same mood -> unresolved!
                    "primary_emotion" to "Anxious",
                    "alternative_thought" to "Some reframe",
                    "technique_used" to "cost_benefit",
                    "technique_details" to mapOf("pros" to "none", "cons" to "stress"),
                ),
            )
            assertEquals(201, tdCode)
            val tdCreated: Map<String, Any?> = LeaheJson.gson.fromJson(tdBody, LeaheJson.mapType)
            val tdStr = tdCreated["technique_details"] as String
            assertTrue(tdStr.startsWith("{") && tdStr.contains("\"pros\""))

            val (verifyCode, verifyBody) = http("GET", "$base/api/verify")
            assertEquals(200, verifyCode)
            val verifyMap: Map<String, Any?> = LeaheJson.gson.fromJson(verifyBody, LeaheJson.mapType)
            assertEquals(1, (verifyMap["unresolved_count"] as Number).toInt())
        } finally {
            server.stop()
        }
    }

    @Test
    fun lanModeBlocksNonSyncEndpointsAndStaticRoutes() {
        val assetsDir = resolveAssetsDir()
        val assetProvider = DirectoryAssetProvider(assetsDir)
        val catalogProvider = JsonCatalogProvider { assetProvider.readAssetText(it) }
        val store = InMemoryLeaheStore("android-lan-only")

        val server = LocalApiServer(
            store = store,
            catalogProvider = catalogProvider,
            assetProvider = assetProvider,
            host = "127.0.0.1",
            requestedPort = 0,
            lanMode = true,
        )
        server.start()
        try {
            val base = "http://127.0.0.1:${server.port}"
            val (entriesCode, _) = http("GET", "$base/api/entries")
            assertEquals(403, entriesCode)
            val (statusCode, _) = http("GET", "$base/api/status")
            assertEquals(403, statusCode)
            val (rootCode, _) = http("GET", "$base/")
            assertEquals(404, rootCode)

            val (infoCode, _) = http("GET", "$base/api/sync/v1/info")
            assertEquals(200, infoCode)
            val (manifestCode, _) = http("GET", "$base/api/sync/v1/manifest")
            assertEquals(200, manifestCode)
        } finally {
            server.stop()
        }
    }

    @Test
    fun bidirectionalLanSyncBetweenTwoServersConverges() {
        val assetsDir = resolveAssetsDir()
        val assetProvider = DirectoryAssetProvider(assetsDir)
        val catalogProvider = JsonCatalogProvider { assetProvider.readAssetText(it) }

        val storeA = InMemoryLeaheStore("device-lan-a")
        val storeB = InMemoryLeaheStore("device-lan-b")

        val entryA = MoodEntry(situation = "Created on A", initialMood = 4, primaryEmotion = "Worried")
        storeA.saveEntry(entryA)
        val entryB = MoodEntry(situation = "Created on B", initialMood = 8, primaryEmotion = "Hopeful")
        storeB.saveEntry(entryB)

        val sharedToken = "pair-secret-42"
        val serverB = LocalApiServer(
            store = storeB,
            catalogProvider = catalogProvider,
            assetProvider = assetProvider,
            host = "127.0.0.1",
            requestedPort = 0,
            lanTokenProvider = { sharedToken },
        )
        serverB.start()
        try {
            val peerUrl = "http://127.0.0.1:${serverB.port}"

            // Wrong token must be rejected with 401
            val (unauthCode, _) = http("GET", "$peerUrl/api/sync/v1/manifest", token = "wrong")
            assertEquals(401, unauthCode)

            // Valid bidirectional sync
            val syncRes = LanPeerSyncClient.syncWithPeer(storeA, peerUrl, sharedToken)
            assertEquals("synced", syncRes["status"])
            assertEquals(2, storeA.countEntries())
            assertEquals(2, storeB.countEntries())
            assertEquals("Created on B", storeA.getEntryByUuid(entryB.uuid)?.situation)
            assertEquals("Created on A", storeB.getEntryByUuid(entryA.uuid)?.situation)

            // Delete entryA on A and re-sync -> tombstone propagates to B
            Thread.sleep(5)
            storeA.deleteEntry(entryA.id!!)
            LanPeerSyncClient.syncWithPeer(storeA, peerUrl, sharedToken)
            assertEquals(1, storeA.countEntries())
            assertEquals(1, storeB.countEntries())
            assertFalse(storeB.getEntryByUuid(entryA.uuid) != null)
        } finally {
            serverB.stop()
        }
    }
}

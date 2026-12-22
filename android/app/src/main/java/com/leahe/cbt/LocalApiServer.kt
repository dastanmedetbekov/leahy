package com.leahe.cbt

import android.content.res.AssetManager
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

interface AssetProvider {
    fun openAsset(relativePath: String): InputStream?
    fun readAssetText(relativePath: String): String? =
        openAsset(relativePath)?.use { it.readBytes().toString(StandardCharsets.UTF_8) }
}

class AndroidAssetProvider(private val assets: AssetManager) : AssetProvider {
    override fun openAsset(relativePath: String): InputStream? {
        val clean = relativePath.trimStart('/')
        return try {
            assets.open(clean)
        } catch (_: Exception) {
            null
        }
    }
}

class DirectoryAssetProvider(private val baseDir: File) : AssetProvider {
    override fun openAsset(relativePath: String): InputStream? {
        val clean = relativePath.trimStart('/')
        if (clean.contains("..")) return null
        val target = File(baseDir, clean)
        return if (target.exists() && target.isFile) target.inputStream() else null
    }
}

class LocalApiServer(
    private val store: LeaheStore,
    private val catalogProvider: CatalogProvider,
    private val assetProvider: AssetProvider,
    private val host: String = "127.0.0.1",
    requestedPort: Int = 0,
    private val lanMode: Boolean = false,
    private val notesDir: File? = null,
    private val defaultExternalSyncDir: File? = null,
    private val defaultGitRepoDir: File? = null,
    private val externalSyncManager: ExternalSyncManager? = null,
    private val gitClient: GitSmartHttpClient = GitSmartHttpClient(),
    private val lanTokenProvider: (() -> String)? = null,
    private val lanSyncManager: LanSyncManager? = null,
) {
    private val requestedPortValue = requestedPort
    private var serverSocket: ServerSocket? = null
    private var executor: ExecutorService? = null
    private val running = AtomicBoolean(false)

    val port: Int
        get() = serverSocket?.localPort ?: requestedPortValue

    @Synchronized
    fun start() {
        if (running.get()) return
        val bindAddr = InetAddress.getByName(host)
        val ss = ServerSocket(requestedPortValue, 64, bindAddr)
        serverSocket = ss
        running.set(true)
        val pool = Executors.newCachedThreadPool()
        executor = pool
        pool.submit {
            while (running.get() && !ss.isClosed) {
                try {
                    val sock = ss.accept()
                    pool.submit { handleSocket(sock) }
                } catch (_: Exception) {
                    if (!running.get()) break
                }
            }
        }
    }

    @Synchronized
    fun stop() {
        running.set(false)
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        serverSocket = null
        try {
            executor?.shutdownNow()
        } catch (_: Exception) {
        }
        executor = null
    }

    private fun handleSocket(socket: Socket) {
        socket.use { sock ->
            sock.soTimeout = 30000
            val input = BufferedInputStream(sock.getInputStream())
            val output = sock.getOutputStream()

            val headerBytes = readUntilDoubleCrlf(input) ?: return
            val headerText = String(headerBytes, StandardCharsets.ISO_8859_1)
            val lines = headerText.split("\r\n")
            if (lines.isEmpty()) return
            val requestLine = lines[0].split(" ")
            if (requestLine.size < 2) return

            val method = requestLine[0].uppercase()
            val rawTarget = requestLine[1]
            val qIdx = rawTarget.indexOf('?')
            val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
            val queryStr = if (qIdx >= 0) rawTarget.substring(qIdx + 1) else ""
            val queryParams = parseQueryParams(queryStr)

            val headers = HashMap<String, String>()
            for (i in 1 until lines.size) {
                val line = lines[i]
                val colon = line.indexOf(':')
                if (colon > 0) {
                    headers[line.substring(0, colon).trim().lowercase()] = line.substring(colon + 1).trim()
                }
            }

            val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
            if (contentLength < 0) {
                sendJson(output, 400, linkedMapOf("error" to "Invalid Content-Length"))
                return
            }
            if (contentLength > 25 * 1024 * 1024) {
                sendJson(output, 413, linkedMapOf("error" to "Request body too large"))
                return
            }
            val bodyBytes = if (contentLength > 0) readExactBytes(input, contentLength) else ByteArray(0)
            val bodyText = if (bodyBytes.isNotEmpty()) String(bodyBytes, StandardCharsets.UTF_8) else ""

            if (method == "OPTIONS") {
                sendResponse(output, 204, "text/plain", ByteArray(0))
                return
            }

            try {
                if (path.startsWith("/api/")) {
                    if (lanMode && !path.startsWith("/api/sync/v1/")) {
                        sendJson(output, 403, linkedMapOf("error" to "Endpoint disabled on LAN sync interface"))
                        return
                    }
                    handleApi(method, path, queryParams, headers, bodyText, output)
                } else {
                    if (lanMode) {
                        sendJson(output, 404, linkedMapOf("error" to "Not found"))
                        return
                    }
                    handleStatic(path, output)
                }
            } catch (e: Exception) {
                sendJson(output, 500, linkedMapOf("error" to (e.message ?: "Internal server error")))
            }
        }
    }

    private fun handleStatic(rawPath: String, output: OutputStream) {
        var rel = rawPath.trimStart('/')
        if (rel.isEmpty()) rel = "index.html"
        if (rel.contains("..")) {
            sendJson(output, 403, linkedMapOf("error" to "Forbidden"))
            return
        }

        var stream = assetProvider.openAsset("www/$rel")
        var servedName = rel
        if (stream == null && !rel.contains('.')) {
            stream = assetProvider.openAsset("www/index.html")
            servedName = "index.html"
        }
        if (stream == null) {
            sendJson(output, 404, linkedMapOf("error" to "Not found"))
            return
        }
        val bytes = stream.use { it.readBytes() }
        sendResponse(output, 200, mimeTypeFor(servedName), bytes)
    }

    private fun handleApi(
        method: String,
        path: String,
        query: Map<String, String>,
        headers: Map<String, String>,
        bodyText: String,
        output: OutputStream,
    ) {
        // Check LAN token on /api/sync/v1/* if configured
        if (path.startsWith("/api/sync/v1/")) {
            val expectedToken = lanTokenProvider?.invoke()?.trim().orEmpty()
            if (expectedToken.isNotEmpty()) {
                val supplied = headers["x-leahe-sync-token"] ?: ""
                if (supplied != expectedToken) {
                    sendJson(output, 401, linkedMapOf("error" to "Invalid or missing sync token"))
                    return
                }
            }
        }

        val body: Map<String, Any?> = if (bodyText.isNotBlank()) {
            try {
                val parsed: Map<String, Any?>? = LeaheJson.gson.fromJson(bodyText, LeaheJson.mapType)
                parsed ?: run {
                    sendJson(output, 400, linkedMapOf("error" to "Invalid JSON body"))
                    return
                }
            } catch (e: Exception) {
                sendJson(output, 400, linkedMapOf("error" to "Invalid JSON body: ${e.message ?: "malformed JSON"}"))
                return
            }
        } else {
            emptyMap()
        }

        // Routing
        when {
            path == "/api/status" && method == "GET" -> {
                sendJson(
                    output,
                    200,
                    linkedMapOf(
                        "status" to "ok",
                        "app" to "Leahe",
                        "version" to "1.0.5",
                        "platform" to "android",
                        "device_id" to store.getDeviceId(),
                        "db_path" to store.getDbPath(),
                        "notes_dir" to (notesDir?.absolutePath ?: ""),
                        "entries_count" to store.countEntries(),
                    ),
                )
            }

            path == "/api/entries" && method == "GET" -> {
                val limit = query["limit"]?.toIntOrNull() ?: 50
                val offset = query["offset"]?.toIntOrNull() ?: 0
                val entryType = query["entry_type"]?.takeIf { it.isNotBlank() }
                val distortion = query["distortion"]?.takeIf { it.isNotBlank() }
                val tag = query["tag"]?.takeIf { it.isNotBlank() }?.trimStart('#')?.lowercase()
                val minMood = query["min_mood"]?.toIntOrNull()
                val maxMood = query["max_mood"]?.toIntOrNull()
                val q = query["q"]?.takeIf { it.isNotBlank() }
                val useInMemory = distortion != null || tag != null || minMood != null || maxMood != null
                val entries: List<MoodEntry>
                val total: Int
                if (useInMemory) {
                    val distVariants = if (distortion != null) {
                        val cleaned = distortion.trim()
                        val set = linkedSetOf(cleaned.lowercase())
                        for (d in catalogProvider.getDistortions()) {
                            val code = d["code"]?.toString()?.trim().orEmpty()
                            val name = d["name"]?.toString()?.trim().orEmpty()
                            if (cleaned.equals(code, ignoreCase = true) || cleaned.equals(name, ignoreCase = true)) {
                                if (code.isNotEmpty()) set.add(code.lowercase())
                                if (name.isNotEmpty()) set.add(name.lowercase())
                                if (code == "personalization") set.add("personalization and blame")
                            }
                        }
                        if (cleaned.equals("personalization and blame", ignoreCase = true)) {
                            set.add("personalization")
                            set.add("personalization (self-blame)")
                        }
                        set
                    } else {
                        emptySet()
                    }
                    val qLow = q?.lowercase()
                    val filtered = store.getAllEntries(includeDeleted = false).reversed().filter { e ->
                        if (entryType != null && e.entryType != entryType) return@filter false
                        if (minMood != null && e.initialMood < minMood) return@filter false
                        if (maxMood != null && e.initialMood > maxMood) return@filter false
                        if (tag != null && e.tags.none { it.lowercase() == tag }) return@filter false
                        if (distVariants.isNotEmpty() && e.distortions.none { it.trim().lowercase() in distVariants }) return@filter false
                        if (qLow != null) {
                            val hay = listOfNotNull(e.situation, e.automaticThought, e.alternativeThought, e.notes)
                                .joinToString("\n").lowercase()
                            if (!hay.contains(qLow)) return@filter false
                        }
                        true
                    }
                    total = filtered.size
                    entries = filtered.drop(offset.coerceAtLeast(0)).take(limit.coerceAtLeast(0))
                } else {
                    entries = store.listEntries(limit, offset, entryType, null, q)
                    total = if (entryType == null && q == null) {
                        store.countEntries()
                    } else {
                        store.listEntries(100000, 0, entryType, null, q).size
                    }
                }
                sendJson(
                    output,
                    200,
                    linkedMapOf(
                        "entries" to entries.map { it.toApiMap() },
                        "total" to total,
                    ),
                )
            }

            path == "/api/entries" && method == "POST" -> {
                val entry = MoodEntry(
                    timestamp = JsonHelpers.asString(body["timestamp"]) ?: TimeUtils.localNowIso(),
                    entryType = JsonHelpers.asString(body["entry_type"]) ?: "quick",
                    initialMood = JsonHelpers.asInt(body["initial_mood"]) ?: 5,
                    primaryEmotion = JsonHelpers.asString(body["primary_emotion"]) ?: "Neutral",
                    emotionIntensityInitial = JsonHelpers.asInt(body["emotion_intensity_initial"]) ?: 50,
                    energyLevel = JsonHelpers.asInt(body["energy_level"]),
                    situation = JsonHelpers.asString(body["situation"]),
                    automaticThought = JsonHelpers.asString(body["automatic_thought"]),
                    beliefInitial = JsonHelpers.asInt(body["belief_initial"]),
                    distortions = JsonHelpers.asStringList(body["distortions"]),
                    evidenceFor = JsonHelpers.asString(body["evidence_for"]),
                    evidenceAgainst = JsonHelpers.asString(body["evidence_against"]),
                    alternativeThought = JsonHelpers.asString(body["alternative_thought"]),
                    beliefFinal = JsonHelpers.asInt(body["belief_final"]),
                    finalMood = JsonHelpers.asInt(body["final_mood"]),
                    emotionIntensityFinal = JsonHelpers.asInt(body["emotion_intensity_final"]),
                    actionPlan = JsonHelpers.asString(body["action_plan"]),
                    techniqueUsed = JsonHelpers.asString(body["technique_used"]),
                    techniqueDetails = JsonHelpers.asJsonOrString(body["technique_details"]),
                    tags = JsonHelpers.asStringList(body["tags"]),
                    notes = JsonHelpers.asString(body["notes"]),
                )
                val id = store.saveEntry(entry)
                val saved = store.getEntry(id) ?: entry
                sendJson(output, 201, saved.toApiMap())
            }

            path.startsWith("/api/entries/") -> {
                val idStr = path.removePrefix("/api/entries/").trim('/')
                val id = idStr.toLongOrNull()
                if (id == null) {
                    sendJson(output, 400, linkedMapOf("error" to "Invalid entry ID"))
                    return
                }
                when (method) {
                    "GET" -> {
                        val entry = store.getEntry(id)
                        if (entry == null) {
                            sendJson(output, 404, linkedMapOf("error" to "Entry not found"))
                        } else {
                            sendJson(output, 200, entry.toApiMap())
                        }
                    }
                    "PUT" -> {
                        val existing = store.getEntry(id)
                        if (existing == null) {
                            sendJson(output, 404, linkedMapOf("error" to "Entry not found"))
                        } else {
                            JsonHelpers.asString(body["timestamp"])?.let { existing.timestamp = it }
                            JsonHelpers.asString(body["entry_type"])?.let { existing.entryType = it }
                            JsonHelpers.asInt(body["initial_mood"])?.let { existing.initialMood = it }
                            JsonHelpers.asString(body["primary_emotion"])?.let { existing.primaryEmotion = it }
                            JsonHelpers.asInt(body["emotion_intensity_initial"])?.let { existing.emotionIntensityInitial = it }
                            if (body.containsKey("energy_level")) existing.energyLevel = JsonHelpers.asInt(body["energy_level"])
                            if (body.containsKey("situation")) existing.situation = JsonHelpers.asString(body["situation"])
                            if (body.containsKey("automatic_thought")) existing.automaticThought = JsonHelpers.asString(body["automatic_thought"])
                            if (body.containsKey("belief_initial")) existing.beliefInitial = JsonHelpers.asInt(body["belief_initial"])
                            if (body.containsKey("distortions")) existing.distortions = JsonHelpers.asStringList(body["distortions"])
                            if (body.containsKey("evidence_for")) existing.evidenceFor = JsonHelpers.asString(body["evidence_for"])
                            if (body.containsKey("evidence_against")) existing.evidenceAgainst = JsonHelpers.asString(body["evidence_against"])
                            if (body.containsKey("alternative_thought")) existing.alternativeThought = JsonHelpers.asString(body["alternative_thought"])
                            if (body.containsKey("belief_final")) existing.beliefFinal = JsonHelpers.asInt(body["belief_final"])
                            if (body.containsKey("final_mood")) existing.finalMood = JsonHelpers.asInt(body["final_mood"])
                            if (body.containsKey("emotion_intensity_final")) existing.emotionIntensityFinal = JsonHelpers.asInt(body["emotion_intensity_final"])
                            if (body.containsKey("action_plan")) existing.actionPlan = JsonHelpers.asString(body["action_plan"])
                            if (body.containsKey("technique_used")) existing.techniqueUsed = JsonHelpers.asString(body["technique_used"])
                            if (body.containsKey("technique_details")) existing.techniqueDetails = JsonHelpers.asJsonOrString(body["technique_details"])
                            if (body.containsKey("tags")) existing.tags = JsonHelpers.asStringList(body["tags"])
                            if (body.containsKey("notes")) existing.notes = JsonHelpers.asString(body["notes"])
                            store.updateEntry(existing)
                            sendJson(output, 200, (store.getEntry(id) ?: existing).toApiMap())
                        }
                    }
                    "DELETE" -> {
                        val ok = store.deleteEntry(id)
                        if (ok) sendJson(output, 200, linkedMapOf("status" to "deleted", "id" to id))
                        else sendJson(output, 404, linkedMapOf("error" to "Entry not found"))
                    }
                    else -> sendJson(output, 405, linkedMapOf("error" to "Method not allowed"))
                }
            }

            path == "/api/stats" && method == "GET" -> {
                val stats = ClinicalLogic.calculateSummaryStats(
                    entries = store.getAllEntries(includeDeleted = false),
                    experiments = store.listExperiments(),
                    ladders = store.listLadders(),
                    catalogProvider = catalogProvider,
                )
                sendJson(output, 200, stats)
            }

            path == "/api/distortions" && method == "GET" -> sendJson(output, 200, catalogProvider.getDistortions())
            path == "/api/emotions" && method == "GET" -> sendJson(output, 200, catalogProvider.getEmotions())
            path == "/api/methods" && method == "GET" -> sendJson(output, 200, catalogProvider.getMethods())
            path == "/api/das/questions" && method == "GET" -> sendJson(output, 200, catalogProvider.getDasQuestions())

            path == "/api/das" && method == "GET" -> {
                sendJson(output, 200, store.listDas().map { it.toApiMap() })
            }

            path == "/api/das" && method == "POST" -> {
                @Suppress("UNCHECKED_CAST")
                val rawScores = (body["scores"] as? Map<String, Any?>) ?: emptyMap()
                val intScores = rawScores.mapNotNull { (k, v) ->
                    val iv = JsonHelpers.asInt(v)
                    if (iv != null) k to iv else null
                }.toMap()
                val totalScore = JsonHelpers.asInt(body["total_score"]) ?: intScores.values.sum()
                val topVuln = JsonHelpers.asString(body["top_vulnerabilities"])
                    ?: ClinicalLogic.computeDasVulnerabilities(intScores, catalogProvider.getDasQuestions())
                val assessment = DASAssessment(
                    timestamp = JsonHelpers.asString(body["timestamp"]) ?: TimeUtils.localNowIso(),
                    scoresJson = LeaheJson.gson.toJson(intScores),
                    totalScore = totalScore,
                    topVulnerabilities = topVuln,
                    notes = JsonHelpers.asString(body["notes"]),
                )
                val id = store.saveDas(assessment)
                sendJson(output, 201, linkedMapOf("id" to id, "status" to "created"))
            }

            path == "/api/experiments" && method == "GET" -> {
                sendJson(output, 200, store.listExperiments().map { it.toApiMap() })
            }

            path == "/api/experiments" && method == "POST" -> {
                val exp = BehavioralExperiment(
                    title = JsonHelpers.asString(body["title"]) ?: "",
                    fearPrediction = JsonHelpers.asString(body["fear_prediction"]) ?: "",
                    predictedBelief = JsonHelpers.asInt(body["predicted_belief"]) ?: 80,
                    experimentPlan = JsonHelpers.asString(body["experiment_plan"]) ?: "",
                    notes = JsonHelpers.asString(body["notes"]),
                )
                val id = store.saveExperiment(exp)
                sendJson(output, 201, linkedMapOf("id" to id, "status" to "created"))
            }

            path.matches(Regex("^/api/experiments/\\d+/complete$")) && method == "POST" -> {
                val id = path.split('/')[3].toLong()
                val updated = store.completeExperiment(
                    id = id,
                    actualOutcome = JsonHelpers.asString(body["actual_outcome"]) ?: "",
                    actualSeverity = JsonHelpers.asInt(body["actual_severity"]) ?: 0,
                    fearRealized = JsonHelpers.asBool(body["fear_realized"]) ?: false,
                    conclusion = JsonHelpers.asString(body["conclusion"]) ?: "",
                )
                if (updated == null) sendJson(output, 404, linkedMapOf("error" to "Experiment not found"))
                else sendJson(output, 200, linkedMapOf("status" to "completed", "id" to id))
            }

            path.matches(Regex("^/api/experiments/\\d+$")) && method == "DELETE" -> {
                val id = path.split('/')[3].toLong()
                if (store.deleteExperiment(id)) sendJson(output, 200, linkedMapOf("status" to "deleted", "id" to id))
                else sendJson(output, 404, linkedMapOf("error" to "Experiment not found"))
            }

            path == "/api/tasks" && method == "GET" -> {
                sendJson(output, 200, store.listTasks().map { it.toApiMap() })
            }

            path == "/api/tasks" && method == "POST" -> {
                val task = AntiProcrastinationTask(
                    taskName = JsonHelpers.asString(body["task_name"]) ?: "",
                    predictedDifficulty = JsonHelpers.asInt(body["predicted_difficulty"]) ?: 50,
                    predictedPleasure = JsonHelpers.asInt(body["predicted_pleasure"]) ?: 50,
                    notes = JsonHelpers.asString(body["notes"]),
                )
                val id = store.saveTask(task)
                sendJson(output, 201, linkedMapOf("id" to id, "status" to "created"))
            }

            path.matches(Regex("^/api/tasks/\\d+/complete$")) && method == "POST" -> {
                val id = path.split('/')[3].toLong()
                val updated = store.completeTask(
                    id = id,
                    actualDifficulty = JsonHelpers.asInt(body["actual_difficulty"]) ?: 50,
                    actualPleasure = JsonHelpers.asInt(body["actual_pleasure"]) ?: 50,
                    notes = JsonHelpers.asString(body["notes"]),
                )
                if (updated == null) sendJson(output, 404, linkedMapOf("error" to "Task not found"))
                else sendJson(output, 200, linkedMapOf("status" to "completed", "id" to id))
            }

            path.matches(Regex("^/api/tasks/\\d+$")) && method == "DELETE" -> {
                val id = path.split('/')[3].toLong()
                if (store.deleteTask(id)) sendJson(output, 200, linkedMapOf("status" to "deleted", "id" to id))
                else sendJson(output, 404, linkedMapOf("error" to "Task not found"))
            }

            path == "/api/ladders" && method == "GET" -> {
                sendJson(output, 200, store.listLadders().map { it.toApiMap() })
            }

            path == "/api/ladders" && method == "POST" -> {
                val ladder = ExposureLadder(
                    fearTheme = JsonHelpers.asString(body["fear_theme"]) ?: "",
                    notes = JsonHelpers.asString(body["notes"]),
                )
                val id = store.saveLadder(ladder)
                sendJson(output, 201, linkedMapOf("id" to id, "status" to "created"))
            }

            path == "/api/ladders/build" && method == "POST" -> {
                val ladder = ExposureLadder(
                    fearTheme = JsonHelpers.asString(body["fear_theme"]) ?: "",
                    notes = JsonHelpers.asString(body["notes"]),
                )
                val ladderId = store.saveLadder(ladder)
                @Suppress("UNCHECKED_CAST")
                val rawSteps = (body["steps"] as? List<Map<String, Any?>>).orEmpty()
                val sortedSteps = rawSteps.sortedBy { JsonHelpers.asInt(it["target_suds"]) ?: 50 }
                var count = 0
                for ((idx, sMap) in sortedSteps.withIndex()) {
                    val step = ExposureStep(
                        ladderId = ladderId,
                        ladderUuid = ladder.uuid,
                        stepOrder = JsonHelpers.asInt(sMap["step_order"]) ?: (idx + 1),
                        description = JsonHelpers.asString(sMap["description"]) ?: "",
                        targetSuds = JsonHelpers.asInt(sMap["target_suds"]) ?: 50,
                        notes = JsonHelpers.asString(sMap["notes"]),
                    )
                    store.saveExposureStep(step)
                    count++
                }
                sendJson(output, 201, linkedMapOf("id" to ladderId, "status" to "created", "steps_count" to count))
            }

            path.matches(Regex("^/api/ladders/\\d+/steps$")) && method == "POST" -> {
                val ladderId = path.split('/')[3].toLong()
                val ladder = store.getLadder(ladderId)
                if (ladder == null) {
                    sendJson(output, 404, linkedMapOf("error" to "Ladder not found"))
                } else {
                    val step = ExposureStep(
                        ladderId = ladderId,
                        ladderUuid = ladder.uuid,
                        stepOrder = JsonHelpers.asInt(body["step_order"]) ?: (ladder.steps.size + 1),
                        description = JsonHelpers.asString(body["description"]) ?: "",
                        targetSuds = JsonHelpers.asInt(body["target_suds"]) ?: 50,
                        notes = JsonHelpers.asString(body["notes"]),
                    )
                    val id = store.saveExposureStep(step)
                    sendJson(output, 201, linkedMapOf("id" to id, "status" to "created"))
                }
            }

            path.matches(Regex("^/api/ladders/\\d+$")) && method == "DELETE" -> {
                val id = path.split('/')[3].toLong()
                if (store.deleteLadder(id)) sendJson(output, 200, linkedMapOf("status" to "deleted", "id" to id))
                else sendJson(output, 404, linkedMapOf("error" to "Ladder not found"))
            }

            path.matches(Regex("^/api/exposure-steps/\\d+/practice$")) && method == "POST" -> {
                val stepId = path.split('/')[3].toLong()
                val preSuds = JsonHelpers.asInt(body["pre_suds"]) ?: 50
                val postSuds = JsonHelpers.asInt(body["post_suds"]) ?: 30
                val stepNotes = JsonHelpers.asString(body["notes"])
                val updated = store.practiceExposureStep(stepId, preSuds, postSuds, stepNotes)
                if (updated == null) sendJson(output, 404, linkedMapOf("error" to "Exposure step not found"))
                else sendJson(output, 200, linkedMapOf("status" to "updated", "id" to stepId, "is_mastered" to updated.isMastered))
            }

            path.matches(Regex("^/api/exposure-steps/\\d+$")) && method == "DELETE" -> {
                val id = path.split('/')[3].toLong()
                if (store.deleteExposureStep(id)) sendJson(output, 200, linkedMapOf("status" to "deleted", "id" to id))
                else sendJson(output, 404, linkedMapOf("error" to "Exposure step not found"))
            }

            path == "/api/actions" && method == "GET" -> {
                val isDoneParam = query["is_done"]?.let {
                    when (it.lowercase()) {
                        "true", "1" -> true
                        "false", "0" -> false
                        else -> null
                    }
                }
                sendJson(output, 200, store.listActions(isDoneParam).map { it.toApiMap() })
            }

            path == "/api/actions" && method == "POST" -> {
                val action = ActionItem(
                    actionText = JsonHelpers.asString(body["action_text"]) ?: "",
                    entryId = JsonHelpers.asLong(body["entry_id"]),
                )
                val id = store.saveAction(action)
                sendJson(output, 201, linkedMapOf("id" to id, "status" to "created"))
            }

            path.matches(Regex("^/api/actions/\\d+/toggle$")) && method == "POST" -> {
                val id = path.split('/')[3].toLong()
                val done = JsonHelpers.asBool(body["done"]) ?: true
                if (store.markActionDone(id, done)) sendJson(output, 200, linkedMapOf("status" to "updated", "id" to id, "is_done" to done))
                else sendJson(output, 404, linkedMapOf("error" to "Action not found"))
            }

            path.matches(Regex("^/api/actions/\\d+$")) && method == "DELETE" -> {
                val id = path.split('/')[3].toLong()
                if (store.deleteAction(id)) sendJson(output, 200, linkedMapOf("status" to "deleted", "id" to id))
                else sendJson(output, 404, linkedMapOf("error" to "Action not found"))
            }

            path == "/api/verify" && method == "GET" -> {
                sendJson(output, 200, ClinicalLogic.computeVerifyAudit(store))
            }

            path == "/api/evaluate-thought" && method == "POST" -> {
                val report = ClinicalLogic.evaluateRationalResponse(
                    automaticThought = JsonHelpers.asString(body["automatic_thought"]) ?: "",
                    alternativeThought = JsonHelpers.asString(body["alternative_thought"]) ?: "",
                    beliefFinal = JsonHelpers.asInt(body["belief_final"]) ?: 0,
                    beliefInitial = JsonHelpers.asInt(body["belief_initial"]),
                    distortions = JsonHelpers.asStringList(body["distortions"]),
                )
                sendJson(output, 200, report)
            }

            path == "/api/backup" && method == "GET" -> {
                sendJson(output, 200, store.backupAll())
            }

            path == "/api/export/markdown" && method == "GET" -> {
                val md = renderEntriesMarkdown(store.getAllEntries(includeDeleted = false))
                sendResponse(
                    output,
                    200,
                    "text/markdown; charset=utf-8",
                    md.toByteArray(StandardCharsets.UTF_8),
                    mapOf("Content-Disposition" to "attachment; filename=\"leahe-cbt-report.md\""),
                )
            }

            path == "/api/restore" && method == "POST" -> {
                val stats = store.restoreAll(body)
                sendJson(output, 200, linkedMapOf("status" to "restored", "stats" to stats))
            }

            path == "/api/demo/seed" && method == "POST" -> {
                sendJson(output, 200, ClinicalLogic.seedClinicalDemoData(store))
            }

            path == "/api/demo/clear" && method == "POST" -> {
                val count = store.clearAllSoftDelete()
                sendJson(output, 200, linkedMapOf("status" to "cleared", "tombstones_created" to count))
            }

            path == "/api/notes" && method == "GET" -> {
                val entries = store.getAllEntries(includeDeleted = false).reversed()
                val dir = notesDir
                val dirFiles = if (dir != null && dir.exists()) {
                    dir.listFiles { f -> f.isFile && f.name.endsWith(".md") }?.sortedByDescending { it.name }.orEmpty()
                } else emptyList()

                val noteList = mutableListOf<Map<String, Any?>>()
                val seenUuids = HashSet<String>()

                for (f in dirFiles) {
                    val content = try { f.readText(StandardCharsets.UTF_8) } catch (_: Exception) { continue }
                    val (fm, _) = PortableStore.parseMarkdownWithFrontmatter(content)
                    val parsed = PortableStore.markdownToEntry(content, f.name)
                    val parsedMap = parseNoteStructured(content, f.name)
                    seenUuids.add(parsed.uuid.lowercase())
                    val topTitle = JsonHelpers.asString(fm["situation"])
                        ?: JsonHelpers.asString(fm["title"])
                        ?: JsonHelpers.asString(fm["task_name"])
                        ?: parsed.situation
                        ?: f.name.removeSuffix(".md")
                    val topType = JsonHelpers.asString(fm["type"])
                        ?: JsonHelpers.asString(fm["entry_type"])
                        ?: (if (fm.isEmpty()) "note" else parsed.entryType)
                    noteList.add(
                        linkedMapOf(
                            "filename" to f.name,
                            "title" to topTitle,
                            "timestamp" to (JsonHelpers.asString(fm["timestamp"]) ?: if (fm.isEmpty()) "" else parsed.timestamp),
                            "type" to topType,
                            "initial_mood" to JsonHelpers.asInt(fm["initial_mood"]),
                            "primary_emotion" to JsonHelpers.asString(fm["primary_emotion"]),
                            "tags" to parsed.tags,
                            "uuid" to JsonHelpers.asString(fm["uuid"])?.ifBlank { null },
                            "content" to content,
                            "parsed" to parsedMap,
                        ),
                    )
                }

                for (e in entries) {
                    if (!seenUuids.contains(e.uuid.lowercase())) {
                        val fname = PortableStore.noteFilename(e, useUuid8 = false)
                        val content = PortableStore.entryToMarkdown(e)
                        noteList.add(
                            linkedMapOf(
                                "filename" to fname,
                                "title" to (e.situation ?: "Entry #${e.id ?: e.uuid.take(8)}"),
                                "timestamp" to e.timestamp,
                                "type" to e.entryType,
                                "initial_mood" to e.initialMood,
                                "primary_emotion" to e.primaryEmotion,
                                "tags" to e.tags,
                                "uuid" to e.uuid,
                                "content" to content,
                                "parsed" to parseNoteStructured(content, fname),
                            ),
                        )
                    }
                }
                sendJson(output, 200, linkedMapOf("notes" to noteList, "notes_dir" to (dir?.absolutePath ?: "")))
            }

            path == "/api/notes" && method == "POST" -> {
                val title = JsonHelpers.asString(body["title"]) ?: "Reflection Note"
                val contentText = JsonHelpers.asString(body["content"]) ?: ""
                val mood = JsonHelpers.asInt(body["mood"]) ?: 5
                val emotion = JsonHelpers.asString(body["emotion"]) ?: "Neutral"
                val intensity = JsonHelpers.asInt(body["intensity"]) ?: 50
                val energy = JsonHelpers.asInt(body["energy"])
                val tags = JsonHelpers.asStringList(body["tags"])
                val incomingUuid = JsonHelpers.asString(body["uuid"])?.lowercase()?.takeIf { it.isNotBlank() }

                val existing = incomingUuid?.let { store.getEntryByUuid(it) }
                val entry: MoodEntry
                if (existing != null) {
                    existing.situation = title
                    existing.notes = contentText
                    existing.initialMood = mood
                    existing.primaryEmotion = emotion
                    existing.emotionIntensityInitial = intensity
                    existing.energyLevel = energy
                    if (tags.isNotEmpty()) existing.tags = tags
                    store.updateEntry(existing)
                    entry = store.getEntry(existing.id!!) ?: existing
                } else {
                    entry = MoodEntry(
                        uuid = incomingUuid ?: TimeUtils.newUuid(),
                        entryType = "quick",
                        initialMood = mood,
                        primaryEmotion = emotion,
                        emotionIntensityInitial = intensity,
                        energyLevel = energy,
                        situation = title,
                        tags = tags,
                        notes = contentText,
                    )
                    val id = store.saveEntry(entry)
                    entry.id = id
                }

                val fname = PortableStore.noteFilename(entry, useUuid8 = false)
                notesDir?.let { dir ->
                    if (!dir.exists()) dir.mkdirs()
                    PortableStore.atomicWriteText(File(dir, fname), PortableStore.entryToMarkdown(entry))
                }
                sendJson(
                    output,
                    201,
                    linkedMapOf(
                        "id" to entry.id,
                        "uuid" to entry.uuid,
                        "filename" to fname,
                        "status" to "saved",
                    ),
                )
            }

            path.startsWith("/api/notes/") -> {
                val rawName = URLDecoder.decode(path.removePrefix("/api/notes/").trim('/'), StandardCharsets.UTF_8)
                if (rawName.isEmpty() || rawName.contains("..") || rawName.contains('/')) {
                    sendJson(output, 400, linkedMapOf("error" to "Invalid note filename"))
                    return
                }
                val dir = notesDir
                val targetFile = dir?.let { File(it, rawName) }
                when (method) {
                    "GET" -> {
                        val content = if (targetFile != null && targetFile.exists() && targetFile.isFile) {
                            targetFile.readText(StandardCharsets.UTF_8)
                        } else {
                            store.getAllEntries(includeDeleted = false)
                                .firstOrNull { PortableStore.noteFilename(it, useUuid8 = false) == rawName }
                                ?.let { PortableStore.entryToMarkdown(it) }
                        }
                        if (content == null) {
                            sendJson(output, 404, linkedMapOf("error" to "Note not found"))
                        } else {
                            val (fm, _) = PortableStore.parseMarkdownWithFrontmatter(content)
                            val parsed = PortableStore.markdownToEntry(content, rawName)
                            val parsedMap = parseNoteStructured(content, rawName)
                            val topTitle = JsonHelpers.asString(fm["situation"])
                                ?: JsonHelpers.asString(fm["title"])
                                ?: JsonHelpers.asString(fm["task_name"])
                                ?: parsed.situation
                                ?: rawName.removeSuffix(".md")
                            val topType = JsonHelpers.asString(fm["type"])
                                ?: JsonHelpers.asString(fm["entry_type"])
                                ?: (if (fm.isEmpty()) "note" else parsed.entryType)
                            sendJson(
                                output,
                                200,
                                linkedMapOf(
                                    "filename" to rawName,
                                    "title" to topTitle,
                                    "timestamp" to (JsonHelpers.asString(fm["timestamp"]) ?: if (fm.isEmpty()) "" else parsed.timestamp),
                                    "type" to topType,
                                    "initial_mood" to JsonHelpers.asInt(fm["initial_mood"]),
                                    "primary_emotion" to JsonHelpers.asString(fm["primary_emotion"]),
                                    "tags" to parsed.tags,
                                    "uuid" to (JsonHelpers.asString(fm["uuid"])?.ifBlank { null } ?: parsed.uuid),
                                    "content" to content,
                                    "parsed" to parsedMap,
                                ),
                            )
                        }
                    }
                    "PUT" -> {
                        val structuredKeys = setOf(
                            "parsed", "title", "situation", "initial_mood", "final_mood",
                            "primary_emotion", "emotion_intensity_initial", "emotion_intensity_final",
                            "energy_level", "automatic_thought", "belief_initial", "distortions",
                            "evidence_for", "evidence_against", "alternative_thought", "belief_final",
                            "action_plan", "technique_used", "tags", "notes", "entry_type", "type",
                        )
                        val hasStructured = structuredKeys.any { body.containsKey(it) }
                        if (body["content"] != null && !hasStructured) {
                            val newContent = JsonHelpers.asString(body["content"]) ?: ""
                            if (dir != null) {
                                if (!dir.exists()) dir.mkdirs()
                                PortableStore.atomicWriteText(File(dir, rawName), newContent)
                            }
                            val parsed = PortableStore.markdownToEntry(newContent, rawName)
                            val existing = store.getEntryByUuid(parsed.uuid)
                            if (existing != null) {
                                parsed.id = existing.id
                                store.updateEntry(parsed)
                            } else {
                                store.saveEntry(parsed)
                            }
                            sendJson(output, 200, linkedMapOf("status" to "saved", "filename" to rawName, "uuid" to parsed.uuid))
                            return
                        }
                        if (!hasStructured) {
                            sendJson(output, 400, linkedMapOf("error" to "content or structured fields required"))
                            return
                        }

                        val existingContent = if (targetFile != null && targetFile.exists() && targetFile.isFile) {
                            targetFile.readText(StandardCharsets.UTF_8)
                        } else {
                            store.getAllEntries(includeDeleted = false)
                                .firstOrNull { PortableStore.noteFilename(it, useUuid8 = false) == rawName }
                                ?.let { PortableStore.entryToMarkdown(it) }
                        }
                        if (existingContent == null) {
                            sendJson(output, 404, linkedMapOf("error" to "Note not found"))
                            return
                        }

                        val (fm, bodyMd) = PortableStore.parseMarkdownWithFrontmatter(existingContent)
                        val updates = LinkedHashMap<String, Any?>()
                        @Suppress("UNCHECKED_CAST")
                        (body["parsed"] as? Map<String, Any?>)?.let { updates.putAll(it) }
                        for (k in structuredKeys) {
                            if (k != "parsed" && body.containsKey(k)) {
                                updates[k] = body[k]
                            }
                        }
                        if (updates.containsKey("title") && !updates.containsKey("situation")) {
                            updates["situation"] = updates["title"]
                        }

                        val fmType = JsonHelpers.asString(fm["type"]) ?: JsonHelpers.asString(fm["entry_type"])
                        if (fmType == "pleasure_prediction" || fmType == "behavioral_experiment") {
                            val updatedFm = LinkedHashMap<String, Any?>(fm)
                            var updatedBody = bodyMd
                            if (updates.containsKey("notes")) {
                                val cleanNotes = JsonHelpers.asString(updates["notes"])?.trim()?.takeIf { it.isNotEmpty() }
                                if (cleanNotes != null) {
                                    updatedFm["notes"] = cleanNotes
                                } else {
                                    updatedFm.remove("notes")
                                }
                                updatedBody = if (fmType == "pleasure_prediction") {
                                    replaceOrRemoveMarkdownSection(
                                        updatedBody,
                                        listOf("notes", "reflection"),
                                        "Notes & Reflection",
                                        cleanNotes,
                                    )
                                } else {
                                    replaceOrRemoveMarkdownSection(
                                        updatedBody,
                                        listOf("notes"),
                                        "Notes",
                                        cleanNotes,
                                    )
                                }
                            }
                            if (fmType == "pleasure_prediction") {
                                val newName = (JsonHelpers.asString(updates["situation"]) ?: JsonHelpers.asString(updates["task_name"]))
                                    ?.trim()?.takeIf { it.isNotEmpty() }
                                if (newName != null) {
                                    updatedFm["task_name"] = newName
                                    updatedBody = replaceH1Heading(updatedBody, "Pleasure Prediction: $newName")
                                }
                            } else {
                                val newTitle = (JsonHelpers.asString(updates["situation"]) ?: JsonHelpers.asString(updates["title"]))
                                    ?.trim()?.takeIf { it.isNotEmpty() }
                                if (newTitle != null) {
                                    updatedFm["title"] = newTitle
                                    updatedBody = replaceH1Heading(updatedBody, "Behavioral Experiment: $newTitle")
                                }
                            }
                            updatedFm["updated_at"] = TimeUtils.utcNowIso()
                            val yamlHdr = serializeFrontmatter(updatedFm)
                            val newMd = if (updatedBody.isNotEmpty()) {
                                "---\n$yamlHdr\n---\n\n$updatedBody\n"
                            } else {
                                "---\n$yamlHdr\n---\n"
                            }
                            if (dir != null) {
                                if (!dir.exists()) dir.mkdirs()
                                PortableStore.atomicWriteText(File(dir, rawName), newMd)
                            }
                            sendJson(
                                output,
                                200,
                                linkedMapOf(
                                    "status" to "saved",
                                    "filename" to rawName,
                                    "uuid" to JsonHelpers.asString(updatedFm["uuid"]),
                                    "content" to newMd,
                                    "parsed" to parseNoteStructured(newMd, rawName),
                                ),
                            )
                            return
                        }

                        val updEntryType = JsonHelpers.asString(updates["entry_type"])
                        val updType = JsonHelpers.asString(updates["type"])
                        if (fm.isEmpty() && (updEntryType.isNullOrBlank() || updEntryType == "note") && (updType.isNullOrBlank() || updType == "note")) {
                            val (oldTitle, oldBodyRest, hadH1) = splitFreeformMarkdown(bodyMd, rawName.removeSuffix(".md"))
                            val editTitle = JsonHelpers.asString(updates["situation"])?.trim()?.takeIf { it.isNotEmpty() }
                            val newTitle = editTitle ?: oldTitle
                            var newBody = if (updates.containsKey("notes")) {
                                JsonHelpers.asString(updates["notes"])?.trim().orEmpty()
                            } else {
                                oldBodyRest
                            }
                            val newMd = if (hadH1 || editTitle != null) {
                                val trimmedBody = newBody.trimStart()
                                if (trimmedBody.startsWith("# ") && !trimmedBody.startsWith("## ")) {
                                    newBody = splitFreeformMarkdown(newBody, newTitle).second
                                }
                                if (newBody.isNotEmpty()) "# $newTitle\n\n$newBody\n" else "# $newTitle\n"
                            } else {
                                if (newBody.isNotEmpty()) "$newBody\n" else ""
                            }
                            if (dir != null) {
                                if (!dir.exists()) dir.mkdirs()
                                PortableStore.atomicWriteText(File(dir, rawName), newMd)
                            }
                            sendJson(
                                output,
                                200,
                                linkedMapOf(
                                    "status" to "saved",
                                    "filename" to rawName,
                                    "uuid" to null,
                                    "content" to newMd,
                                    "parsed" to parseNoteStructured(newMd, rawName),
                                ),
                            )
                            return
                        }

                        val entry = PortableStore.markdownToEntry(existingContent, rawName)
                        val fmUuid = JsonHelpers.asString(fm["uuid"])?.lowercase()?.takeIf { it.isNotBlank() }
                        val fmId = JsonHelpers.asLong(fm["id"])
                        val dbEntry = fmUuid?.let { store.getEntryByUuid(it) } ?: fmId?.let { store.getEntry(it) }
                        if (dbEntry != null) {
                            entry.id = dbEntry.id
                            entry.uuid = dbEntry.uuid
                            entry.timestamp = dbEntry.timestamp
                            if (dbEntry.deviceId.isNotBlank()) entry.deviceId = dbEntry.deviceId
                            if (entry.techniqueDetails == null) entry.techniqueDetails = dbEntry.techniqueDetails
                            if (fm["type"] == null && fm["entry_type"] == null &&
                                !updates.containsKey("entry_type") && !updates.containsKey("type")
                            ) {
                                entry.entryType = dbEntry.entryType
                            }
                        } else if (fm.isEmpty() && !updates.containsKey("entry_type") && !updates.containsKey("type")) {
                            entry.entryType = "note"
                        }

                        fun optStr(k: String): String? = JsonHelpers.asString(updates[k])?.takeIf { it.isNotBlank() }
                        if (updates.containsKey("situation")) entry.situation = optStr("situation")
                        if (updates.containsKey("automatic_thought")) entry.automaticThought = optStr("automatic_thought")
                        if (updates.containsKey("evidence_for")) entry.evidenceFor = optStr("evidence_for")
                        if (updates.containsKey("evidence_against")) entry.evidenceAgainst = optStr("evidence_against")
                        if (updates.containsKey("alternative_thought")) entry.alternativeThought = optStr("alternative_thought")
                        if (updates.containsKey("action_plan")) entry.actionPlan = optStr("action_plan")
                        if (updates.containsKey("technique_used")) entry.techniqueUsed = optStr("technique_used")
                        if (updates.containsKey("notes")) entry.notes = optStr("notes")
                        if (updates.containsKey("primary_emotion")) {
                            JsonHelpers.asString(updates["primary_emotion"])?.trim()?.takeIf { it.isNotEmpty() }?.let {
                                entry.primaryEmotion = it
                            }
                        }
                        val newType = JsonHelpers.asString(updates["entry_type"]) ?: JsonHelpers.asString(updates["type"])
                        if (!newType.isNullOrBlank()) entry.entryType = newType

                        if (updates.containsKey("initial_mood")) {
                            JsonHelpers.asInt(updates["initial_mood"])?.let { entry.initialMood = it }
                        }
                        if (updates.containsKey("emotion_intensity_initial")) {
                            JsonHelpers.asInt(updates["emotion_intensity_initial"])?.let { entry.emotionIntensityInitial = it }
                        }
                        if (updates.containsKey("final_mood")) entry.finalMood = JsonHelpers.asInt(updates["final_mood"])
                        if (updates.containsKey("emotion_intensity_final")) {
                            entry.emotionIntensityFinal = JsonHelpers.asInt(updates["emotion_intensity_final"])
                        }
                        if (updates.containsKey("energy_level")) entry.energyLevel = JsonHelpers.asInt(updates["energy_level"])
                        if (updates.containsKey("belief_initial")) entry.beliefInitial = JsonHelpers.asInt(updates["belief_initial"])
                        if (updates.containsKey("belief_final")) entry.beliefFinal = JsonHelpers.asInt(updates["belief_final"])
                        if (updates.containsKey("distortions")) entry.distortions = JsonHelpers.asStringList(updates["distortions"])
                        if (updates.containsKey("tags")) entry.tags = JsonHelpers.asStringList(updates["tags"])

                        entry.updatedAt = TimeUtils.utcNowIso()
                        val savedEntry = if (dbEntry != null) {
                            store.updateEntry(entry)
                            store.getEntry(dbEntry.id!!) ?: entry
                        } else {
                            val newId = store.saveEntry(entry)
                            store.getEntry(newId) ?: entry
                        }
                        val newMd = PortableStore.entryToMarkdown(savedEntry)
                        if (dir != null) {
                            if (!dir.exists()) dir.mkdirs()
                            PortableStore.atomicWriteText(File(dir, rawName), newMd)
                        }
                        sendJson(
                            output,
                            200,
                            linkedMapOf(
                                "status" to "saved",
                                "filename" to rawName,
                                "uuid" to savedEntry.uuid,
                                "content" to newMd,
                                "parsed" to parseNoteStructured(newMd, rawName),
                            ),
                        )
                    }
                    "DELETE" -> {
                        var deleted = false
                        if (targetFile != null && targetFile.exists()) {
                            val content = try { targetFile.readText(StandardCharsets.UTF_8) } catch (_: Exception) { null }
                            if (content != null) {
                                val parsed = PortableStore.markdownToEntry(content, rawName)
                                store.getEntryByUuid(parsed.uuid)?.id?.let { store.deleteEntry(it) }
                            }
                            deleted = targetFile.delete()
                        } else {
                            val match = store.getAllEntries(includeDeleted = false)
                                .firstOrNull { PortableStore.noteFilename(it, useUuid8 = false) == rawName }
                            if (match?.id != null) {
                                deleted = store.deleteEntry(match.id!!)
                            }
                        }
                        if (deleted) sendJson(output, 200, linkedMapOf("status" to "deleted", "filename" to rawName))
                        else sendJson(output, 404, linkedMapOf("error" to "Note not found"))
                    }
                    else -> sendJson(output, 405, linkedMapOf("error" to "Method not allowed"))
                }
            }

            // --- Local Settings (never exposed in LAN mode) ---
            path == "/api/settings/local" && method == "GET" -> {
                sendJson(output, 200, localSettingsPayload())
            }

            path == "/api/settings/local" && (method == "POST" || method == "PUT") -> {
                val cfg = store.getSyncConfig()
                @Suppress("UNCHECKED_CAST")
                (body["git"] as? Map<String, Any?>)?.let { g ->
                    JsonHelpers.asString(g["repo_dir"])?.let { cfg.git.repo_dir = it }
                    JsonHelpers.asString(g["remote_url"])?.let { cfg.git.remote_url = it }
                    JsonHelpers.asString(g["branch"])?.let { cfg.git.branch = it.ifBlank { "main" } }
                    JsonHelpers.asString(g["username"])?.let { cfg.git.username = it }
                    JsonHelpers.asString(g["author_name"])?.let { cfg.git.author_name = it }
                    JsonHelpers.asString(g["author_email"])?.let { cfg.git.author_email = it }
                    if (g.containsKey("token")) {
                        val tok = JsonHelpers.asString(g["token"])
                        if (tok != null) cfg.git.token = tok
                    } else if (JsonHelpers.asBool(g["clear_token"]) == true) {
                        cfg.git.token = ""
                    }
                    store.saveSyncConfig(cfg)
                }
                @Suppress("UNCHECKED_CAST")
                (body["ui"] as? Map<String, Any?>)?.let { uiIn ->
                    val uiCur = getUiPreferences().toMutableMap()
                    JsonHelpers.asString(uiIn["language"])?.takeIf { it.isNotBlank() }?.let { uiCur["language"] = it }
                    JsonHelpers.asString(uiIn["theme"])?.takeIf { it.isNotBlank() }?.let { uiCur["theme"] = it }
                    store.setSyncMeta("ui_preferences_json", LeaheJson.gson.toJson(uiCur))
                }
                sendJson(output, 200, localSettingsPayload())
            }

            // --- Sync Config & Trigger APIs ---
            path == "/api/sync/status" && method == "GET" -> {
                val cfg = store.getSyncConfig()
                val lanStatus = lanSyncManager?.getStatus() ?: linkedMapOf(
                    "running" to false,
                    "host" to "127.0.0.1",
                    "port" to cfg.lan.port,
                    "device_id" to store.getDeviceId(),
                    "device_name" to store.getDeviceName(),
                    "auth_required" to cfg.lan.token.isNotBlank(),
                )
                val out = cfg.toApiMap().toMutableMap()
                out["lan_server"] = lanStatus
                out["records_count"] = store.exportSyncRecords(includeDeleted = true).size
                sendJson(output, 200, out)
            }

            path == "/api/sync/config" && method == "GET" -> {
                sendJson(output, 200, store.getSyncConfig().toApiMap())
            }

            path == "/api/sync/config" && (method == "POST" || method == "PUT") -> {
                val cfg = store.getSyncConfig()
                JsonHelpers.asString(body["device_name"])?.takeIf { it.isNotBlank() }?.let { cfg.device_name = it }
                @Suppress("UNCHECKED_CAST")
                (body["git"] as? Map<String, Any?>)?.let { g ->
                    JsonHelpers.asString(g["repo_dir"])?.let { cfg.git.repo_dir = it }
                    JsonHelpers.asString(g["remote_url"])?.let { cfg.git.remote_url = it }
                    JsonHelpers.asString(g["branch"])?.takeIf { it.isNotBlank() }?.let { cfg.git.branch = it }
                    JsonHelpers.asString(g["username"])?.let { cfg.git.username = it }
                    JsonHelpers.asString(g["author_name"])?.let { cfg.git.author_name = it }
                    JsonHelpers.asString(g["author_email"])?.let { cfg.git.author_email = it }
                    JsonHelpers.asString(g["token"])?.takeIf { it.isNotEmpty() }?.let { cfg.git.token = it }
                        ?: run {
                            if (JsonHelpers.asBool(g["clear_token"]) == true) cfg.git.token = ""
                        }
                }
                @Suppress("UNCHECKED_CAST")
                (body["external"] as? Map<String, Any?>)?.let { ex ->
                    JsonHelpers.asString(ex["sync_dir"])?.let { cfg.external.sync_dir = it }
                    JsonHelpers.asString(ex["saf_uri"])?.let { cfg.external.saf_uri = it }
                }
                @Suppress("UNCHECKED_CAST")
                (body["lan"] as? Map<String, Any?>)?.let { l ->
                    JsonHelpers.asBool(l["enabled"])?.let { cfg.lan.enabled = it }
                    JsonHelpers.asInt(l["port"])?.takeIf { it > 0 }?.let { cfg.lan.port = it }
                    JsonHelpers.asString(l["token"])?.let { cfg.lan.token = it }
                    if (l.containsKey("peers")) cfg.lan.peers = JsonHelpers.asStringList(l["peers"])
                }
                store.saveSyncConfig(cfg)
                sendJson(output, 200, store.getSyncConfig().toApiMap())
            }

            path == "/api/sync" && method == "POST" -> {
                val syncResult = if (externalSyncManager != null) {
                    externalSyncManager.syncFolder()
                } else {
                    val dir = defaultExternalSyncDir ?: File(System.getProperty("java.io.tmpdir"), "leahe_sync")
                    PortableStore.reconcileDirectory(store, dir, notesDir)
                }
                sendJson(
                    output,
                    200,
                    linkedMapOf(
                        "status" to "synced",
                        "stats" to linkedMapOf(
                            "exported" to syncResult.exported,
                            "imported" to syncResult.imported,
                            "updated" to syncResult.updated,
                            "removed" to syncResult.tombstones_applied,
                        ),
                    ),
                )
            }

            path == "/api/sync/external" && method == "POST" -> {
                val rawReqDir = JsonHelpers.asString(body["sync_dir"])
                val safUri = JsonHelpers.asString(body["saf_uri"])
                val cfgDir = store.getSyncConfig().external.sync_dir
                val safeDir = resolveWritableDirPath(rawReqDir, defaultExternalSyncDir)
                    ?: resolveWritableDirPath(cfgDir, defaultExternalSyncDir)
                    ?: defaultExternalSyncDir?.absolutePath
                val syncResult = if (externalSyncManager != null) {
                    externalSyncManager.syncFolder(safeDir, safUri)
                } else {
                    val dir = File(safeDir ?: ".")
                    PortableStore.reconcileDirectory(store, dir, notesDir)
                }
                sendJson(output, 200, syncResult.toApiMap())
            }

            path == "/api/sync/git" && method == "POST" -> {
                val cfg = store.getSyncConfig()
                val reqRepoDir = resolveWritableDirPath(JsonHelpers.asString(body["repo_dir"]), defaultGitRepoDir)
                val cfgRepoDir = resolveWritableDirPath(cfg.git.repo_dir, defaultGitRepoDir)
                val repoDirPath = reqRepoDir
                    ?: cfgRepoDir
                    ?: defaultGitRepoDir?.absolutePath
                    ?: File(System.getProperty("java.io.tmpdir"), "leahe_git_repo").absolutePath
                val remoteUrl = JsonHelpers.asString(body["remote_url"]) ?: cfg.git.remote_url
                val branch = JsonHelpers.asString(body["branch"])?.takeIf { it.isNotBlank() } ?: cfg.git.branch
                val username = JsonHelpers.asString(body["username"]) ?: cfg.git.username
                val token = JsonHelpers.asString(body["token"])?.takeIf { it.isNotBlank() } ?: cfg.git.token
                val authorName = JsonHelpers.asString(body["author_name"]) ?: cfg.git.author_name
                val authorEmail = JsonHelpers.asString(body["author_email"]) ?: cfg.git.author_email
                val localOnly = JsonHelpers.asBool(body["local_only"]) ?: false

                val gitRes = gitClient.sync(
                    store = store,
                    repoDir = File(repoDirPath),
                    remoteUrl = remoteUrl,
                    branch = branch,
                    username = username,
                    token = token,
                    authorName = authorName,
                    authorEmail = authorEmail,
                    localOnly = localOnly,
                    notesDir = notesDir,
                )
                val code = if (gitRes.status == "error") 400 else 200
                sendJson(output, code, gitRes.toApiMap())
            }

            path == "/api/sync/lan/status" && method == "GET" -> {
                val status = lanSyncManager?.getStatus() ?: linkedMapOf(
                    "running" to false,
                    "host" to "127.0.0.1",
                    "port" to store.getSyncConfig().lan.port,
                    "device_id" to store.getDeviceId(),
                    "device_name" to store.getDeviceName(),
                    "auth_required" to store.getSyncConfig().lan.token.isNotBlank(),
                )
                sendJson(output, 200, status)
            }

            path == "/api/sync/lan/server" && method == "POST" -> {
                val enabled = JsonHelpers.asBool(body["enabled"]) ?: true
                val lanPort = JsonHelpers.asInt(body["port"]) ?: store.getSyncConfig().lan.port
                val lanToken = if (body.containsKey("token")) {
                    JsonHelpers.asString(body["token"]) ?: ""
                } else {
                    store.getSyncConfig().lan.token
                }
                val mgr = lanSyncManager
                if (mgr == null) {
                    sendJson(output, 501, linkedMapOf("error" to "LAN server manager unavailable"))
                } else {
                    val status = if (enabled) mgr.startLanServer(lanPort, lanToken) else mgr.stopLanServer()
                    sendJson(output, 200, status)
                }
            }

            path == "/api/sync/lan/peers" && method == "GET" -> {
                val peers = lanSyncManager?.getPeers()
                    ?: store.getSyncConfig().lan.peers.map {
                        linkedMapOf("device_id" to "", "device_name" to it, "url" to it, "last_seen" to "")
                    }
                sendJson(output, 200, linkedMapOf("peers" to peers))
            }

            path == "/api/sync/lan/sync" && method == "POST" -> {
                val peerUrl = JsonHelpers.asString(body["peer_url"]) ?: ""
                val token = JsonHelpers.asString(body["token"]) ?: store.getSyncConfig().lan.token
                val res = if (lanSyncManager != null) {
                    lanSyncManager.syncWithPeer(peerUrl, token)
                } else {
                    LanPeerSyncClient.syncWithPeer(store, peerUrl, token)
                }
                val statusCode = if (res["status"] == "error") 400 else 200
                sendJson(output, statusCode, res)
            }

            // --- LAN Sync Peer Protocol v1 ---
            path == "/api/sync/v1/info" && method == "GET" -> {
                val cfg = store.getSyncConfig()
                sendJson(
                    output,
                    200,
                    linkedMapOf(
                        "app" to "leahe",
                        "protocol" to 1,
                        "device_id" to store.getDeviceId(),
                        "device_name" to store.getDeviceName(),
                        "record_count" to store.exportSyncRecords(includeDeleted = true).size,
                        "auth_required" to cfg.lan.token.isNotBlank(),
                    ),
                )
            }

            path == "/api/sync/v1/manifest" && method == "GET" -> {
                val manifest = store.getSyncManifest()
                val recMap = LinkedHashMap<String, Map<String, Any?>>()
                for ((k, v) in manifest) {
                    recMap[k] = linkedMapOf(
                        "updated_at" to v.updated_at,
                        "device_id" to v.device_id,
                        "deleted" to v.deleted,
                    )
                }
                sendJson(
                    output,
                    200,
                    linkedMapOf(
                        "device_id" to store.getDeviceId(),
                        "records" to recMap,
                    ),
                )
            }

            path == "/api/sync/v1/pull" && method == "POST" -> {
                val keys = JsonHelpers.asStringList(body["keys"]).toSet()
                val all = store.exportSyncRecords(includeDeleted = true)
                val matched = if (keys.isEmpty()) {
                    all
                } else {
                    all.filter { keys.contains("${it.entity_type}:${it.uuid}") }
                }
                sendJson(
                    output,
                    200,
                    linkedMapOf("records" to matched.map { LeaheJson.envelopeToMap(it) }),
                )
            }

            path == "/api/sync/v1/push" && method == "POST" -> {
                @Suppress("UNCHECKED_CAST")
                val rawList = (body["records"] as? List<Map<String, Any?>>).orEmpty()
                val envelopes = rawList.mapNotNull { PortableStore.parseEnvelope(LeaheJson.gson.toJson(it)) }
                val stats = PortableStore.applySyncEnvelopes(store, envelopes)
                val merged = (stats["imported"] ?: 0) + (stats["updated"] ?: 0) + (stats["tombstones_applied"] ?: 0)
                sendJson(
                    output,
                    200,
                    linkedMapOf(
                        "accepted" to envelopes.size,
                        "merged" to merged,
                        "conflicts_resolved" to (stats["updated"] ?: 0),
                    ),
                )
            }

            else -> sendJson(output, 404, linkedMapOf("error" to "Unknown API endpoint: $method $path"))
        }
    }

    // --- Structured Notes & Local Settings Helpers ---

    private fun splitFreeformMarkdown(bodyMd: String, fallbackTitle: String): Triple<String, String, Boolean> {
        val lines = bodyMd.lines()
        for (idx in lines.indices) {
            val line = lines[idx]
            if (line.isBlank()) continue
            if (line.startsWith("# ") && !line.startsWith("## ")) {
                val title = line.substring(2).trim().ifEmpty { fallbackTitle }
                val rest = lines.subList(idx + 1, lines.size).joinToString("\n").trim()
                return Triple(title, rest, true)
            }
            break
        }
        return Triple(fallbackTitle, bodyMd.trim(), false)
    }

    private fun replaceH1Heading(bodyMd: String, newTitle: String): String {
        val lines = bodyMd.lines().toMutableList()
        for (idx in lines.indices) {
            val line = lines[idx]
            if (line.startsWith("# ") && !line.startsWith("## ")) {
                lines[idx] = "# $newTitle"
                return lines.joinToString("\n").trim()
            }
        }
        return bodyMd.trim()
    }

    private fun replaceOrRemoveMarkdownSection(
        bodyMd: String,
        matchHeaders: List<String>,
        headingTitle: String,
        newText: String?,
    ): String {
        val out = mutableListOf<String>()
        var skipping = false
        var replaced = false

        for (line in bodyMd.lines()) {
            if (line.startsWith("# ") || line.startsWith("## ")) {
                if (line.startsWith("## ")) {
                    val low = line.trimStart('#').trim().lowercase()
                    if (matchHeaders.any { low.contains(it) }) {
                        skipping = true
                        if (!replaced && !newText.isNullOrBlank()) {
                            while (out.isNotEmpty() && out.last().isEmpty()) {
                                out.removeAt(out.size - 1)
                            }
                            if (out.isNotEmpty()) out.add("")
                            out.add("## $headingTitle")
                            out.add("")
                            out.add(newText)
                            replaced = true
                        }
                        continue
                    }
                }
                if (skipping) skipping = false
            }
            if (skipping) continue
            out.add(line)
        }

        if (!replaced && !newText.isNullOrBlank()) {
            while (out.isNotEmpty() && out.last().isEmpty()) {
                out.removeAt(out.size - 1)
            }
            if (out.isNotEmpty()) out.add("")
            out.add("## $headingTitle")
            out.add("")
            out.add(newText)
        }

        return out.joinToString("\n").trim()
    }

    private fun yamlScalar(v: Any?): String {
        return when (v) {
            null -> "null"
            is Boolean, is Number -> v.toString()
            else -> {
                val s = v.toString()
                if (s.isEmpty()) return "\"\""
                val needsQuotes = s.any {
                    it in listOf(':', '#', '{', '}', '[', ']', ',', '&', '*', '?', '|', '-', '<', '>', '=', '!', '%', '@', '`', '"', '\'', '\n')
                } || s.startsWith(" ") || s.endsWith(" ")
                if (needsQuotes) {
                    "\"${s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n")}\""
                } else {
                    s
                }
            }
        }
    }

    private fun serializeFrontmatter(fm: Map<String, Any?>): String {
        val sb = StringBuilder()
        for ((k, v) in fm) {
            if (v is List<*>) {
                if (v.isEmpty()) {
                    sb.append(k).append(": []\n")
                } else {
                    sb.append(k).append(":\n")
                    for (item in v) {
                        sb.append("  - ").append(yamlScalar(item)).append('\n')
                    }
                }
            } else {
                sb.append(k).append(": ").append(yamlScalar(v)).append('\n')
            }
        }
        return sb.toString().trimEnd()
    }

    private fun extractMarkdownSection(bodyMd: String, headers: List<String>): String? {
        var capture = false
        val collected = mutableListOf<String>()
        for (line in bodyMd.lines()) {
            if (line.startsWith("#")) {
                if (capture) break
                val low = line.trimStart('#').trim().lowercase()
                if (headers.any { low.contains(it) }) {
                    capture = true
                }
                continue
            }
            if (capture) collected.add(line)
        }
        return collected.joinToString("\n").trim().takeIf { it.isNotEmpty() }
    }

    private fun parseNoteStructured(content: String, filename: String): Map<String, Any?> {
        val (fm, bodyMd) = PortableStore.parseMarkdownWithFrontmatter(content)
        val hasFm = fm.isNotEmpty()
        val rawType = JsonHelpers.asString(fm["type"]) ?: JsonHelpers.asString(fm["entry_type"])
        val stem = filename.removeSuffix(".md")

        if (rawType == "pleasure_prediction") {
            val notesVal = JsonHelpers.asString(fm["notes"])
                ?: extractMarkdownSection(bodyMd, listOf("notes", "reflection"))
            val taskFields = linkedMapOf<String, Any?>(
                "task_name" to (JsonHelpers.asString(fm["task_name"]) ?: stem),
                "status" to (JsonHelpers.asString(fm["status"]) ?: "pending"),
                "predicted_difficulty" to JsonHelpers.asInt(fm["predicted_difficulty"]),
                "predicted_pleasure" to JsonHelpers.asInt(fm["predicted_pleasure"]),
                "actual_difficulty" to JsonHelpers.asInt(fm["actual_difficulty"]),
                "actual_pleasure" to JsonHelpers.asInt(fm["actual_pleasure"]),
                "difficulty_delta" to JsonHelpers.asInt(fm["difficulty_delta"]),
                "pleasure_delta" to JsonHelpers.asInt(fm["pleasure_delta"]),
                "completed_at" to JsonHelpers.asString(fm["completed_at"]),
                "notes" to notesVal,
            )
            return linkedMapOf(
                "entry_type" to "pleasure_prediction",
                "timestamp" to (JsonHelpers.asString(fm["timestamp"]) ?: ""),
                "initial_mood" to null,
                "final_mood" to null,
                "mood_delta" to null,
                "primary_emotion" to null,
                "emotion_intensity_initial" to null,
                "emotion_intensity_final" to null,
                "energy_level" to null,
                "situation" to (JsonHelpers.asString(fm["task_name"]) ?: stem),
                "automatic_thought" to null,
                "belief_initial" to null,
                "distortions" to emptyList<String>(),
                "evidence_for" to null,
                "evidence_against" to null,
                "alternative_thought" to null,
                "belief_final" to null,
                "action_plan" to null,
                "technique_used" to null,
                "tags" to JsonHelpers.asStringList(fm["tags"]),
                "notes" to notesVal,
                "body_markdown" to bodyMd,
                "task_fields" to taskFields,
            )
        }

        if (rawType == "behavioral_experiment") {
            val notesVal = JsonHelpers.asString(fm["notes"])
                ?: extractMarkdownSection(bodyMd, listOf("notes"))
            val expFields = linkedMapOf<String, Any?>(
                "title" to (JsonHelpers.asString(fm["title"]) ?: stem),
                "fear_prediction" to (JsonHelpers.asString(fm["fear_prediction"]) ?: ""),
                "predicted_belief" to JsonHelpers.asInt(fm["predicted_belief"]),
                "experiment_plan" to (JsonHelpers.asString(fm["experiment_plan"]) ?: ""),
                "status" to (JsonHelpers.asString(fm["status"]) ?: "pending"),
                "actual_outcome" to JsonHelpers.asString(fm["actual_outcome"]),
                "actual_severity" to JsonHelpers.asInt(fm["actual_severity"]),
                "prediction_error" to JsonHelpers.asInt(fm["prediction_error"]),
                "fear_realized" to JsonHelpers.asBool(fm["fear_realized"]),
                "conclusion" to (JsonHelpers.asString(fm["conclusion"]) ?: extractMarkdownSection(bodyMd, listOf("conclusion"))),
                "completed_at" to JsonHelpers.asString(fm["completed_at"]),
                "notes" to notesVal,
            )
            return linkedMapOf(
                "entry_type" to "behavioral_experiment",
                "timestamp" to (JsonHelpers.asString(fm["timestamp"]) ?: ""),
                "initial_mood" to null,
                "final_mood" to null,
                "mood_delta" to null,
                "primary_emotion" to null,
                "emotion_intensity_initial" to null,
                "emotion_intensity_final" to null,
                "energy_level" to null,
                "situation" to (JsonHelpers.asString(fm["title"]) ?: stem),
                "automatic_thought" to null,
                "belief_initial" to null,
                "distortions" to emptyList<String>(),
                "evidence_for" to null,
                "evidence_against" to null,
                "alternative_thought" to null,
                "belief_final" to null,
                "action_plan" to null,
                "technique_used" to null,
                "tags" to JsonHelpers.asStringList(fm["tags"]),
                "notes" to notesVal,
                "body_markdown" to bodyMd,
                "experiment_fields" to expFields,
            )
        }

        if (!hasFm) {
            val (titleVal, bodyWithoutH1, _) = splitFreeformMarkdown(bodyMd, stem)
            val notesVal = bodyWithoutH1.ifBlank { bodyMd.trim() }.takeIf { it.isNotEmpty() }
            return linkedMapOf(
                "entry_type" to "note",
                "timestamp" to "",
                "initial_mood" to null,
                "final_mood" to null,
                "mood_delta" to null,
                "primary_emotion" to null,
                "emotion_intensity_initial" to null,
                "emotion_intensity_final" to null,
                "energy_level" to null,
                "situation" to titleVal,
                "automatic_thought" to null,
                "belief_initial" to null,
                "distortions" to emptyList<String>(),
                "evidence_for" to null,
                "evidence_against" to null,
                "alternative_thought" to null,
                "belief_final" to null,
                "action_plan" to null,
                "technique_used" to null,
                "tags" to emptyList<String>(),
                "notes" to notesVal,
                "body_markdown" to bodyMd,
            )
        }

        val entry = PortableStore.markdownToEntry(content, filename)

        return linkedMapOf(
            "entry_type" to (rawType ?: entry.entryType.ifBlank { "quick" }),
            "timestamp" to (JsonHelpers.asString(fm["timestamp"]) ?: entry.timestamp),
            "initial_mood" to entry.initialMood,
            "final_mood" to entry.finalMood,
            "mood_delta" to entry.moodDelta,
            "primary_emotion" to entry.primaryEmotion,
            "emotion_intensity_initial" to entry.emotionIntensityInitial,
            "emotion_intensity_final" to entry.emotionIntensityFinal,
            "energy_level" to entry.energyLevel,
            "situation" to (entry.situation ?: JsonHelpers.asString(fm["title"]) ?: stem),
            "automatic_thought" to entry.automaticThought,
            "belief_initial" to entry.beliefInitial,
            "distortions" to entry.distortions,
            "evidence_for" to entry.evidenceFor,
            "evidence_against" to entry.evidenceAgainst,
            "alternative_thought" to entry.alternativeThought,
            "belief_final" to entry.beliefFinal,
            "action_plan" to entry.actionPlan,
            "technique_used" to entry.techniqueUsed,
            "tags" to entry.tags,
            "notes" to entry.notes,
            "body_markdown" to bodyMd,
        )
    }

    private fun getUiPreferences(): Map<String, String> {
        val prefs = linkedMapOf("language" to "en", "theme" to "dark")
        val raw = store.getSyncMeta("ui_preferences_json")
        if (!raw.isNullOrBlank()) {
            try {
                val loaded: Map<String, Any?>? = LeaheJson.gson.fromJson(raw, LeaheJson.mapType)
                JsonHelpers.asString(loaded?.get("language"))?.takeIf { it.isNotBlank() }?.let { prefs["language"] = it }
                JsonHelpers.asString(loaded?.get("theme"))?.takeIf { it.isNotBlank() }?.let { prefs["theme"] = it }
            } catch (_: Exception) {
            }
        }
        return prefs
    }

    private fun localSettingsPayload(): Map<String, Any?> {
        val cfg = store.getSyncConfig()
        val tokenVal = cfg.git.token
        return linkedMapOf(
            "git" to linkedMapOf(
                "repo_dir" to cfg.git.repo_dir,
                "remote_url" to cfg.git.remote_url,
                "branch" to cfg.git.branch.ifBlank { "main" },
                "username" to cfg.git.username,
                "author_name" to cfg.git.author_name,
                "author_email" to cfg.git.author_email,
                "token" to tokenVal,
                "has_token" to tokenVal.isNotBlank(),
            ),
            "ui" to getUiPreferences(),
        )
    }

    // --- HTTP Wire Helpers ---

    private fun readUntilDoubleCrlf(input: BufferedInputStream): ByteArray? {
        val baos = ByteArrayOutputStream()
        var state = 0
        while (true) {
            val b = input.read()
            if (b == -1) return if (baos.size() > 0) baos.toByteArray() else null
            baos.write(b)
            state = when (state) {
                0 -> if (b == '\r'.code) 1 else 0
                1 -> if (b == '\n'.code) 2 else if (b == '\r'.code) 1 else 0
                2 -> if (b == '\r'.code) 3 else 0
                3 -> if (b == '\n'.code) break else if (b == '\r'.code) 1 else 0
                else -> 0
            }
            if (baos.size() > 65536) return null
        }
        return baos.toByteArray()
    }

    private fun readExactBytes(input: BufferedInputStream, len: Int): ByteArray {
        val buf = ByteArray(len)
        var read = 0
        while (read < len) {
            val n = input.read(buf, read, len - read)
            if (n < 0) break
            read += n
        }
        return if (read == len) buf else buf.copyOf(read)
    }

    private fun parseQueryParams(queryStr: String): Map<String, String> {
        if (queryStr.isBlank()) return emptyMap()
        val map = LinkedHashMap<String, String>()
        for (pair in queryStr.split('&')) {
            if (pair.isBlank()) continue
            val eq = pair.indexOf('=')
            val key = URLDecoder.decode(if (eq >= 0) pair.substring(0, eq) else pair, StandardCharsets.UTF_8)
            val valStr = URLDecoder.decode(if (eq >= 0) pair.substring(eq + 1) else "", StandardCharsets.UTF_8)
            map[key] = valStr
        }
        return map
    }

    private fun resolveWritableDirPath(rawPath: String?, fallbackDir: File?): String? {
        val trimmed = rawPath?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        if (trimmed.startsWith("/home/") || trimmed.startsWith("/Users/") || Regex("^[A-Za-z]:[/\\\\]").containsMatchIn(trimmed)) {
            return fallbackDir?.absolutePath
        }
        val candidate = File(trimmed)
        return if (candidate.exists() || candidate.mkdirs()) {
            candidate.absolutePath
        } else {
            fallbackDir?.absolutePath
        }
    }

    private fun renderEntriesMarkdown(entries: List<MoodEntry>): String {
        val distortionNames = catalogProvider.getDistortions()
            .associate { (it["code"]?.toString() ?: "") to (it["name"]?.toString() ?: "") }
        val distLookup = HashMap<String, String>()
        for ((code, name) in distortionNames) {
            if (code.isNotBlank()) distLookup[code.lowercase()] = name
            if (name.isNotBlank()) distLookup[name.lowercase()] = name
        }
        distLookup["personalization and blame"] = distortionNames["personalization"] ?: "Personalization (Self-Blame)"
        val methodNames = catalogProvider.getMethods()
            .associate { (it["code"]?.toString() ?: "") to (it["name"]?.toString() ?: "") }

        val sb = StringBuilder()
        sb.append("# CBT Mood & Thought Records Export\n\n")
        sb.append("Total Records: ").append(entries.size).append("\n\n---\n\n")
        for (e in entries) {
            val dt = e.timestamp.take(16).replace("T", " ")
            val etype = if (e.isCbt) "CBT Thought Record" else "Quick Mood Check-in"
            sb.append("## Entry #").append(e.id ?: "").append(": ").append(dt).append(" [").append(etype).append("]\n\n")
            sb.append("- **Initial Mood:** ").append(e.initialMood).append("/10\n")
            sb.append("- **Primary Emotion:** ").append(e.primaryEmotion).append(" (").append(e.emotionIntensityInitial).append("%)\n")
            if (e.energyLevel != null) sb.append("- **Energy Level:** ").append(e.energyLevel).append("/10\n")
            if (!e.situation.isNullOrBlank()) sb.append("- **Situation / Context:** ").append(e.situation).append("\n")
            if (e.isCbt) {
                if (!e.techniqueUsed.isNullOrBlank()) {
                    val mName = methodNames[e.techniqueUsed] ?: e.techniqueUsed
                    sb.append("- **David Burns Method:** ").append(mName).append("\n")
                }
                sb.append("- **Automatic Negative Thought (NAT):** \"").append(e.automaticThought ?: "N/A")
                    .append("\" (Belief: ").append(e.beliefInitial ?: "").append("%)\n")
                if (e.distortions.isNotEmpty()) {
                    val dNames = e.distortions.map { distLookup[it.trim().lowercase()] ?: it }
                    sb.append("- **Cognitive Distortions Identified:** ").append(dNames.joinToString(", ")).append("\n")
                }
                if (!e.evidenceFor.isNullOrBlank()) sb.append("- **Evidence Supporting:** ").append(e.evidenceFor).append("\n")
                if (!e.evidenceAgainst.isNullOrBlank()) sb.append("- **Evidence Contradicting:** ").append(e.evidenceAgainst).append("\n")
                if (!e.alternativeThought.isNullOrBlank()) {
                    sb.append("- **Balanced Reframe:** \"").append(e.alternativeThought)
                        .append("\" (Belief: ").append(e.beliefFinal ?: "").append("%)\n")
                }
                if (e.finalMood != null) {
                    val delta = e.finalMood!! - e.initialMood
                    val deltaStr = if (delta > 0) "+$delta" else delta.toString()
                    sb.append("- **Post-CBT Mood:** ").append(e.finalMood).append("/10 (Shift: ").append(deltaStr).append(")\n")
                }
                if (e.emotionIntensityFinal != null) {
                    sb.append("- **Post-CBT Emotion Intensity:** ").append(e.emotionIntensityFinal).append("%\n")
                }
                if (!e.actionPlan.isNullOrBlank()) sb.append("- **Action Step:** ").append(e.actionPlan).append("\n")
            }
            if (!e.notes.isNullOrBlank()) sb.append("- **Notes:** ").append(e.notes).append("\n")
            sb.append("\n---\n\n")
        }
        return sb.toString()
    }

    private fun sendJson(output: OutputStream, statusCode: Int, data: Any?) {
        val json = LeaheJson.gson.toJson(data)
        sendResponse(output, statusCode, "application/json; charset=utf-8", json.toByteArray(StandardCharsets.UTF_8))
    }

    private fun sendResponse(
        output: OutputStream,
        statusCode: Int,
        contentType: String,
        body: ByteArray,
        extraHeaders: Map<String, String> = emptyMap(),
    ) {
        val reason = when (statusCode) {
            200 -> "OK"
            201 -> "Created"
            204 -> "No Content"
            400 -> "Bad Request"
            401 -> "Unauthorized"
            403 -> "Forbidden"
            404 -> "Not Found"
            405 -> "Method Not Allowed"
            413 -> "Payload Too Large"
            501 -> "Not Implemented"
            else -> "Internal Server Error"
        }
        val headersBuilder = StringBuilder()
            .append("HTTP/1.1 ").append(statusCode).append(' ').append(reason).append("\r\n")
            .append("Content-Type: ").append(contentType).append("\r\n")
            .append("Content-Length: ").append(body.size).append("\r\n")
            .append("Access-Control-Allow-Origin: *\r\n")
            .append("Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\n")
            .append("Access-Control-Allow-Headers: Content-Type, X-Leahe-Sync-Token\r\n")
            .append("Cache-Control: no-store\r\n")
            .append("Connection: close\r\n")
        for ((k, v) in extraHeaders) {
            headersBuilder.append(k).append(": ").append(v).append("\r\n")
        }
        val headers = headersBuilder.append("\r\n").toString()
        output.write(headers.toByteArray(StandardCharsets.US_ASCII))
        if (body.isNotEmpty()) output.write(body)
        output.flush()
    }

    private fun mimeTypeFor(filename: String): String {
        val lower = filename.lowercase()
        return when {
            lower.endsWith(".html") -> "text/html; charset=utf-8"
            lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript; charset=utf-8"
            lower.endsWith(".css") -> "text/css; charset=utf-8"
            lower.endsWith(".json") -> "application/json; charset=utf-8"
            lower.endsWith(".svg") -> "image/svg+xml"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
            lower.endsWith(".webp") -> "image/webp"
            lower.endsWith(".woff2") -> "font/woff2"
            lower.endsWith(".woff") -> "font/woff"
            lower.endsWith(".ico") -> "image/x-icon"
            else -> "application/octet-stream"
        }
    }
}

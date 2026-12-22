package com.leahe.cbt

import com.google.gson.Gson
import com.google.gson.GsonBuilder
import com.google.gson.reflect.TypeToken
import java.time.Instant
import java.time.LocalDateTime
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.TreeMap
import java.util.UUID

object LeaheJson {
    val gson: Gson = GsonBuilder()
        .disableHtmlEscaping()
        .create()

    val prettyGson: Gson = GsonBuilder()
        .setPrettyPrinting()
        .serializeNulls()
        .disableHtmlEscaping()
        .create()

    fun toCanonicalJson(obj: Any?): String {
        val sorted = sortRecursively(obj)
        return prettyGson.toJson(sorted) + "\n"
    }

    @Suppress("UNCHECKED_CAST")
    fun sortRecursively(value: Any?): Any? {
        return when (value) {
            is Map<*, *> -> {
                val tree = TreeMap<String, Any?>()
                for ((k, v) in value) {
                    if (k != null) {
                        tree[k.toString()] = sortRecursively(v)
                    }
                }
                tree
            }
            is List<*> -> value.map { sortRecursively(it) }
            else -> value
        }
    }

    fun envelopeToMap(env: SyncEnvelope): Map<String, Any?> {
        val root = TreeMap<String, Any?>()
        root["schema_version"] = env.schema_version
        root["entity_type"] = env.entity_type
        root["uuid"] = env.uuid
        root["updated_at"] = env.updated_at
        root["device_id"] = env.device_id
        root["deleted"] = env.deleted
        root["deleted_at"] = env.deleted_at
        root["payload"] = sortRecursively(env.payload)
        return root
    }

    fun toCanonicalEnvelopeJson(env: SyncEnvelope): String {
        return prettyGson.toJson(envelopeToMap(env)) + "\n"
    }

    val mapType = object : TypeToken<Map<String, Any?>>() {}.type
    val listStringType = object : TypeToken<List<String>>() {}.type
    val listMapType = object : TypeToken<List<Map<String, Any?>>>() {}.type
}

object TimeUtils {
    private val UTC_FORMATTER: DateTimeFormatter =
        DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSSSSS'Z'").withZone(ZoneOffset.UTC)

    private val LOCAL_FORMATTER: DateTimeFormatter =
        DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss")

    fun utcNowIso(): String = UTC_FORMATTER.format(Instant.now())

    fun localNowIso(): String = LOCAL_FORMATTER.format(LocalDateTime.now())

    fun newUuid(): String = UUID.randomUUID().toString().lowercase()

    fun normalizeUtcTimestamp(raw: String?): String {
        if (raw.isNullOrBlank()) return "1970-01-01T00:00:00.000000Z"
        val trimmed = raw.trim()
        try {
            val inst = Instant.parse(trimmed)
            return UTC_FORMATTER.format(inst)
        } catch (_: Exception) {
        }
        try {
            val odt = OffsetDateTime.parse(trimmed)
            return UTC_FORMATTER.format(odt.toInstant())
        } catch (_: Exception) {
        }
        try {
            val ldt = LocalDateTime.parse(trimmed)
            return UTC_FORMATTER.format(ldt.toInstant(ZoneOffset.UTC))
        } catch (_: Exception) {
        }
        return trimmed
    }

    fun parseLocalDateTime(raw: String?): LocalDateTime {
        if (raw.isNullOrBlank()) return LocalDateTime.now()
        val trimmed = raw.trim()
        try {
            return LocalDateTime.ofInstant(Instant.parse(trimmed), ZoneOffset.UTC)
        } catch (_: Exception) {
        }
        try {
            return OffsetDateTime.parse(trimmed).toLocalDateTime()
        } catch (_: Exception) {
        }
        try {
            return LocalDateTime.parse(trimmed)
        } catch (_: Exception) {
        }
        return LocalDateTime.now()
    }
}

data class MoodEntry(
    var id: Long? = null,
    var uuid: String = TimeUtils.newUuid(),
    var updatedAt: String = TimeUtils.utcNowIso(),
    var deviceId: String = "",
    var deleted: Boolean = false,
    var deletedAt: String? = null,
    var timestamp: String = TimeUtils.localNowIso(),
    var entryType: String = "quick",
    var initialMood: Int = 5,
    var primaryEmotion: String = "Neutral",
    var emotionIntensityInitial: Int = 50,
    var energyLevel: Int? = null,
    var situation: String? = null,
    var automaticThought: String? = null,
    var beliefInitial: Int? = null,
    var distortions: List<String> = emptyList(),
    var evidenceFor: String? = null,
    var evidenceAgainst: String? = null,
    var alternativeThought: String? = null,
    var beliefFinal: Int? = null,
    var finalMood: Int? = null,
    var emotionIntensityFinal: Int? = null,
    var actionPlan: String? = null,
    var techniqueUsed: String? = null,
    var techniqueDetails: String? = null,
    var tags: List<String> = emptyList(),
    var notes: String? = null,
) {
    val isCbt: Boolean get() = entryType == "cbt_record"
    val moodDelta: Int? get() = finalMood?.let { it - initialMood }
    val intensityDelta: Int? get() = emotionIntensityFinal?.let { emotionIntensityInitial - it }

    fun toApiMap(): Map<String, Any?> {
        val m = LinkedHashMap<String, Any?>()
        m["id"] = id
        m["uuid"] = uuid
        m["timestamp"] = timestamp
        m["updated_at"] = updatedAt
        m["device_id"] = deviceId
        m["entry_type"] = entryType
        m["initial_mood"] = initialMood
        m["primary_emotion"] = primaryEmotion
        m["emotion_intensity_initial"] = emotionIntensityInitial
        m["energy_level"] = energyLevel
        m["situation"] = situation
        m["automatic_thought"] = automaticThought
        m["belief_initial"] = beliefInitial
        m["distortions"] = distortions
        m["evidence_for"] = evidenceFor
        m["evidence_against"] = evidenceAgainst
        m["alternative_thought"] = alternativeThought
        m["belief_final"] = beliefFinal
        m["final_mood"] = finalMood
        m["emotion_intensity_final"] = emotionIntensityFinal
        m["action_plan"] = actionPlan
        m["technique_used"] = techniqueUsed
        m["technique_details"] = techniqueDetails
        m["tags"] = tags
        m["notes"] = notes
        m["is_cbt"] = isCbt
        m["mood_delta"] = moodDelta
        m["intensity_delta"] = intensityDelta
        return m
    }
}

data class ActionItem(
    var id: Long? = null,
    var uuid: String = TimeUtils.newUuid(),
    var updatedAt: String = TimeUtils.utcNowIso(),
    var deviceId: String = "",
    var deleted: Boolean = false,
    var deletedAt: String? = null,
    var entryId: Long? = null,
    var entryUuid: String? = null,
    var createdAt: String = TimeUtils.localNowIso(),
    var actionText: String = "",
    var isDone: Boolean = false,
    var completedAt: String? = null,
) {
    fun toApiMap(): Map<String, Any?> {
        val m = LinkedHashMap<String, Any?>()
        m["id"] = id
        m["uuid"] = uuid
        m["entry_id"] = entryId
        m["entry_uuid"] = entryUuid
        m["created_at"] = createdAt
        m["updated_at"] = updatedAt
        m["action_text"] = actionText
        m["is_done"] = isDone
        m["completed_at"] = completedAt
        return m
    }
}

data class AntiProcrastinationTask(
    var id: Long? = null,
    var uuid: String = TimeUtils.newUuid(),
    var updatedAt: String = TimeUtils.utcNowIso(),
    var deviceId: String = "",
    var deleted: Boolean = false,
    var deletedAt: String? = null,
    var createdAt: String = TimeUtils.localNowIso(),
    var taskName: String = "",
    var predictedDifficulty: Int = 50,
    var predictedPleasure: Int = 50,
    var actualDifficulty: Int? = null,
    var actualPleasure: Int? = null,
    var status: String = "pending",
    var completedAt: String? = null,
    var notes: String? = null,
) {
    val isCompleted: Boolean get() = status == "completed" || actualPleasure != null
    val difficultyDelta: Int? get() = actualDifficulty?.let { predictedDifficulty - it }
    val pleasureDelta: Int? get() = actualPleasure?.let { it - predictedPleasure }

    fun toApiMap(): Map<String, Any?> {
        val m = LinkedHashMap<String, Any?>()
        m["id"] = id
        m["uuid"] = uuid
        m["created_at"] = createdAt
        m["updated_at"] = updatedAt
        m["task_name"] = taskName
        m["predicted_difficulty"] = predictedDifficulty
        m["predicted_pleasure"] = predictedPleasure
        m["actual_difficulty"] = actualDifficulty
        m["actual_pleasure"] = actualPleasure
        m["status"] = status
        m["completed_at"] = completedAt
        m["notes"] = notes
        m["difficulty_delta"] = difficultyDelta
        m["pleasure_delta"] = pleasureDelta
        return m
    }
}

data class DASAssessment(
    var id: Long? = null,
    var uuid: String = TimeUtils.newUuid(),
    var updatedAt: String = TimeUtils.utcNowIso(),
    var deviceId: String = "",
    var deleted: Boolean = false,
    var deletedAt: String? = null,
    var timestamp: String = TimeUtils.localNowIso(),
    var scoresJson: String = "{}",
    var totalScore: Int = 0,
    var topVulnerabilities: String = "",
    var notes: String? = null,
) {
    fun toApiMap(): Map<String, Any?> {
        val parsedScores: Any = try {
            LeaheJson.gson.fromJson<Map<String, Any?>>(scoresJson, LeaheJson.mapType) ?: emptyMap<String, Any?>()
        } catch (_: Exception) {
            emptyMap<String, Any?>()
        }
        val m = LinkedHashMap<String, Any?>()
        m["id"] = id
        m["uuid"] = uuid
        m["timestamp"] = timestamp
        m["updated_at"] = updatedAt
        m["scores"] = parsedScores
        m["total_score"] = totalScore
        m["top_vulnerabilities"] = topVulnerabilities
        m["notes"] = notes
        return m
    }
}

data class BehavioralExperiment(
    var id: Long? = null,
    var uuid: String = TimeUtils.newUuid(),
    var updatedAt: String = TimeUtils.utcNowIso(),
    var deviceId: String = "",
    var deleted: Boolean = false,
    var deletedAt: String? = null,
    var createdAt: String = TimeUtils.localNowIso(),
    var title: String = "",
    var fearPrediction: String = "",
    var predictedBelief: Int = 80,
    var experimentPlan: String = "",
    var actualOutcome: String? = null,
    var actualSeverity: Int? = null,
    var fearRealized: Boolean? = null,
    var conclusion: String? = null,
    var status: String = "pending",
    var completedAt: String? = null,
    var notes: String? = null,
) {
    val isCompleted: Boolean get() = status == "completed" || (actualOutcome != null && fearRealized != null)
    val fearPredictionError: Int? get() = actualSeverity?.let { predictedBelief - it }

    fun toApiMap(): Map<String, Any?> {
        val m = LinkedHashMap<String, Any?>()
        m["id"] = id
        m["uuid"] = uuid
        m["created_at"] = createdAt
        m["updated_at"] = updatedAt
        m["title"] = title
        m["fear_prediction"] = fearPrediction
        m["predicted_belief"] = predictedBelief
        m["experiment_plan"] = experimentPlan
        m["actual_outcome"] = actualOutcome
        m["actual_severity"] = actualSeverity
        m["fear_realized"] = fearRealized
        m["conclusion"] = conclusion
        m["status"] = status
        m["completed_at"] = completedAt
        m["notes"] = notes
        m["is_completed"] = isCompleted
        m["fear_prediction_error"] = fearPredictionError
        return m
    }
}

data class ExposureStep(
    var id: Long? = null,
    var uuid: String = TimeUtils.newUuid(),
    var updatedAt: String = TimeUtils.utcNowIso(),
    var deviceId: String = "",
    var deleted: Boolean = false,
    var deletedAt: String? = null,
    var ladderId: Long = 0,
    var ladderUuid: String? = null,
    var stepOrder: Int = 1,
    var description: String = "",
    var targetSuds: Int = 50,
    var repetitionsDone: Int = 0,
    var lastPreSuds: Int? = null,
    var lastPostSuds: Int? = null,
    var status: String = "pending",
    var completedAt: String? = null,
    var notes: String? = null,
) {
    val isMastered: Boolean get() = status == "mastered"
    val sudsRelief: Int? get() = if (lastPreSuds != null && lastPostSuds != null) lastPreSuds!! - lastPostSuds!! else null

    fun toApiMap(): Map<String, Any?> {
        val m = LinkedHashMap<String, Any?>()
        m["id"] = id
        m["uuid"] = uuid
        m["ladder_id"] = ladderId
        m["ladder_uuid"] = ladderUuid
        m["updated_at"] = updatedAt
        m["step_order"] = stepOrder
        m["description"] = description
        m["target_suds"] = targetSuds
        m["repetitions_done"] = repetitionsDone
        m["last_pre_suds"] = lastPreSuds
        m["last_post_suds"] = lastPostSuds
        m["status"] = status
        m["completed_at"] = completedAt
        m["notes"] = notes
        m["is_mastered"] = isMastered
        m["suds_relief"] = sudsRelief
        return m
    }
}

data class ExposureLadder(
    var id: Long? = null,
    var uuid: String = TimeUtils.newUuid(),
    var updatedAt: String = TimeUtils.utcNowIso(),
    var deviceId: String = "",
    var deleted: Boolean = false,
    var deletedAt: String? = null,
    var createdAt: String = TimeUtils.localNowIso(),
    var fearTheme: String = "",
    var notes: String? = null,
    var steps: List<ExposureStep> = emptyList(),
) {
    fun toApiMap(): Map<String, Any?> {
        val m = LinkedHashMap<String, Any?>()
        m["id"] = id
        m["uuid"] = uuid
        m["created_at"] = createdAt
        m["updated_at"] = updatedAt
        m["fear_theme"] = fearTheme
        m["notes"] = notes
        m["steps"] = steps.map { it.toApiMap() }
        return m
    }
}

data class SyncEnvelope(
    var schema_version: Int = 1,
    var entity_type: String = "",
    var uuid: String = "",
    var updated_at: String = "",
    var device_id: String = "",
    var deleted: Boolean = false,
    var deleted_at: String? = null,
    var payload: Map<String, Any?> = emptyMap(),
)

data class SyncManifestEntry(
    val updated_at: String,
    val device_id: String,
    val deleted: Boolean,
)

enum class UpsertOutcome {
    IMPORTED,
    UPDATED,
    TOMBSTONE_APPLIED,
    SKIPPED,
}

data class GitSyncConfig(
    var repo_dir: String = "",
    var remote_url: String = "",
    var branch: String = "main",
    var username: String = "",
    var author_name: String = "",
    var author_email: String = "",
    var token: String = "",
)

data class ExternalSyncConfig(
    var sync_dir: String = "",
    var saf_uri: String = "",
)

data class LanSyncConfig(
    var enabled: Boolean = false,
    var port: Int = 14201,
    var token: String = "",
    var peers: List<String> = emptyList(),
)

data class LastSyncTimestamps(
    var git: String? = null,
    var external: String? = null,
    var lan: String? = null,
)

data class SyncConfig(
    var device_id: String = "",
    var device_name: String = "Android Device",
    var git: GitSyncConfig = GitSyncConfig(),
    var external: ExternalSyncConfig = ExternalSyncConfig(),
    var lan: LanSyncConfig = LanSyncConfig(),
    var last_sync: LastSyncTimestamps = LastSyncTimestamps(),
) {
    fun toApiMap(): Map<String, Any?> {
        return linkedMapOf(
            "device_id" to device_id,
            "device_name" to device_name,
            "git" to linkedMapOf(
                "repo_dir" to git.repo_dir,
                "remote_url" to git.remote_url,
                "branch" to git.branch.ifBlank { "main" },
                "username" to git.username,
                "author_name" to git.author_name,
                "author_email" to git.author_email,
                "has_token" to git.token.isNotBlank(),
            ),
            "external" to linkedMapOf(
                "sync_dir" to external.sync_dir,
                "saf_uri" to external.saf_uri,
            ),
            "lan" to linkedMapOf(
                "enabled" to lan.enabled,
                "port" to lan.port,
                "has_token" to lan.token.isNotBlank(),
                "peers" to lan.peers,
            ),
            "last_sync" to linkedMapOf(
                "git" to last_sync.git,
                "external" to last_sync.external,
                "lan" to last_sync.lan,
            ),
        )
    }
}

object JsonHelpers {
    fun asString(v: Any?): String? = when (v) {
        null -> null
        is String -> v
        else -> v.toString()
    }

    fun asJsonOrString(v: Any?): String? = when (v) {
        null -> null
        is String -> v
        is Map<*, *>, is List<*> -> LeaheJson.gson.toJson(v)
        else -> v.toString()
    }

    fun asInt(v: Any?): Int? = when (v) {
        null -> null
        is Number -> v.toInt()
        is String -> v.trim().toDoubleOrNull()?.toInt()
        is Boolean -> if (v) 1 else 0
        else -> null
    }

    fun asLong(v: Any?): Long? = when (v) {
        null -> null
        is Number -> v.toLong()
        is String -> v.trim().toDoubleOrNull()?.toLong()
        else -> null
    }

    fun asBool(v: Any?): Boolean? = when (v) {
        null -> null
        is Boolean -> v
        is Number -> v.toInt() != 0
        is String -> when (v.trim().lowercase()) {
            "true", "1", "yes" -> true
            "false", "0", "no" -> false
            else -> null
        }
        else -> null
    }

    fun asStringList(v: Any?): List<String> {
        if (v == null) return emptyList()
        if (v is List<*>) {
            return v.mapNotNull { it?.toString()?.trim() }.filter { it.isNotEmpty() }
        }
        if (v is String) {
            val trimmed = v.trim()
            if (trimmed.isEmpty()) return emptyList()
            if (trimmed.startsWith("[")) {
                try {
                    val parsed: List<String>? = LeaheJson.gson.fromJson(trimmed, LeaheJson.listStringType)
                    if (parsed != null) return parsed.map { it.trim() }.filter { it.isNotEmpty() }
                } catch (_: Exception) {
                }
            }
            return trimmed.split(",").map { it.trim() }.filter { it.isNotEmpty() }
        }
        return emptyList()
    }
}

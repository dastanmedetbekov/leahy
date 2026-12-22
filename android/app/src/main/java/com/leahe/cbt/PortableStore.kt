package com.leahe.cbt

import java.io.File
import java.io.FileOutputStream
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.Locale
import java.util.UUID

data class ExternalSyncResult(
    var exported: Int = 0,
    var imported: Int = 0,
    var updated: Int = 0,
    var conflicts_resolved: Int = 0,
    var tombstones_applied: Int = 0,
) {
    fun toApiMap(): Map<String, Any?> = linkedMapOf(
        "status" to "synced",
        "exported" to exported,
        "imported" to imported,
        "updated" to updated,
        "conflicts_resolved" to conflicts_resolved,
        "tombstones_applied" to tombstones_applied,
    )
}

object PortableStore {
    val ENTITY_ORDER = listOf(
        "entry",
        "ladder",
        "task",
        "das",
        "experiment",
        "action",
        "exposure_step",
    )

    val ENTITY_DIRS = listOf(
        "entry",
        "action",
        "task",
        "das",
        "experiment",
        "ladder",
        "exposure_step",
    )

    fun compareLww(
        aUpdatedAt: String?,
        aDeviceId: String?,
        bUpdatedAt: String?,
        bDeviceId: String?,
    ): Int {
        val normA = if (aUpdatedAt.isNullOrBlank()) "" else TimeUtils.normalizeUtcTimestamp(aUpdatedAt)
        val normB = if (bUpdatedAt.isNullOrBlank()) "" else TimeUtils.normalizeUtcTimestamp(bUpdatedAt)
        val tsCmp = normA.compareTo(normB)
        if (tsCmp != 0) return tsCmp
        return (aDeviceId ?: "").compareTo(bDeviceId ?: "")
    }

    fun isBetterEnvelope(candidate: SyncEnvelope, existing: SyncEnvelope): Boolean {
        return compareLww(
            candidate.updated_at,
            candidate.device_id,
            existing.updated_at,
            existing.device_id,
        ) > 0
    }

    fun parseEnvelope(jsonText: String): SyncEnvelope? {
        return try {
            val raw: Map<String, Any?> = LeaheJson.gson.fromJson(jsonText, LeaheJson.mapType) ?: return null
            val entityType = JsonHelpers.asString(raw["entity_type"])?.trim().orEmpty()
            val uuid = JsonHelpers.asString(raw["uuid"])?.trim()?.lowercase().orEmpty()
            if (entityType.isEmpty() || uuid.isEmpty()) return null
            val schemaVersion = JsonHelpers.asInt(raw["schema_version"]) ?: 1
            val updatedAt = TimeUtils.normalizeUtcTimestamp(JsonHelpers.asString(raw["updated_at"]))
            val deviceId = JsonHelpers.asString(raw["device_id"]) ?: ""
            val deleted = JsonHelpers.asBool(raw["deleted"]) ?: false
            val deletedAt = JsonHelpers.asString(raw["deleted_at"])?.let { TimeUtils.normalizeUtcTimestamp(it) }
            @Suppress("UNCHECKED_CAST")
            val payload = (raw["payload"] as? Map<String, Any?>) ?: emptyMap()
            SyncEnvelope(
                schema_version = schemaVersion,
                entity_type = entityType,
                uuid = uuid,
                updated_at = updatedAt,
                device_id = deviceId,
                deleted = deleted,
                deleted_at = deletedAt,
                payload = payload,
            )
        } catch (_: Exception) {
            null
        }
    }

    fun toCanonicalJson(envelope: SyncEnvelope): String {
        val normalized = envelope.copy(
            uuid = envelope.uuid.lowercase(),
            updated_at = TimeUtils.normalizeUtcTimestamp(envelope.updated_at),
            deleted_at = envelope.deleted_at?.let { TimeUtils.normalizeUtcTimestamp(it) },
        )
        return LeaheJson.toCanonicalEnvelopeJson(normalized)
    }

    fun atomicWriteText(targetFile: File, content: String) {
        val parent = targetFile.parentFile ?: throw IllegalArgumentException("Missing parent directory for $targetFile")
        if (!parent.exists()) {
            parent.mkdirs()
        }
        val tmpName = ".tmp.${UUID.randomUUID()}.${Thread.currentThread().id}"
        val tmpFile = File(parent, tmpName)
        FileOutputStream(tmpFile).use { fos ->
            fos.write(content.toByteArray(StandardCharsets.UTF_8))
            fos.flush()
            try {
                fos.fd.sync()
            } catch (_: Exception) {
            }
        }
        if (!tmpFile.renameTo(targetFile)) {
            Files.move(
                tmpFile.toPath(),
                targetFile.toPath(),
                StandardCopyOption.REPLACE_EXISTING,
                StandardCopyOption.ATOMIC_MOVE,
            )
        }
    }

    fun applySyncEnvelopes(store: LeaheStore, envelopes: List<SyncEnvelope>): Map<String, Int> {
        val orderMap = ENTITY_ORDER.withIndex().associate { it.value to it.index }
        val sorted = envelopes.sortedBy { orderMap[it.entity_type] ?: 99 }
        var imported = 0
        var updated = 0
        var tombstones = 0
        var skipped = 0
        for (env in sorted) {
            when (store.upsertSyncRecord(env)) {
                UpsertOutcome.IMPORTED -> imported++
                UpsertOutcome.UPDATED -> updated++
                UpsertOutcome.TOMBSTONE_APPLIED -> tombstones++
                UpsertOutcome.SKIPPED -> skipped++
            }
        }
        return mapOf(
            "imported" to imported,
            "updated" to updated,
            "tombstones_applied" to tombstones,
            "skipped" to skipped,
        )
    }

    fun ensureSyncDirs(syncDir: File) {
        if (!syncDir.exists()) syncDir.mkdirs()
        val recordsDir = File(syncDir, "records")
        for (entity in ENTITY_DIRS) {
            File(recordsDir, entity).mkdirs()
        }
        File(syncDir, "notes").mkdirs()
    }

    fun reconcileDirectory(
        store: LeaheStore,
        syncDir: File,
        notesDir: File? = null,
    ): ExternalSyncResult {
        ensureSyncDirs(syncDir)
        val result = ExternalSyncResult()
        val recordsDir = File(syncDir, "records")

        // 1. Scan all JSON files (including Syncthing *.sync-conflict-*.json)
        val diskBest = LinkedHashMap<String, SyncEnvelope>()
        val conflictFiles = mutableListOf<File>()
        val seenKeysForConflicts = mutableSetOf<String>()

        for (entity in ENTITY_DIRS) {
            val dir = File(recordsDir, entity)
            val files = dir.listFiles { f -> f.isFile && f.name.endsWith(".json") && !f.name.startsWith(".tmp.") }
                ?: continue
            for (f in files) {
                val isConflict = f.name.contains(".sync-conflict-")
                val env = try {
                    parseEnvelope(f.readText(StandardCharsets.UTF_8))
                } catch (_: Exception) {
                    null
                }
                if (env != null) {
                    val key = "${env.entity_type}:${env.uuid}"
                    val cur = diskBest[key]
                    if (cur == null) {
                        diskBest[key] = env
                    } else if (isBetterEnvelope(env, cur)) {
                        diskBest[key] = env
                        seenKeysForConflicts.add(key)
                    } else if (isConflict) {
                        seenKeysForConflicts.add(key)
                    }
                    if (isConflict) {
                        conflictFiles.add(f)
                        seenKeysForConflicts.add(key)
                    }
                } else if (isConflict) {
                    conflictFiles.add(f)
                }
            }
        }

        // 2. Compare disk envelopes against local DB
        val localRecords = store.exportSyncRecords(includeDeleted = true)
        val localByKey = localRecords.associateBy { "${it.entity_type}:${it.uuid}" }

        val toApplyLocally = mutableListOf<SyncEnvelope>()
        val toWriteDisk = mutableListOf<SyncEnvelope>()

        for ((key, diskEnv) in diskBest) {
            val localEnv = localByKey[key]
            if (localEnv == null) {
                toApplyLocally.add(diskEnv)
            } else {
                val cmp = compareLww(
                    diskEnv.updated_at,
                    diskEnv.device_id,
                    localEnv.updated_at,
                    localEnv.device_id,
                )
                if (cmp > 0) {
                    toApplyLocally.add(diskEnv)
                } else if (cmp < 0) {
                    toWriteDisk.add(localEnv)
                }
            }
        }

        for ((key, localEnv) in localByKey) {
            if (!diskBest.containsKey(key)) {
                toWriteDisk.add(localEnv)
            }
        }

        if (toApplyLocally.isNotEmpty()) {
            val applyStats = applySyncEnvelopes(store, toApplyLocally)
            result.imported += applyStats["imported"] ?: 0
            result.updated += applyStats["updated"] ?: 0
            result.tombstones_applied += applyStats["tombstones_applied"] ?: 0
        }

        // Write winning canonical JSONs to disk (both local wins and resolved conflict files)
        val writtenKeys = mutableSetOf<String>()
        for (env in toWriteDisk) {
            val target = File(File(recordsDir, env.entity_type), "${env.uuid}.json")
            atomicWriteText(target, toCanonicalJson(env))
            result.exported++
            writtenKeys.add("${env.entity_type}:${env.uuid}")
        }
        for (key in seenKeysForConflicts) {
            if (!writtenKeys.contains(key)) {
                val winning = diskBest[key]
                val localWin = localByKey[key]
                val finalEnv = if (winning != null && (localWin == null || compareLww(winning.updated_at, winning.device_id, localWin.updated_at, localWin.device_id) >= 0)) {
                    winning
                } else {
                    localWin
                }
                if (finalEnv != null) {
                    val target = File(File(recordsDir, finalEnv.entity_type), "${finalEnv.uuid}.json")
                    atomicWriteText(target, toCanonicalJson(finalEnv))
                }
            }
        }

        // Clean up resolved Syncthing conflict files
        for (cf in conflictFiles) {
            if (cf.delete()) {
                result.conflicts_resolved++
            }
        }

        // 3. Reconcile Markdown notes in <syncDir>/notes and optional notesDir
        val syncNotesDir = File(syncDir, "notes")
        reconcileNotesDirectory(store, syncNotesDir, useUuid8Filenames = true, result = result)
        if (notesDir != null && notesDir.canonicalPath != syncNotesDir.canonicalPath) {
            reconcileNotesDirectory(store, notesDir, useUuid8Filenames = false, result = result)
        }

        // 4. Write manifest.json atomically
        val manifestMap = linkedMapOf<String, Any?>(
            "schema_version" to 1,
            "last_exported_at" to TimeUtils.utcNowIso(),
            "device_id" to store.getDeviceId(),
            "record_count" to store.exportSyncRecords(includeDeleted = true).size,
        )
        atomicWriteText(File(syncDir, "manifest.json"), LeaheJson.toCanonicalJson(manifestMap))

        return result
    }

    private fun reconcileNotesDirectory(
        store: LeaheStore,
        folder: File,
        useUuid8Filenames: Boolean,
        result: ExternalSyncResult,
    ) {
        if (!folder.exists()) folder.mkdirs()

        val allEntriesIncludingDeleted = store.getAllEntries(includeDeleted = true)
        val entriesByUuid = allEntriesIncludingDeleted.associateBy { it.uuid.lowercase() }
        val entriesById = allEntriesIncludingDeleted.filter { it.id != null }.associateBy { it.id!! }

        val mdFiles = folder.listFiles { f -> f.isFile && f.name.endsWith(".md") && !f.name.startsWith(".tmp.") }
            ?: emptyArray()

        // First handle conflict md files or parse all md files
        val activeUuidFiles = LinkedHashMap<String, MutableList<Pair<File, MoodEntry>>>()
        for (f in mdFiles) {
            val isConflict = f.name.contains(".sync-conflict-")
            val content = try {
                f.readText(StandardCharsets.UTF_8)
            } catch (_: Exception) {
                continue
            }
            val parsed = markdownToEntry(content, f.name)
            val matchedUuid = parsed.uuid.lowercase()

            val existingDb = entriesByUuid[matchedUuid]
                ?: parsed.id?.let { entriesById[it] }

            if (existingDb != null) {
                if (existingDb.deleted) {
                    if (f.delete()) result.tombstones_applied++
                    continue
                }
                parsed.uuid = existingDb.uuid
                parsed.id = existingDb.id
                activeUuidFiles.getOrPut(existingDb.uuid.lowercase()) { mutableListOf() }.add(f to parsed)
                if (isConflict) {
                    result.conflicts_resolved++
                }
            } else {
                // Brand new markdown note created externally
                if (isConflict) {
                    f.delete()
                    result.conflicts_resolved++
                    continue
                }
                parsed.deviceId = store.getDeviceId()
                if (parsed.updatedAt.isBlank()) parsed.updatedAt = TimeUtils.utcNowIso()
                val newId = store.saveEntry(parsed)
                parsed.id = newId
                val targetName = noteFilename(parsed, useUuid8Filenames)
                val targetFile = File(folder, targetName)
                atomicWriteText(targetFile, entryToMarkdown(parsed))
                if (targetFile.name != f.name) {
                    f.delete()
                }
                result.imported++
            }
        }

        // Resolve LWW per UUID for existing notes
        for ((uuid, candidates) in activeUuidFiles) {
            val dbEntry = entriesByUuid[uuid] ?: continue
            var bestFileEntry: MoodEntry? = null
            for ((_, parsed) in candidates) {
                if (bestFileEntry == null || compareLww(parsed.updatedAt, parsed.deviceId, bestFileEntry.updatedAt, bestFileEntry.deviceId) > 0) {
                    bestFileEntry = parsed
                }
            }
            if (bestFileEntry != null) {
                val cmp = compareLww(bestFileEntry.updatedAt, bestFileEntry.deviceId, dbEntry.updatedAt, dbEntry.deviceId)
                if (cmp > 0) {
                    bestFileEntry.id = dbEntry.id
                    bestFileEntry.uuid = dbEntry.uuid
                    if (bestFileEntry.deviceId.isBlank()) bestFileEntry.deviceId = store.getDeviceId()
                    store.updateEntry(bestFileEntry)
                    result.updated++
                }
            }
            // Remove any duplicate/conflict files for this UUID and write canonical one if needed
            val winningEntry = store.getEntryByUuid(uuid) ?: dbEntry
            val canonicalFile = File(folder, noteFilename(winningEntry, useUuid8Filenames))
            for ((f, _) in candidates) {
                if (f.name.contains(".sync-conflict-") || f.name != canonicalFile.name) {
                    f.delete()
                }
            }
            val dbIsNewer = bestFileEntry == null ||
                compareLww(dbEntry.updatedAt, dbEntry.deviceId, bestFileEntry.updatedAt, bestFileEntry.deviceId) > 0
            if (!canonicalFile.exists() || dbIsNewer || candidates.any { it.first.name.contains(".sync-conflict-") }) {
                atomicWriteText(canonicalFile, entryToMarkdown(winningEntry))
            }
        }

        // Export any active DB entries that don't yet have a note file
        val activeEntries = store.getAllEntries(includeDeleted = false)
        for (entry in activeEntries) {
            val uuid = entry.uuid.lowercase()
            if (!activeUuidFiles.containsKey(uuid)) {
                val target = File(folder, noteFilename(entry, useUuid8Filenames))
                if (!target.exists()) {
                    atomicWriteText(target, entryToMarkdown(entry))
                }
            }
        }
    }

    fun slugify(text: String?, maxLen: Int = 30): String {
        if (text.isNullOrBlank()) return "entry"
        val cleaned = text.replace(Regex("[^\\p{L}\\p{N}\\s_-]"), "")
            .trim()
            .lowercase(Locale.ROOT)
            .replace(Regex("[-\\s]+"), "-")
            .trim('-')
        if (cleaned.isEmpty()) return "entry"
        return if (cleaned.length > maxLen) cleaned.substring(0, maxLen).trim('-') else cleaned
    }

    fun noteFilename(entry: MoodEntry, useUuid8: Boolean = true): String {
        val dt = TimeUtils.parseLocalDateTime(entry.timestamp)
        val datePrefix = "%04d-%02d-%02d".format(dt.year, dt.monthValue, dt.dayOfMonth)
        val slug = slugify(entry.situation ?: entry.entryType, 30)
        val suffix = if (useUuid8) {
            entry.uuid.replace("-", "").take(8).ifEmpty { "draft" }
        } else {
            entry.id?.toString() ?: entry.uuid.replace("-", "").take(8)
        }
        return "$datePrefix-$slug-$suffix.md"
    }

    fun entryToMarkdown(entry: MoodEntry): String {
        val sb = StringBuilder()
        sb.append("---\n")
        if (entry.id != null) sb.append("id: ${entry.id}\n")
        sb.append("uuid: ${yamlQuote(entry.uuid)}\n")
        sb.append("updated_at: ${yamlQuote(TimeUtils.normalizeUtcTimestamp(entry.updatedAt))}\n")
        if (entry.deviceId.isNotBlank()) sb.append("device_id: ${yamlQuote(entry.deviceId)}\n")
        sb.append("timestamp: ${yamlQuote(entry.timestamp)}\n")
        sb.append("type: ${yamlQuote(entry.entryType)}\n")
        sb.append("initial_mood: ${entry.initialMood}\n")
        if (entry.finalMood != null) {
            sb.append("final_mood: ${entry.finalMood}\n")
            sb.append("mood_shift: ${entry.finalMood!! - entry.initialMood}\n")
        }
        sb.append("primary_emotion: ${yamlQuote(entry.primaryEmotion)}\n")
        sb.append("emotion_intensity_initial: ${entry.emotionIntensityInitial}\n")
        if (entry.emotionIntensityFinal != null) {
            sb.append("emotion_intensity_final: ${entry.emotionIntensityFinal}\n")
            sb.append("relief_percent: ${entry.emotionIntensityInitial - entry.emotionIntensityFinal!!}\n")
        }
        if (entry.energyLevel != null) sb.append("energy_level: ${entry.energyLevel}\n")
        if (!entry.situation.isNullOrBlank()) sb.append("situation: ${yamlQuote(entry.situation!!)}\n")
        if (entry.distortions.isNotEmpty()) {
            sb.append("distortions:\n")
            entry.distortions.forEach { sb.append("  - ${yamlQuote(it)}\n") }
        }
        if (!entry.techniqueUsed.isNullOrBlank()) sb.append("technique: ${yamlQuote(entry.techniqueUsed!!)}\n")
        if (entry.tags.isNotEmpty()) {
            sb.append("tags:\n")
            entry.tags.forEach { sb.append("  - ${yamlQuote(it)}\n") }
        }
        sb.append("---\n\n")

        val title = entry.situation?.takeIf { it.isNotBlank() } ?: "Entry #${entry.id ?: entry.uuid.take(8)}"
        val dt = TimeUtils.parseLocalDateTime(entry.timestamp)
        val dateStr = "%04d-%02d-%02d %02d:%02d".format(dt.year, dt.monthValue, dt.dayOfMonth, dt.hour, dt.minute)

        sb.append("# $title\n\n")
        sb.append("- **Date:** $dateStr\n")
        sb.append("- **Entry Type:** ${entry.entryType}\n")
        sb.append("- **Initial Mood:** ${entry.initialMood}/10\n")
        sb.append("- **Primary Emotion:** ${entry.primaryEmotion} (${entry.emotionIntensityInitial}%)\n")
        if (entry.finalMood != null) {
            val shift = entry.finalMood!! - entry.initialMood
            val shiftStr = if (shift > 0) "+$shift" else "$shift"
            sb.append("- **Final Mood:** ${entry.finalMood}/10 (Shift: $shiftStr)\n")
        }
        if (entry.emotionIntensityFinal != null) {
            val relief = entry.emotionIntensityInitial - entry.emotionIntensityFinal!!
            sb.append("- **Final Emotion Intensity:** ${entry.emotionIntensityFinal}% (Relief: ${relief}%)\n")
        }
        if (entry.energyLevel != null) {
            sb.append("- **Energy Level:** ${entry.energyLevel}/10\n")
        }
        if (entry.tags.isNotEmpty()) {
            sb.append("- **Tags:** ${entry.tags.joinToString(", ") { "#$it" }}\n")
        }
        sb.append("\n")

        if (!entry.situation.isNullOrBlank()) {
            sb.append("## Situation / Trigger\n\n${entry.situation}\n\n")
        }
        if (!entry.automaticThought.isNullOrBlank()) {
            val beliefStr = entry.beliefInitial?.let { " (Belief: $it%)" } ?: ""
            sb.append("## Automatic Negative Thought (NAT)\n\n> \"${entry.automaticThought}\"$beliefStr\n\n")
        }
        if (entry.distortions.isNotEmpty()) {
            sb.append("## Cognitive Distortions Identified\n\n")
            entry.distortions.forEach { sb.append("- **$it**\n") }
            sb.append("\n")
        }
        if (!entry.evidenceFor.isNullOrBlank()) {
            sb.append("## Evidence For\n\n${entry.evidenceFor}\n\n")
        }
        if (!entry.evidenceAgainst.isNullOrBlank()) {
            sb.append("## Evidence Against\n\n${entry.evidenceAgainst}\n\n")
        }
        if (!entry.alternativeThought.isNullOrBlank()) {
            val beliefStr = entry.beliefFinal?.let { " (Belief: $it%)" } ?: ""
            sb.append("## Rational Alternative Thought / Reframe\n\n> \"${entry.alternativeThought}\"$beliefStr\n\n")
        }
        if (!entry.techniqueUsed.isNullOrBlank()) {
            sb.append("## Restructuring Technique\n\n- **Method:** ${entry.techniqueUsed}\n")
            if (!entry.techniqueDetails.isNullOrBlank()) {
                sb.append("- **Details:** ${entry.techniqueDetails}\n")
            }
            sb.append("\n")
        }
        if (!entry.actionPlan.isNullOrBlank()) {
            sb.append("## Action Step\n\n- [ ] ${entry.actionPlan}\n\n")
        }
        if (!entry.notes.isNullOrBlank()) {
            sb.append("## Reflection & Notes\n\n${entry.notes}\n\n")
        }
        return sb.toString().trimEnd() + "\n"
    }

    private fun yamlQuote(s: String): String {
        if (s.isEmpty()) return "\"\""
        val needsQuotes = s.any { it in listOf(':', '#', '{', '}', '[', ']', ',', '&', '*', '?', '|', '-', '<', '>', '=', '!', '%', '@', '`', '"', '\'', '\n') } ||
            s.startsWith(" ") || s.endsWith(" ")
        return if (needsQuotes) {
            "\"${s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n")}\""
        } else {
            s
        }
    }

    fun parseMarkdownWithFrontmatter(content: String): Pair<Map<String, Any?>, String> {
        val trimmed = content.trim()
        if (!trimmed.startsWith("---")) return emptyMap<String, Any?>() to trimmed
        val afterFirst = trimmed.substring(3)
        val endIdx = afterFirst.indexOf("\n---")
        if (endIdx < 0) return emptyMap<String, Any?>() to trimmed
        val fmText = afterFirst.substring(0, endIdx).trim()
        val body = afterFirst.substring(endIdx + 4).trim()

        val result = LinkedHashMap<String, Any?>()
        var currentListKey: String? = null
        val currentList = mutableListOf<String>()

        fun flushList() {
            val k = currentListKey
            if (k != null) {
                result[k] = currentList.toList()
                currentListKey = null
                currentList.clear()
            }
        }

        for (rawLine in fmText.lines()) {
            val line = rawLine.trimEnd()
            if (line.isBlank() || line.trimStart().startsWith("#")) continue
            val stripped = line.trimStart()
            if (stripped.startsWith("- ") && currentListKey != null) {
                currentList.add(unquoteYaml(stripped.substring(2).trim()))
                continue
            }
            flushList()
            val colonIdx = line.indexOf(':')
            if (colonIdx <= 0) continue
            val key = line.substring(0, colonIdx).trim()
            val rawVal = line.substring(colonIdx + 1).trim()
            if (rawVal.isEmpty()) {
                currentListKey = key
            } else if (rawVal.startsWith("[") && rawVal.endsWith("]")) {
                val inner = rawVal.substring(1, rawVal.length - 1).trim()
                val items = if (inner.isEmpty()) emptyList() else inner.split(",").map { unquoteYaml(it.trim()) }
                result[key] = items
            } else {
                result[key] = parseScalarYaml(rawVal)
            }
        }
        flushList()
        return result to body
    }

    private fun unquoteYaml(s: String): String {
        if ((s.startsWith("\"") && s.endsWith("\"")) || (s.startsWith("'") && s.endsWith("'"))) {
            if (s.length >= 2) {
                return s.substring(1, s.length - 1)
                    .replace("\\n", "\n")
                    .replace("\\\"", "\"")
                    .replace("\\\\", "\\")
            }
        }
        return s
    }

    private fun parseScalarYaml(s: String): Any? {
        if (s == "null" || s == "~") return null
        if (s == "true") return true
        if (s == "false") return false
        if ((s.startsWith("\"") && s.endsWith("\"")) || (s.startsWith("'") && s.endsWith("'"))) {
            return unquoteYaml(s)
        }
        s.toLongOrNull()?.let { return it }
        s.toDoubleOrNull()?.let { return it }
        return s
    }

    private fun cleanThoughtText(raw: String): Pair<String, Int?> {
        var cleaned = raw.trim()
        if (cleaned.startsWith(">")) {
            cleaned = cleaned.trimStart('>').trim()
        }
        var belief: Int? = null
        val match = Regex("\\(Belief:\\s*(\\d+)%\\)").find(cleaned)
        if (match != null) {
            belief = match.groupValues[1].toIntOrNull()
            cleaned = cleaned.substring(0, match.range.first).trim()
        }
        cleaned = cleaned.trim('"', '\'')
        return cleaned to belief
    }

    fun markdownToEntry(content: String, filename: String? = null): MoodEntry {
        val (fm, body) = parseMarkdownWithFrontmatter(content)

        val uuid = JsonHelpers.asString(fm["uuid"])?.trim()?.lowercase()?.takeIf { it.isNotEmpty() }
            ?: TimeUtils.newUuid()
        val updatedAt = JsonHelpers.asString(fm["updated_at"])?.let { TimeUtils.normalizeUtcTimestamp(it) }
            ?: TimeUtils.utcNowIso()
        val deviceId = JsonHelpers.asString(fm["device_id"]) ?: ""
        val entryId = JsonHelpers.asLong(fm["id"])
        val timestamp = JsonHelpers.asString(fm["timestamp"]) ?: TimeUtils.localNowIso()
        val entryType = JsonHelpers.asString(fm["type"]) ?: JsonHelpers.asString(fm["entry_type"]) ?: "quick"
        val initialMood = JsonHelpers.asInt(fm["initial_mood"]) ?: JsonHelpers.asInt(fm["mood"]) ?: 5
        val finalMood = JsonHelpers.asInt(fm["final_mood"])
        val primaryEmotion = JsonHelpers.asString(fm["primary_emotion"]) ?: JsonHelpers.asString(fm["emotion"]) ?: "Neutral"
        val intensityInitial = JsonHelpers.asInt(fm["emotion_intensity_initial"]) ?: JsonHelpers.asInt(fm["intensity"]) ?: 50
        val intensityFinal = JsonHelpers.asInt(fm["emotion_intensity_final"])
        val energyLevel = JsonHelpers.asInt(fm["energy_level"])
        val distortions = JsonHelpers.asStringList(fm["distortions"])
        val tags = JsonHelpers.asStringList(fm["tags"])

        var situation = JsonHelpers.asString(fm["situation"])
        var automaticThought = JsonHelpers.asString(fm["automatic_thought"]) ?: JsonHelpers.asString(fm["thought"])
        var beliefInitial = JsonHelpers.asInt(fm["belief_initial"])
        var evidenceFor = JsonHelpers.asString(fm["evidence_for"])
        var evidenceAgainst = JsonHelpers.asString(fm["evidence_against"])
        var alternativeThought = JsonHelpers.asString(fm["alternative_thought"]) ?: JsonHelpers.asString(fm["reframe"])
        var beliefFinal = JsonHelpers.asInt(fm["belief_final"])
        var actionPlan = JsonHelpers.asString(fm["action_plan"]) ?: JsonHelpers.asString(fm["action"])
        val techniqueUsed = JsonHelpers.asString(fm["technique"]) ?: JsonHelpers.asString(fm["technique_used"])
        var notes = JsonHelpers.asString(fm["notes"])

        val sections = LinkedHashMap<String, String>()
        var currentSec = "main"
        val secLines = mutableListOf<String>()
        var topTitle: String? = null

        for (line in body.lines()) {
            if (line.startsWith("#")) {
                if (secLines.isNotEmpty()) {
                    sections[currentSec] = secLines.joinToString("\n").trim()
                    secLines.clear()
                }
                if (line.startsWith("# ") && !line.startsWith("## ")) {
                    topTitle = line.substring(2).trim()
                    currentSec = "main"
                    continue
                }
                val header = line.trimStart('#').trim().lowercase()
                currentSec = when {
                    "alternative" in header || "reframe" in header || "rational" in header -> "alternative_thought"
                    "automatic" in header || Regex("\\bnat\\b").containsMatchIn(header) || "negative thought" in header -> "automatic_thought"
                    "evidence for" in header || "supporting" in header -> "evidence_for"
                    "evidence against" in header || "contradicting" in header -> "evidence_against"
                    "situation" in header || "trigger" in header -> "situation"
                    "action" in header -> "action_plan"
                    "note" in header || "reflection" in header -> "notes"
                    else -> header
                }
            } else {
                secLines.add(line)
            }
        }
        if (secLines.isNotEmpty()) {
            sections[currentSec] = secLines.joinToString("\n").trim()
        }

        if (situation.isNullOrBlank()) {
            situation = sections["situation"] ?: topTitle ?: filename?.removeSuffix(".md")
        }
        sections["automatic_thought"]?.let { raw ->
            val (cThought, bInit) = cleanThoughtText(raw)
            if (automaticThought.isNullOrBlank()) automaticThought = cThought
            if (beliefInitial == null && bInit != null) beliefInitial = bInit
        }
        if (evidenceFor.isNullOrBlank()) evidenceFor = sections["evidence_for"]
        if (evidenceAgainst.isNullOrBlank()) evidenceAgainst = sections["evidence_against"]
        sections["alternative_thought"]?.let { raw ->
            val (cAlt, bFin) = cleanThoughtText(raw)
            if (alternativeThought.isNullOrBlank()) alternativeThought = cAlt
            if (beliefFinal == null && bFin != null) beliefFinal = bFin
        }
        if (actionPlan.isNullOrBlank() && sections.containsKey("action_plan")) {
            actionPlan = sections["action_plan"]?.removePrefix("- [ ]")?.trim()
        }
        if (notes.isNullOrBlank()) {
            notes = sections["notes"] ?: run {
                val main = sections["main"]
                if (!main.isNullOrBlank()) {
                    main.lines().filterNot { it.startsWith("- **") }.joinToString("\n").trim().takeIf { it.isNotEmpty() }
                } else null
            }
        }

        return MoodEntry(
            id = entryId,
            uuid = uuid,
            updatedAt = updatedAt,
            deviceId = deviceId,
            timestamp = timestamp,
            entryType = entryType,
            initialMood = initialMood,
            primaryEmotion = primaryEmotion,
            emotionIntensityInitial = intensityInitial,
            energyLevel = energyLevel,
            situation = situation,
            automaticThought = automaticThought,
            beliefInitial = beliefInitial,
            distortions = distortions,
            evidenceFor = evidenceFor,
            evidenceAgainst = evidenceAgainst,
            alternativeThought = alternativeThought,
            beliefFinal = beliefFinal,
            finalMood = finalMood,
            emotionIntensityFinal = intensityFinal,
            actionPlan = actionPlan,
            techniqueUsed = techniqueUsed,
            tags = tags,
            notes = notes,
        )
    }
}

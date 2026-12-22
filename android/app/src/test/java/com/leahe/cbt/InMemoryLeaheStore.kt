package com.leahe.cbt

import java.util.concurrent.atomic.AtomicLong

class InMemoryLeaheStore(
    private val deviceId: String = "test-${TimeUtils.newUuid().take(8)}",
    private val deviceName: String = "Test Device",
) : LeaheStore {
    private val idSeq = AtomicLong(1)
    private val meta = LinkedHashMap<String, String>()

    private val entries = LinkedHashMap<String, MoodEntry>()
    private val actions = LinkedHashMap<String, ActionItem>()
    private val tasks = LinkedHashMap<String, AntiProcrastinationTask>()
    private val dasList = LinkedHashMap<String, DASAssessment>()
    private val experiments = LinkedHashMap<String, BehavioralExperiment>()
    private val ladders = LinkedHashMap<String, ExposureLadder>()
    private val steps = LinkedHashMap<String, ExposureStep>()

    override fun getDeviceId(): String = deviceId
    override fun getDeviceName(): String = deviceName
    override fun getDbPath(): String = ":memory:"

    override fun getSyncMeta(key: String): String? = meta[key]
    override fun setSyncMeta(key: String, value: String) {
        meta[key] = value
    }

    override fun getSyncConfig(): SyncConfig {
        val raw = meta["sync_config_json"]
        val cfg = if (!raw.isNullOrBlank()) LeaheJson.gson.fromJson(raw, SyncConfig::class.java) else SyncConfig()
        cfg.device_id = deviceId
        if (cfg.device_name.isBlank()) cfg.device_name = deviceName
        if (cfg.git.branch.isBlank()) cfg.git.branch = "main"
        if (cfg.lan.port <= 0) cfg.lan.port = 14201
        return cfg
    }

    override fun saveSyncConfig(config: SyncConfig) {
        config.device_id = deviceId
        meta["sync_config_json"] = LeaheJson.gson.toJson(config)
    }

    override fun saveEntry(entry: MoodEntry): Long {
        if (entry.uuid.isBlank()) entry.uuid = TimeUtils.newUuid()
        entry.uuid = entry.uuid.lowercase()
        entry.id = idSeq.getAndIncrement()
        entry.deviceId = entry.deviceId.ifBlank { deviceId }
        entry.updatedAt = TimeUtils.utcNowIso()
        entries[entry.uuid] = entry.copy()
        if (!entry.actionPlan.isNullOrBlank()) {
            saveAction(ActionItem(entryId = entry.id, entryUuid = entry.uuid, createdAt = entry.timestamp, actionText = entry.actionPlan!!.trim()))
        }
        return entry.id!!
    }

    override fun updateEntry(entry: MoodEntry) {
        val existing = entries.values.find { it.id == entry.id && !it.deleted } ?: return
        entry.uuid = existing.uuid
        entry.deviceId = entry.deviceId.ifBlank { deviceId }
        entry.updatedAt = TimeUtils.utcNowIso()
        entries[existing.uuid] = entry.copy()
    }

    override fun getEntry(id: Long): MoodEntry? = entries.values.find { it.id == id && !it.deleted }?.copy()
    override fun getEntryByUuid(uuid: String, includeDeleted: Boolean): MoodEntry? {
        val e = entries[uuid.lowercase()] ?: return null
        return if (!includeDeleted && e.deleted) null else e.copy()
    }

    override fun listEntries(limit: Int, offset: Int, entryType: String?, distortion: String?, query: String?): List<MoodEntry> {
        return entries.values
            .filter { !it.deleted }
            .filter { entryType == null || it.entryType == entryType }
            .filter { distortion == null || it.distortions.contains(distortion) }
            .filter {
                query == null ||
                    (it.situation?.contains(query, true) == true) ||
                    (it.automaticThought?.contains(query, true) == true) ||
                    (it.alternativeThought?.contains(query, true) == true) ||
                    (it.notes?.contains(query, true) == true)
            }
            .sortedWith(compareByDescending<MoodEntry> { it.timestamp }.thenByDescending { it.id ?: 0 })
            .drop(offset)
            .take(limit)
            .map { it.copy() }
    }

    override fun getAllEntries(includeDeleted: Boolean): List<MoodEntry> {
        return entries.values
            .filter { includeDeleted || !it.deleted }
            .sortedWith(compareBy<MoodEntry> { it.timestamp }.thenBy { it.id ?: 0 })
            .map { it.copy() }
    }

    override fun countEntries(): Int = entries.values.count { !it.deleted }

    override fun deleteEntry(id: Long): Boolean {
        val e = entries.values.find { it.id == id && !it.deleted } ?: return false
        val now = TimeUtils.utcNowIso()
        e.deleted = true
        e.deletedAt = now
        e.updatedAt = now
        return true
    }

    override fun saveAction(action: ActionItem): Long {
        if (action.uuid.isBlank()) action.uuid = TimeUtils.newUuid()
        action.uuid = action.uuid.lowercase()
        action.id = idSeq.getAndIncrement()
        action.deviceId = action.deviceId.ifBlank { deviceId }
        action.updatedAt = TimeUtils.utcNowIso()
        if (action.entryUuid == null && action.entryId != null) {
            action.entryUuid = entries.values.find { it.id == action.entryId }?.uuid
        }
        actions[action.uuid] = action.copy()
        return action.id!!
    }

    override fun listActions(isDone: Boolean?): List<ActionItem> {
        return actions.values
            .filter { !it.deleted && (isDone == null || it.isDone == isDone) }
            .sortedWith(compareBy<ActionItem> { it.isDone }.thenByDescending { it.id ?: 0 })
            .map { it.copy() }
    }

    override fun markActionDone(id: Long, done: Boolean): Boolean {
        val a = actions.values.find { it.id == id && !it.deleted } ?: return false
        a.isDone = done
        a.completedAt = if (done) TimeUtils.localNowIso() else null
        a.updatedAt = TimeUtils.utcNowIso()
        return true
    }

    override fun deleteAction(id: Long): Boolean {
        val a = actions.values.find { it.id == id && !it.deleted } ?: return false
        val now = TimeUtils.utcNowIso()
        a.deleted = true
        a.deletedAt = now
        a.updatedAt = now
        return true
    }

    override fun saveTask(task: AntiProcrastinationTask): Long {
        if (task.uuid.isBlank()) task.uuid = TimeUtils.newUuid()
        task.uuid = task.uuid.lowercase()
        task.id = idSeq.getAndIncrement()
        task.deviceId = task.deviceId.ifBlank { deviceId }
        task.updatedAt = TimeUtils.utcNowIso()
        tasks[task.uuid] = task.copy()
        return task.id!!
    }

    override fun getTask(id: Long): AntiProcrastinationTask? = tasks.values.find { it.id == id && !it.deleted }?.copy()

    override fun listTasks(status: String?): List<AntiProcrastinationTask> {
        return tasks.values
            .filter { !it.deleted && (status == null || it.status == status) }
            .sortedByDescending { it.id ?: 0 }
            .map { it.copy() }
    }

    override fun completeTask(id: Long, actualDifficulty: Int, actualPleasure: Int, notes: String?): AntiProcrastinationTask? {
        val t = tasks.values.find { it.id == id && !it.deleted } ?: return null
        t.actualDifficulty = actualDifficulty
        t.actualPleasure = actualPleasure
        t.status = "completed"
        t.completedAt = TimeUtils.localNowIso()
        if (!notes.isNullOrBlank()) t.notes = listOfNotNull(t.notes, notes).joinToString(" | ")
        t.updatedAt = TimeUtils.utcNowIso()
        return t.copy()
    }

    override fun deleteTask(id: Long): Boolean {
        val t = tasks.values.find { it.id == id && !it.deleted } ?: return false
        val now = TimeUtils.utcNowIso()
        t.deleted = true
        t.deletedAt = now
        t.updatedAt = now
        return true
    }

    override fun saveDas(assessment: DASAssessment): Long {
        if (assessment.uuid.isBlank()) assessment.uuid = TimeUtils.newUuid()
        assessment.uuid = assessment.uuid.lowercase()
        assessment.id = idSeq.getAndIncrement()
        assessment.deviceId = assessment.deviceId.ifBlank { deviceId }
        assessment.updatedAt = TimeUtils.utcNowIso()
        dasList[assessment.uuid] = assessment.copy()
        return assessment.id!!
    }

    override fun listDas(): List<DASAssessment> = dasList.values.filter { !it.deleted }.sortedByDescending { it.id ?: 0 }.map { it.copy() }

    override fun saveExperiment(exp: BehavioralExperiment): Long {
        if (exp.uuid.isBlank()) exp.uuid = TimeUtils.newUuid()
        exp.uuid = exp.uuid.lowercase()
        exp.id = idSeq.getAndIncrement()
        exp.deviceId = exp.deviceId.ifBlank { deviceId }
        exp.updatedAt = TimeUtils.utcNowIso()
        experiments[exp.uuid] = exp.copy()
        return exp.id!!
    }

    override fun getExperiment(id: Long): BehavioralExperiment? = experiments.values.find { it.id == id && !it.deleted }?.copy()

    override fun listExperiments(status: String?): List<BehavioralExperiment> =
        experiments.values.filter { !it.deleted && (status == null || it.status == status) }.sortedByDescending { it.id ?: 0 }.map { it.copy() }

    override fun completeExperiment(id: Long, actualOutcome: String, actualSeverity: Int, fearRealized: Boolean, conclusion: String): BehavioralExperiment? {
        val ex = experiments.values.find { it.id == id && !it.deleted } ?: return null
        ex.actualOutcome = actualOutcome
        ex.actualSeverity = actualSeverity
        ex.fearRealized = fearRealized
        ex.conclusion = conclusion
        ex.status = "completed"
        ex.completedAt = TimeUtils.localNowIso()
        ex.updatedAt = TimeUtils.utcNowIso()
        return ex.copy()
    }

    override fun deleteExperiment(id: Long): Boolean {
        val ex = experiments.values.find { it.id == id && !it.deleted } ?: return false
        val now = TimeUtils.utcNowIso()
        ex.deleted = true
        ex.deletedAt = now
        ex.updatedAt = now
        return true
    }

    override fun saveLadder(ladder: ExposureLadder): Long {
        if (ladder.uuid.isBlank()) ladder.uuid = TimeUtils.newUuid()
        ladder.uuid = ladder.uuid.lowercase()
        ladder.id = idSeq.getAndIncrement()
        ladder.deviceId = ladder.deviceId.ifBlank { deviceId }
        ladder.updatedAt = TimeUtils.utcNowIso()
        ladders[ladder.uuid] = ladder.copy(steps = emptyList())
        return ladder.id!!
    }

    override fun getLadder(id: Long): ExposureLadder? {
        val l = ladders.values.find { it.id == id && !it.deleted } ?: return null
        return l.copy(steps = listExposureSteps(l.id))
    }

    override fun listLadders(): List<ExposureLadder> {
        return ladders.values.filter { !it.deleted }.sortedByDescending { it.id ?: 0 }.map { it.copy(steps = listExposureSteps(it.id)) }
    }

    override fun deleteLadder(id: Long): Boolean {
        val l = ladders.values.find { it.id == id && !it.deleted } ?: return false
        val now = TimeUtils.utcNowIso()
        for (s in steps.values) {
            if (s.ladderId == id && !s.deleted) {
                s.deleted = true
                s.deletedAt = now
                s.updatedAt = now
            }
        }
        l.deleted = true
        l.deletedAt = now
        l.updatedAt = now
        return true
    }

    override fun saveExposureStep(step: ExposureStep): Long {
        if (step.uuid.isBlank()) step.uuid = TimeUtils.newUuid()
        step.uuid = step.uuid.lowercase()
        step.id = idSeq.getAndIncrement()
        step.deviceId = step.deviceId.ifBlank { deviceId }
        step.updatedAt = TimeUtils.utcNowIso()
        if (step.ladderUuid == null && step.ladderId > 0) {
            step.ladderUuid = ladders.values.find { it.id == step.ladderId }?.uuid
        }
        steps[step.uuid] = step.copy()
        return step.id!!
    }

    override fun getExposureStep(id: Long): ExposureStep? = steps.values.find { it.id == id && !it.deleted }?.copy()

    override fun listExposureSteps(ladderId: Long?): List<ExposureStep> {
        return steps.values
            .filter { !it.deleted && (ladderId == null || it.ladderId == ladderId) }
            .sortedWith(compareBy<ExposureStep> { it.targetSuds }.thenBy { it.stepOrder })
            .map { it.copy() }
    }

    override fun practiceExposureStep(stepId: Long, preSuds: Int, postSuds: Int, notes: String?): ExposureStep? {
        val s = steps.values.find { it.id == stepId && !it.deleted } ?: return null
        s.repetitionsDone += 1
        s.lastPreSuds = preSuds
        s.lastPostSuds = postSuds
        val drop = preSuds - postSuds
        if (postSuds <= 25 || (drop >= 20 && postSuds <= 40)) {
            s.status = "mastered"
            s.completedAt = TimeUtils.localNowIso()
        } else if (s.status == "pending") {
            s.status = "in_progress"
        }
        if (!notes.isNullOrBlank()) s.notes = listOfNotNull(s.notes, notes).joinToString(" | ")
        s.updatedAt = TimeUtils.utcNowIso()
        return s.copy()
    }

    override fun deleteExposureStep(stepId: Long): Boolean {
        val s = steps.values.find { it.id == stepId && !it.deleted } ?: return false
        val now = TimeUtils.utcNowIso()
        s.deleted = true
        s.deletedAt = now
        s.updatedAt = now
        return true
    }

    override fun backupAll(): Map<String, Any?> = linkedMapOf(
        "version" to 1,
        "exported_at" to TimeUtils.localNowIso(),
        "entries" to entries.values.filter { !it.deleted }.map { it.toApiMap() },
        "actions" to actions.values.filter { !it.deleted }.map { it.toApiMap() },
        "tasks" to tasks.values.filter { !it.deleted }.map { it.toApiMap() },
        "das" to dasList.values.filter { !it.deleted }.map { it.toApiMap() },
        "experiments" to experiments.values.filter { !it.deleted }.map { it.toApiMap() },
        "ladders" to ladders.values.filter { !it.deleted }.map { it.toApiMap() },
        "exposure_steps" to steps.values.filter { !it.deleted }.map { it.toApiMap() },
    )

    @Suppress("UNCHECKED_CAST")
    override fun restoreAll(data: Map<String, Any?>): Map<String, Int> {
        val now = TimeUtils.utcNowIso()
        val entryIdToUuid = HashMap<Long, String>()
        val ladderIdToUuid = HashMap<Long, String>()
        val counts = linkedMapOf<String, Int>()

        val entriesRaw = (data["entries"] as? List<Map<String, Any?>>).orEmpty()
        for (raw in entriesRaw) {
            val oldId = JsonHelpers.asLong(raw["id"])
            val uuid = JsonHelpers.asString(raw["uuid"])?.lowercase() ?: TimeUtils.newUuid()
            if (oldId != null) entryIdToUuid[oldId] = uuid
            upsertSyncRecordInternal(SyncEnvelope(1, "entry", uuid, now, JsonHelpers.asString(raw["device_id"]) ?: deviceId, false, null, raw), ignoreLww = true)
        }
        counts["entries"] = entriesRaw.size

        val laddersRaw = (data["ladders"] as? List<Map<String, Any?>>).orEmpty()
        for (raw in laddersRaw) {
            val oldId = JsonHelpers.asLong(raw["id"])
            val uuid = JsonHelpers.asString(raw["uuid"])?.lowercase() ?: TimeUtils.newUuid()
            if (oldId != null) ladderIdToUuid[oldId] = uuid
            upsertSyncRecordInternal(SyncEnvelope(1, "ladder", uuid, now, JsonHelpers.asString(raw["device_id"]) ?: deviceId, false, null, raw), ignoreLww = true)
        }
        counts["ladders"] = laddersRaw.size

        val actionsRaw = (data["actions"] as? List<Map<String, Any?>>).orEmpty()
        for (raw in actionsRaw) {
            val m = raw.toMutableMap()
            val oldEntryId = JsonHelpers.asLong(m["entry_id"])
            if (m["entry_uuid"] == null && oldEntryId != null) m["entry_uuid"] = entryIdToUuid[oldEntryId]
            val uuid = JsonHelpers.asString(m["uuid"])?.lowercase() ?: TimeUtils.newUuid()
            upsertSyncRecordInternal(SyncEnvelope(1, "action", uuid, now, JsonHelpers.asString(m["device_id"]) ?: deviceId, false, null, m), ignoreLww = true)
        }
        counts["actions"] = actionsRaw.size

        for ((field, entity) in listOf("tasks" to "task", "das" to "das", "experiments" to "experiment")) {
            val list = (data[field] as? List<Map<String, Any?>>).orEmpty()
            for (raw in list) {
                val uuid = JsonHelpers.asString(raw["uuid"])?.lowercase() ?: TimeUtils.newUuid()
                upsertSyncRecordInternal(SyncEnvelope(1, entity, uuid, now, JsonHelpers.asString(raw["device_id"]) ?: deviceId, false, null, raw), ignoreLww = true)
            }
            counts[field] = list.size
        }

        val stepsRaw = (data["exposure_steps"] as? List<Map<String, Any?>>).orEmpty()
        for (raw in stepsRaw) {
            val m = raw.toMutableMap()
            val oldLadderId = JsonHelpers.asLong(m["ladder_id"])
            if (m["ladder_uuid"] == null && oldLadderId != null) m["ladder_uuid"] = ladderIdToUuid[oldLadderId]
            val uuid = JsonHelpers.asString(m["uuid"])?.lowercase() ?: TimeUtils.newUuid()
            upsertSyncRecordInternal(SyncEnvelope(1, "exposure_step", uuid, now, JsonHelpers.asString(m["device_id"]) ?: deviceId, false, null, m), ignoreLww = true)
        }
        counts["exposure_steps"] = stepsRaw.size
        return counts
    }

    override fun clearAllSoftDelete(): Int {
        val now = TimeUtils.utcNowIso()
        var cnt = 0
        entries.values.filter { !it.deleted }.forEach { it.deleted = true; it.deletedAt = now; it.updatedAt = now; cnt++ }
        actions.values.filter { !it.deleted }.forEach { it.deleted = true; it.deletedAt = now; it.updatedAt = now; cnt++ }
        tasks.values.filter { !it.deleted }.forEach { it.deleted = true; it.deletedAt = now; it.updatedAt = now; cnt++ }
        dasList.values.filter { !it.deleted }.forEach { it.deleted = true; it.deletedAt = now; it.updatedAt = now; cnt++ }
        experiments.values.filter { !it.deleted }.forEach { it.deleted = true; it.deletedAt = now; it.updatedAt = now; cnt++ }
        ladders.values.filter { !it.deleted }.forEach { it.deleted = true; it.deletedAt = now; it.updatedAt = now; cnt++ }
        steps.values.filter { !it.deleted }.forEach { it.deleted = true; it.deletedAt = now; it.updatedAt = now; cnt++ }
        return cnt
    }

    override fun getSyncManifest(): Map<String, SyncManifestEntry> {
        val out = LinkedHashMap<String, SyncManifestEntry>()
        entries.values.forEach { out["entry:${it.uuid}"] = SyncManifestEntry(TimeUtils.normalizeUtcTimestamp(it.updatedAt), it.deviceId, it.deleted) }
        actions.values.forEach { out["action:${it.uuid}"] = SyncManifestEntry(TimeUtils.normalizeUtcTimestamp(it.updatedAt), it.deviceId, it.deleted) }
        tasks.values.forEach { out["task:${it.uuid}"] = SyncManifestEntry(TimeUtils.normalizeUtcTimestamp(it.updatedAt), it.deviceId, it.deleted) }
        dasList.values.forEach { out["das:${it.uuid}"] = SyncManifestEntry(TimeUtils.normalizeUtcTimestamp(it.updatedAt), it.deviceId, it.deleted) }
        experiments.values.forEach { out["experiment:${it.uuid}"] = SyncManifestEntry(TimeUtils.normalizeUtcTimestamp(it.updatedAt), it.deviceId, it.deleted) }
        ladders.values.forEach { out["ladder:${it.uuid}"] = SyncManifestEntry(TimeUtils.normalizeUtcTimestamp(it.updatedAt), it.deviceId, it.deleted) }
        steps.values.forEach { out["exposure_step:${it.uuid}"] = SyncManifestEntry(TimeUtils.normalizeUtcTimestamp(it.updatedAt), it.deviceId, it.deleted) }
        return out
    }

    override fun exportSyncRecords(entityType: String?, includeDeleted: Boolean): List<SyncEnvelope> {
        val out = mutableListOf<SyncEnvelope>()
        if (entityType == null || entityType == "entry") {
            entries.values.filter { includeDeleted || !it.deleted }.forEach { e ->
                out.add(SyncEnvelope(1, "entry", e.uuid, TimeUtils.normalizeUtcTimestamp(e.updatedAt), e.deviceId, e.deleted, e.deletedAt, linkedMapOf(
                    "timestamp" to e.timestamp, "entry_type" to e.entryType, "initial_mood" to e.initialMood,
                    "primary_emotion" to e.primaryEmotion, "emotion_intensity_initial" to e.emotionIntensityInitial,
                    "energy_level" to e.energyLevel, "situation" to e.situation, "automatic_thought" to e.automaticThought,
                    "belief_initial" to e.beliefInitial, "distortions" to e.distortions, "evidence_for" to e.evidenceFor,
                    "evidence_against" to e.evidenceAgainst, "alternative_thought" to e.alternativeThought,
                    "belief_final" to e.beliefFinal, "final_mood" to e.finalMood, "emotion_intensity_final" to e.emotionIntensityFinal,
                    "action_plan" to e.actionPlan, "technique_used" to e.techniqueUsed, "technique_details" to e.techniqueDetails,
                    "tags" to e.tags, "notes" to e.notes,
                )))
            }
        }
        if (entityType == null || entityType == "action") {
            actions.values.filter { includeDeleted || !it.deleted }.forEach { a ->
                val entryUuid = a.entryUuid ?: a.entryId?.let { eid -> entries.values.find { it.id == eid }?.uuid }
                out.add(SyncEnvelope(1, "action", a.uuid, TimeUtils.normalizeUtcTimestamp(a.updatedAt), a.deviceId, a.deleted, a.deletedAt, linkedMapOf(
                    "entry_uuid" to entryUuid, "created_at" to a.createdAt,
                    "action_text" to a.actionText, "is_done" to a.isDone, "completed_at" to a.completedAt,
                )))
            }
        }
        if (entityType == null || entityType == "task") {
            tasks.values.filter { includeDeleted || !it.deleted }.forEach { t ->
                out.add(SyncEnvelope(1, "task", t.uuid, TimeUtils.normalizeUtcTimestamp(t.updatedAt), t.deviceId, t.deleted, t.deletedAt, linkedMapOf(
                    "created_at" to t.createdAt, "task_name" to t.taskName, "predicted_difficulty" to t.predictedDifficulty,
                    "predicted_pleasure" to t.predictedPleasure, "actual_difficulty" to t.actualDifficulty,
                    "actual_pleasure" to t.actualPleasure, "status" to t.status, "completed_at" to t.completedAt, "notes" to t.notes,
                )))
            }
        }
        if (entityType == null || entityType == "das") {
            dasList.values.filter { includeDeleted || !it.deleted }.forEach { d ->
                out.add(SyncEnvelope(1, "das", d.uuid, TimeUtils.normalizeUtcTimestamp(d.updatedAt), d.deviceId, d.deleted, d.deletedAt, linkedMapOf(
                    "timestamp" to d.timestamp, "scores_json" to d.scoresJson, "total_score" to d.totalScore,
                    "top_vulnerabilities" to d.topVulnerabilities, "notes" to d.notes,
                )))
            }
        }
        if (entityType == null || entityType == "experiment") {
            experiments.values.filter { includeDeleted || !it.deleted }.forEach { ex ->
                out.add(SyncEnvelope(1, "experiment", ex.uuid, TimeUtils.normalizeUtcTimestamp(ex.updatedAt), ex.deviceId, ex.deleted, ex.deletedAt, linkedMapOf(
                    "created_at" to ex.createdAt, "title" to ex.title, "fear_prediction" to ex.fearPrediction,
                    "predicted_belief" to ex.predictedBelief, "experiment_plan" to ex.experimentPlan,
                    "actual_outcome" to ex.actualOutcome, "actual_severity" to ex.actualSeverity,
                    "fear_realized" to ex.fearRealized, "conclusion" to ex.conclusion, "status" to ex.status,
                    "completed_at" to ex.completedAt, "notes" to ex.notes,
                )))
            }
        }
        if (entityType == null || entityType == "ladder") {
            ladders.values.filter { includeDeleted || !it.deleted }.forEach { l ->
                out.add(SyncEnvelope(1, "ladder", l.uuid, TimeUtils.normalizeUtcTimestamp(l.updatedAt), l.deviceId, l.deleted, l.deletedAt, linkedMapOf(
                    "created_at" to l.createdAt, "fear_theme" to l.fearTheme, "notes" to l.notes,
                )))
            }
        }
        if (entityType == null || entityType == "exposure_step") {
            steps.values.filter { includeDeleted || !it.deleted }.forEach { s ->
                val ladderUuid = s.ladderUuid ?: ladders.values.find { it.id == s.ladderId }?.uuid
                out.add(SyncEnvelope(1, "exposure_step", s.uuid, TimeUtils.normalizeUtcTimestamp(s.updatedAt), s.deviceId, s.deleted, s.deletedAt, linkedMapOf(
                    "ladder_uuid" to ladderUuid, "step_order" to s.stepOrder,
                    "description" to s.description, "target_suds" to s.targetSuds, "repetitions_done" to s.repetitionsDone,
                    "last_pre_suds" to s.lastPreSuds, "last_post_suds" to s.lastPostSuds, "status" to s.status,
                    "completed_at" to s.completedAt, "notes" to s.notes,
                )))
            }
        }
        return out
    }

    override fun upsertSyncRecord(envelope: SyncEnvelope): UpsertOutcome =
        upsertSyncRecordInternal(envelope, ignoreLww = false)

    private fun upsertSyncRecordInternal(envelope: SyncEnvelope, ignoreLww: Boolean): UpsertOutcome {
        val uuid = envelope.uuid.trim().lowercase()
        val incUpd = TimeUtils.normalizeUtcTimestamp(envelope.updated_at)
        val incDev = envelope.device_id
        val incDel = envelope.deleted
        val incDelAt = envelope.deleted_at?.let { TimeUtils.normalizeUtcTimestamp(it) } ?: if (incDel) incUpd else null
        val p = envelope.payload

        fun checkExisting(existingUpd: String?, existingDev: String?): Boolean {
            if (ignoreLww || existingUpd.isNullOrBlank()) return true
            return PortableStore.compareLww(incUpd, incDev, existingUpd, existingDev) > 0
        }

        return when (envelope.entity_type) {
            "entry" -> {
                val ex = entries[uuid]
                if (ex != null && !checkExisting(ex.updatedAt, ex.deviceId)) return UpsertOutcome.SKIPPED
                val rec = MoodEntry(
                    id = ex?.id ?: idSeq.getAndIncrement(),
                    uuid = uuid, updatedAt = incUpd, deviceId = incDev, deleted = incDel, deletedAt = incDelAt,
                    timestamp = JsonHelpers.asString(p["timestamp"]) ?: TimeUtils.localNowIso(),
                    entryType = JsonHelpers.asString(p["entry_type"]) ?: "quick",
                    initialMood = JsonHelpers.asInt(p["initial_mood"]) ?: 5,
                    primaryEmotion = JsonHelpers.asString(p["primary_emotion"]) ?: "Neutral",
                    emotionIntensityInitial = JsonHelpers.asInt(p["emotion_intensity_initial"]) ?: 50,
                    energyLevel = JsonHelpers.asInt(p["energy_level"]),
                    situation = JsonHelpers.asString(p["situation"]),
                    automaticThought = JsonHelpers.asString(p["automatic_thought"]),
                    beliefInitial = JsonHelpers.asInt(p["belief_initial"]),
                    distortions = JsonHelpers.asStringList(p["distortions"]),
                    evidenceFor = JsonHelpers.asString(p["evidence_for"]),
                    evidenceAgainst = JsonHelpers.asString(p["evidence_against"]),
                    alternativeThought = JsonHelpers.asString(p["alternative_thought"]),
                    beliefFinal = JsonHelpers.asInt(p["belief_final"]),
                    finalMood = JsonHelpers.asInt(p["final_mood"]),
                    emotionIntensityFinal = JsonHelpers.asInt(p["emotion_intensity_final"]),
                    actionPlan = JsonHelpers.asString(p["action_plan"]),
                    techniqueUsed = JsonHelpers.asString(p["technique_used"]),
                    techniqueDetails = JsonHelpers.asJsonOrString(p["technique_details"]),
                    tags = JsonHelpers.asStringList(p["tags"]),
                    notes = JsonHelpers.asString(p["notes"]),
                )
                entries[uuid] = rec
                actions.values.filter { it.entryUuid == uuid }.forEach { it.entryId = rec.id }
                if (incDel) UpsertOutcome.TOMBSTONE_APPLIED else if (ex != null) UpsertOutcome.UPDATED else UpsertOutcome.IMPORTED
            }
            "action" -> {
                val ex = actions[uuid]
                if (ex != null && !checkExisting(ex.updatedAt, ex.deviceId)) return UpsertOutcome.SKIPPED
                val entryUuid = JsonHelpers.asString(p["entry_uuid"])?.lowercase()
                val resolvedEntryId = entryUuid?.let { entries[it]?.id }
                actions[uuid] = ActionItem(
                    id = ex?.id ?: idSeq.getAndIncrement(),
                    uuid = uuid, updatedAt = incUpd, deviceId = incDev, deleted = incDel, deletedAt = incDelAt,
                    entryId = resolvedEntryId, entryUuid = entryUuid,
                    createdAt = JsonHelpers.asString(p["created_at"]) ?: TimeUtils.localNowIso(),
                    actionText = JsonHelpers.asString(p["action_text"]) ?: "",
                    isDone = JsonHelpers.asBool(p["is_done"]) ?: false,
                    completedAt = JsonHelpers.asString(p["completed_at"]),
                )
                if (incDel) UpsertOutcome.TOMBSTONE_APPLIED else if (ex != null) UpsertOutcome.UPDATED else UpsertOutcome.IMPORTED
            }
            "task" -> {
                val ex = tasks[uuid]
                if (ex != null && !checkExisting(ex.updatedAt, ex.deviceId)) return UpsertOutcome.SKIPPED
                tasks[uuid] = AntiProcrastinationTask(
                    id = ex?.id ?: idSeq.getAndIncrement(),
                    uuid = uuid, updatedAt = incUpd, deviceId = incDev, deleted = incDel, deletedAt = incDelAt,
                    createdAt = JsonHelpers.asString(p["created_at"]) ?: TimeUtils.localNowIso(),
                    taskName = JsonHelpers.asString(p["task_name"]) ?: "",
                    predictedDifficulty = JsonHelpers.asInt(p["predicted_difficulty"]) ?: 50,
                    predictedPleasure = JsonHelpers.asInt(p["predicted_pleasure"]) ?: 50,
                    actualDifficulty = JsonHelpers.asInt(p["actual_difficulty"]),
                    actualPleasure = JsonHelpers.asInt(p["actual_pleasure"]),
                    status = JsonHelpers.asString(p["status"]) ?: "pending",
                    completedAt = JsonHelpers.asString(p["completed_at"]),
                    notes = JsonHelpers.asString(p["notes"]),
                )
                if (incDel) UpsertOutcome.TOMBSTONE_APPLIED else if (ex != null) UpsertOutcome.UPDATED else UpsertOutcome.IMPORTED
            }
            "das" -> {
                val ex = dasList[uuid]
                if (ex != null && !checkExisting(ex.updatedAt, ex.deviceId)) return UpsertOutcome.SKIPPED
                dasList[uuid] = DASAssessment(
                    id = ex?.id ?: idSeq.getAndIncrement(),
                    uuid = uuid, updatedAt = incUpd, deviceId = incDev, deleted = incDel, deletedAt = incDelAt,
                    timestamp = JsonHelpers.asString(p["timestamp"]) ?: TimeUtils.localNowIso(),
                    scoresJson = JsonHelpers.asString(p["scores_json"]) ?: "{}",
                    totalScore = JsonHelpers.asInt(p["total_score"]) ?: 0,
                    topVulnerabilities = JsonHelpers.asString(p["top_vulnerabilities"]) ?: "",
                    notes = JsonHelpers.asString(p["notes"]),
                )
                if (incDel) UpsertOutcome.TOMBSTONE_APPLIED else if (ex != null) UpsertOutcome.UPDATED else UpsertOutcome.IMPORTED
            }
            "experiment" -> {
                val ex = experiments[uuid]
                if (ex != null && !checkExisting(ex.updatedAt, ex.deviceId)) return UpsertOutcome.SKIPPED
                experiments[uuid] = BehavioralExperiment(
                    id = ex?.id ?: idSeq.getAndIncrement(),
                    uuid = uuid, updatedAt = incUpd, deviceId = incDev, deleted = incDel, deletedAt = incDelAt,
                    createdAt = JsonHelpers.asString(p["created_at"]) ?: TimeUtils.localNowIso(),
                    title = JsonHelpers.asString(p["title"]) ?: "",
                    fearPrediction = JsonHelpers.asString(p["fear_prediction"]) ?: "",
                    predictedBelief = JsonHelpers.asInt(p["predicted_belief"]) ?: 80,
                    experimentPlan = JsonHelpers.asString(p["experiment_plan"]) ?: "",
                    actualOutcome = JsonHelpers.asString(p["actual_outcome"]),
                    actualSeverity = JsonHelpers.asInt(p["actual_severity"]),
                    fearRealized = JsonHelpers.asBool(p["fear_realized"]),
                    conclusion = JsonHelpers.asString(p["conclusion"]),
                    status = JsonHelpers.asString(p["status"]) ?: "pending",
                    completedAt = JsonHelpers.asString(p["completed_at"]),
                    notes = JsonHelpers.asString(p["notes"]),
                )
                if (incDel) UpsertOutcome.TOMBSTONE_APPLIED else if (ex != null) UpsertOutcome.UPDATED else UpsertOutcome.IMPORTED
            }
            "ladder" -> {
                val ex = ladders[uuid]
                if (ex != null && !checkExisting(ex.updatedAt, ex.deviceId)) return UpsertOutcome.SKIPPED
                val rec = ExposureLadder(
                    id = ex?.id ?: idSeq.getAndIncrement(),
                    uuid = uuid, updatedAt = incUpd, deviceId = incDev, deleted = incDel, deletedAt = incDelAt,
                    createdAt = JsonHelpers.asString(p["created_at"]) ?: TimeUtils.localNowIso(),
                    fearTheme = JsonHelpers.asString(p["fear_theme"]) ?: "",
                    notes = JsonHelpers.asString(p["notes"]),
                )
                ladders[uuid] = rec
                steps.values.filter { it.ladderUuid == uuid }.forEach { it.ladderId = rec.id ?: 0L }
                if (incDel) UpsertOutcome.TOMBSTONE_APPLIED else if (ex != null) UpsertOutcome.UPDATED else UpsertOutcome.IMPORTED
            }
            "exposure_step" -> {
                val ex = steps[uuid]
                if (ex != null && !checkExisting(ex.updatedAt, ex.deviceId)) return UpsertOutcome.SKIPPED
                val ladderUuid = JsonHelpers.asString(p["ladder_uuid"])?.lowercase()
                val resolvedLadderId = ladderUuid?.let { ladders[it]?.id } ?: 0L
                steps[uuid] = ExposureStep(
                    id = ex?.id ?: idSeq.getAndIncrement(),
                    uuid = uuid, updatedAt = incUpd, deviceId = incDev, deleted = incDel, deletedAt = incDelAt,
                    ladderId = resolvedLadderId, ladderUuid = ladderUuid,
                    stepOrder = JsonHelpers.asInt(p["step_order"]) ?: 1,
                    description = JsonHelpers.asString(p["description"]) ?: "",
                    targetSuds = JsonHelpers.asInt(p["target_suds"]) ?: 50,
                    repetitionsDone = JsonHelpers.asInt(p["repetitions_done"]) ?: 0,
                    lastPreSuds = JsonHelpers.asInt(p["last_pre_suds"]),
                    lastPostSuds = JsonHelpers.asInt(p["last_post_suds"]),
                    status = JsonHelpers.asString(p["status"]) ?: "pending",
                    completedAt = JsonHelpers.asString(p["completed_at"]),
                    notes = JsonHelpers.asString(p["notes"]),
                )
                if (incDel) UpsertOutcome.TOMBSTONE_APPLIED else if (ex != null) UpsertOutcome.UPDATED else UpsertOutcome.IMPORTED
            }
            else -> UpsertOutcome.SKIPPED
        }
    }
}

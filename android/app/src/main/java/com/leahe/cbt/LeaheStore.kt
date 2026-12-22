package com.leahe.cbt

interface LeaheStore {
    fun getDeviceId(): String
    fun getDeviceName(): String
    fun getDbPath(): String

    fun getSyncMeta(key: String): String?
    fun setSyncMeta(key: String, value: String)
    fun getSyncConfig(): SyncConfig
    fun saveSyncConfig(config: SyncConfig)

    // Entries
    fun saveEntry(entry: MoodEntry): Long
    fun updateEntry(entry: MoodEntry)
    fun getEntry(id: Long): MoodEntry?
    fun getEntryByUuid(uuid: String, includeDeleted: Boolean = false): MoodEntry?
    fun listEntries(
        limit: Int = 50,
        offset: Int = 0,
        entryType: String? = null,
        distortion: String? = null,
        query: String? = null,
    ): List<MoodEntry>
    fun getAllEntries(includeDeleted: Boolean = false): List<MoodEntry>
    fun countEntries(): Int
    fun deleteEntry(id: Long): Boolean

    // Actions
    fun saveAction(action: ActionItem): Long
    fun listActions(isDone: Boolean? = null): List<ActionItem>
    fun markActionDone(id: Long, done: Boolean = true): Boolean
    fun deleteAction(id: Long): Boolean

    // Anti-Procrastination Tasks
    fun saveTask(task: AntiProcrastinationTask): Long
    fun getTask(id: Long): AntiProcrastinationTask?
    fun listTasks(status: String? = null): List<AntiProcrastinationTask>
    fun completeTask(id: Long, actualDifficulty: Int = 50, actualPleasure: Int = 50, notes: String? = null): AntiProcrastinationTask?
    fun deleteTask(id: Long): Boolean

    // DAS Assessments
    fun saveDas(assessment: DASAssessment): Long
    fun listDas(): List<DASAssessment>

    // Behavioral Experiments
    fun saveExperiment(exp: BehavioralExperiment): Long
    fun getExperiment(id: Long): BehavioralExperiment?
    fun listExperiments(status: String? = null): List<BehavioralExperiment>
    fun completeExperiment(
        id: Long,
        actualOutcome: String,
        actualSeverity: Int = 0,
        fearRealized: Boolean = false,
        conclusion: String = "",
    ): BehavioralExperiment?
    fun deleteExperiment(id: Long): Boolean

    // Exposure Ladders & Steps
    fun saveLadder(ladder: ExposureLadder): Long
    fun getLadder(id: Long): ExposureLadder?
    fun listLadders(): List<ExposureLadder>
    fun deleteLadder(id: Long): Boolean

    fun saveExposureStep(step: ExposureStep): Long
    fun getExposureStep(id: Long): ExposureStep?
    fun listExposureSteps(ladderId: Long? = null): List<ExposureStep>
    fun practiceExposureStep(stepId: Long, preSuds: Int, postSuds: Int, notes: String? = null): ExposureStep?
    fun deleteExposureStep(stepId: Long): Boolean

    // Backup / Restore / Clear
    fun backupAll(): Map<String, Any?>
    fun restoreAll(data: Map<String, Any?>): Map<String, Int>
    fun clearAllSoftDelete(): Int

    // Sync Engine Primitives
    fun getSyncManifest(): Map<String, SyncManifestEntry>
    fun exportSyncRecords(entityType: String? = null, includeDeleted: Boolean = true): List<SyncEnvelope>
    fun upsertSyncRecord(envelope: SyncEnvelope): UpsertOutcome
}

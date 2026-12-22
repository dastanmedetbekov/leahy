package com.leahe.cbt

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.os.Build

class LeaheDbHelper(
    context: Context,
    dbName: String = "leahe.db",
) : SQLiteOpenHelper(context, dbName, null, DATABASE_VERSION), LeaheStore {

    companion object {
        const val DATABASE_VERSION = 1
    }

    private val writeLock = Any()
    private val dbFilePath: String = context.getDatabasePath(dbName).absolutePath

    init {
        setWriteAheadLoggingEnabled(true)
    }

    override fun onConfigure(db: SQLiteDatabase) {
        super.onConfigure(db)
        db.enableWriteAheadLogging()
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS entries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                entry_type TEXT NOT NULL,
                initial_mood INTEGER NOT NULL,
                primary_emotion TEXT NOT NULL,
                emotion_intensity_initial INTEGER NOT NULL,
                energy_level INTEGER,
                situation TEXT,
                automatic_thought TEXT,
                belief_initial INTEGER,
                distortions TEXT,
                evidence_for TEXT,
                evidence_against TEXT,
                alternative_thought TEXT,
                belief_final INTEGER,
                final_mood INTEGER,
                emotion_intensity_final INTEGER,
                action_plan TEXT,
                technique_used TEXT,
                technique_details TEXT,
                tags TEXT,
                notes TEXT,
                uuid TEXT,
                updated_at TEXT,
                device_id TEXT,
                deleted INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT
            )
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS actions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                entry_id INTEGER,
                created_at TEXT NOT NULL,
                action_text TEXT NOT NULL,
                is_done INTEGER DEFAULT 0,
                completed_at TEXT,
                uuid TEXT,
                updated_at TEXT,
                device_id TEXT,
                deleted INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT,
                entry_uuid TEXT
            )
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS anti_procrastination_tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                task_name TEXT NOT NULL,
                predicted_difficulty INTEGER NOT NULL,
                predicted_pleasure INTEGER NOT NULL,
                actual_difficulty INTEGER,
                actual_pleasure INTEGER,
                status TEXT NOT NULL DEFAULT 'pending',
                completed_at TEXT,
                notes TEXT,
                uuid TEXT,
                updated_at TEXT,
                device_id TEXT,
                deleted INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT
            )
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS das_assessments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                scores_json TEXT NOT NULL,
                total_score INTEGER NOT NULL,
                top_vulnerabilities TEXT NOT NULL,
                notes TEXT,
                uuid TEXT,
                updated_at TEXT,
                device_id TEXT,
                deleted INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT
            )
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS behavioral_experiments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                title TEXT NOT NULL,
                fear_prediction TEXT NOT NULL,
                predicted_belief INTEGER NOT NULL,
                experiment_plan TEXT NOT NULL,
                actual_outcome TEXT,
                actual_severity INTEGER,
                fear_realized INTEGER,
                conclusion TEXT,
                status TEXT NOT NULL DEFAULT 'pending',
                completed_at TEXT,
                notes TEXT,
                uuid TEXT,
                updated_at TEXT,
                device_id TEXT,
                deleted INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT
            )
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS exposure_ladders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                fear_theme TEXT NOT NULL,
                notes TEXT,
                uuid TEXT,
                updated_at TEXT,
                device_id TEXT,
                deleted INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT
            )
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS exposure_steps (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ladder_id INTEGER NOT NULL,
                step_order INTEGER NOT NULL,
                description TEXT NOT NULL,
                target_suds INTEGER NOT NULL,
                repetitions_done INTEGER DEFAULT 0,
                last_pre_suds INTEGER,
                last_post_suds INTEGER,
                status TEXT NOT NULL DEFAULT 'pending',
                completed_at TEXT,
                notes TEXT,
                uuid TEXT,
                updated_at TEXT,
                device_id TEXT,
                deleted INTEGER NOT NULL DEFAULT 0,
                deleted_at TEXT,
                ladder_uuid TEXT
            )
            """.trimIndent(),
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS sync_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """.trimIndent(),
        )
        createIndexes(db)
    }

    private fun createIndexes(db: SQLiteDatabase) {
        val stmts = listOf(
            "CREATE INDEX IF NOT EXISTS idx_entries_timestamp ON entries(timestamp)",
            "CREATE INDEX IF NOT EXISTS idx_entries_type ON entries(entry_type)",
            "CREATE INDEX IF NOT EXISTS idx_entries_technique ON entries(technique_used)",
            "CREATE INDEX IF NOT EXISTS idx_actions_status ON actions(is_done)",
            "CREATE INDEX IF NOT EXISTS idx_procrastination_status ON anti_procrastination_tasks(status)",
            "CREATE INDEX IF NOT EXISTS idx_exp_status ON behavioral_experiments(status)",
            "CREATE INDEX IF NOT EXISTS idx_ladder_steps ON exposure_steps(ladder_id)",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_entries_uuid ON entries(uuid)",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_actions_uuid ON actions(uuid)",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_uuid ON anti_procrastination_tasks(uuid)",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_das_uuid ON das_assessments(uuid)",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_experiments_uuid ON behavioral_experiments(uuid)",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_ladders_uuid ON exposure_ladders(uuid)",
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_exposure_steps_uuid ON exposure_steps(uuid)",
        )
        for (sql in stmts) {
            db.execSQL(sql)
        }
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        ensureSchemaMigration(db)
    }

    override fun onOpen(db: SQLiteDatabase) {
        super.onOpen(db)
        ensureSchemaMigration(db)
    }

    private fun ensureSchemaMigration(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS sync_meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """.trimIndent(),
        )
        val tables = listOf(
            "entries",
            "actions",
            "anti_procrastination_tasks",
            "das_assessments",
            "behavioral_experiments",
            "exposure_ladders",
            "exposure_steps",
        )
        for (tbl in tables) {
            val cols = getTableColumns(db, tbl)
            if ("uuid" !in cols) db.execSQL("ALTER TABLE $tbl ADD COLUMN uuid TEXT")
            if ("updated_at" !in cols) db.execSQL("ALTER TABLE $tbl ADD COLUMN updated_at TEXT")
            if ("device_id" !in cols) db.execSQL("ALTER TABLE $tbl ADD COLUMN device_id TEXT")
            if ("deleted" !in cols) db.execSQL("ALTER TABLE $tbl ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0")
            if ("deleted_at" !in cols) db.execSQL("ALTER TABLE $tbl ADD COLUMN deleted_at TEXT")
        }
        val actionCols = getTableColumns(db, "actions")
        if ("entry_uuid" !in actionCols) db.execSQL("ALTER TABLE actions ADD COLUMN entry_uuid TEXT")
        val stepCols = getTableColumns(db, "exposure_steps")
        if ("ladder_uuid" !in stepCols) db.execSQL("ALTER TABLE exposure_steps ADD COLUMN ladder_uuid TEXT")

        createIndexes(db)
    }

    private fun getTableColumns(db: SQLiteDatabase, table: String): Set<String> {
        val cols = HashSet<String>()
        db.rawQuery("PRAGMA table_info($table)", null).use { c ->
            val idx = c.getColumnIndex("name")
            while (c.moveToNext()) {
                if (idx >= 0) cols.add(c.getString(idx))
            }
        }
        return cols
    }

    override fun getDbPath(): String = dbFilePath

    override fun getDeviceId(): String {
        synchronized(writeLock) {
            val db = writableDatabase
            db.rawQuery("SELECT value FROM sync_meta WHERE key = 'device_id'", null).use { c ->
                if (c.moveToFirst()) return c.getString(0)
            }
            val newId = "android-${TimeUtils.newUuid().take(12)}"
            val cv = ContentValues().apply {
                put("key", "device_id")
                put("value", newId)
            }
            db.insertWithOnConflict("sync_meta", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            return newId
        }
    }

    override fun getDeviceName(): String {
        val model = Build.MODEL?.takeIf { it.isNotBlank() } ?: "Android"
        val man = Build.MANUFACTURER?.takeIf { it.isNotBlank() }
        return if (man != null && !model.lowercase().startsWith(man.lowercase())) "$man $model" else model
    }

    override fun getSyncMeta(key: String): String? {
        readableDatabase.rawQuery("SELECT value FROM sync_meta WHERE key = ?", arrayOf(key)).use { c ->
            return if (c.moveToFirst()) c.getString(0) else null
        }
    }

    override fun setSyncMeta(key: String, value: String) {
        synchronized(writeLock) {
            val cv = ContentValues().apply {
                put("key", key)
                put("value", value)
            }
            writableDatabase.insertWithOnConflict("sync_meta", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
        }
    }

    private fun nonNullStr(v: String?, fallback: String = ""): String = v ?: fallback

    override fun getSyncConfig(): SyncConfig {
        val devId = getDeviceId()
        val devName = getSyncMeta("device_name") ?: getDeviceName()
        val raw = getSyncMeta("sync_config_json")
        val cfg = if (!raw.isNullOrBlank()) {
            try {
                LeaheJson.gson.fromJson(raw, SyncConfig::class.java) ?: SyncConfig()
            } catch (_: Exception) {
                SyncConfig()
            }
        } else {
            SyncConfig()
        }
        cfg.device_id = devId
        cfg.device_name = nonNullStr(cfg.device_name).ifBlank { devName }
        @Suppress("USELESS_ELVIS")
        if ((cfg.git as GitSyncConfig?) == null) cfg.git = GitSyncConfig()
        cfg.git.repo_dir = nonNullStr(cfg.git.repo_dir)
        cfg.git.remote_url = nonNullStr(cfg.git.remote_url)
        cfg.git.branch = nonNullStr(cfg.git.branch).ifBlank { "main" }
        cfg.git.username = nonNullStr(cfg.git.username)
        cfg.git.author_name = nonNullStr(cfg.git.author_name)
        cfg.git.author_email = nonNullStr(cfg.git.author_email)
        cfg.git.token = nonNullStr(cfg.git.token)
        @Suppress("USELESS_ELVIS")
        if ((cfg.external as ExternalSyncConfig?) == null) cfg.external = ExternalSyncConfig()
        cfg.external.sync_dir = nonNullStr(cfg.external.sync_dir)
        cfg.external.saf_uri = nonNullStr(cfg.external.saf_uri)
        @Suppress("USELESS_ELVIS")
        if ((cfg.lan as LanSyncConfig?) == null) cfg.lan = LanSyncConfig()
        cfg.lan.token = nonNullStr(cfg.lan.token)
        if (cfg.lan.port <= 0) cfg.lan.port = 14201
        @Suppress("USELESS_ELVIS")
        if ((cfg.lan.peers as List<String>?) == null) cfg.lan.peers = emptyList()
        @Suppress("USELESS_ELVIS")
        if ((cfg.last_sync as LastSyncTimestamps?) == null) cfg.last_sync = LastSyncTimestamps()
        return cfg
    }

    override fun saveSyncConfig(config: SyncConfig) {
        config.device_id = getDeviceId()
        if (config.device_name.isNotBlank()) {
            setSyncMeta("device_name", config.device_name)
        }
        setSyncMeta("sync_config_json", LeaheJson.gson.toJson(config))
    }

    // --- Entries ---

    override fun saveEntry(entry: MoodEntry): Long {
        synchronized(writeLock) {
            val db = writableDatabase
            val devId = entry.deviceId.ifBlank { getDeviceId() }
            if (entry.uuid.isBlank()) entry.uuid = TimeUtils.newUuid()
            entry.deviceId = devId
            entry.updatedAt = TimeUtils.utcNowIso()

            val cv = entryToContentValues(entry)
            val id = db.insertOrThrow("entries", null, cv)
            entry.id = id

            if (!entry.actionPlan.isNullOrBlank()) {
                val action = ActionItem(
                    entryId = id,
                    entryUuid = entry.uuid,
                    createdAt = entry.timestamp,
                    actionText = entry.actionPlan!!.trim(),
                    deviceId = devId,
                )
                val acv = actionToContentValues(action)
                db.insert("actions", null, acv)
            }
            return id
        }
    }

    override fun updateEntry(entry: MoodEntry) {
        val id = entry.id ?: throw IllegalArgumentException("Entry has no ID to update")
        synchronized(writeLock) {
            val devId = entry.deviceId.ifBlank { getDeviceId() }
            entry.deviceId = devId
            entry.updatedAt = TimeUtils.utcNowIso()
            val cv = entryToContentValues(entry)
            writableDatabase.update("entries", cv, "id = ?", arrayOf(id.toString()))
        }
    }

    override fun getEntry(id: Long): MoodEntry? {
        readableDatabase.rawQuery(
            "SELECT * FROM entries WHERE id = ? AND COALESCE(deleted, 0) = 0",
            arrayOf(id.toString()),
        ).use { c ->
            return if (c.moveToFirst()) cursorToEntry(c) else null
        }
    }

    override fun getEntryByUuid(uuid: String, includeDeleted: Boolean): MoodEntry? {
        val sql = if (includeDeleted) {
            "SELECT * FROM entries WHERE uuid = ?"
        } else {
            "SELECT * FROM entries WHERE uuid = ? AND COALESCE(deleted, 0) = 0"
        }
        readableDatabase.rawQuery(sql, arrayOf(uuid.lowercase())).use { c ->
            return if (c.moveToFirst()) cursorToEntry(c) else null
        }
    }

    override fun listEntries(
        limit: Int,
        offset: Int,
        entryType: String?,
        distortion: String?,
        query: String?,
    ): List<MoodEntry> {
        val conds = mutableListOf("COALESCE(deleted, 0) = 0")
        val params = mutableListOf<String>()
        if (!entryType.isNullOrBlank()) {
            conds.add("entry_type = ?")
            params.add(entryType)
        }
        if (!distortion.isNullOrBlank()) {
            conds.add("distortions LIKE ?")
            params.add("%\"$distortion\"%")
        }
        if (!query.isNullOrBlank()) {
            conds.add("(situation LIKE ? OR automatic_thought LIKE ? OR alternative_thought LIKE ? OR notes LIKE ?)")
            val w = "%$query%"
            params.addAll(listOf(w, w, w, w))
        }
        val sql = "SELECT * FROM entries WHERE ${conds.joinToString(" AND ")} ORDER BY timestamp DESC, id DESC LIMIT ? OFFSET ?"
        params.add(limit.toString())
        params.add(offset.toString())

        val out = mutableListOf<MoodEntry>()
        readableDatabase.rawQuery(sql, params.toTypedArray()).use { c ->
            while (c.moveToNext()) out.add(cursorToEntry(c))
        }
        return out
    }

    override fun getAllEntries(includeDeleted: Boolean): List<MoodEntry> {
        val sql = if (includeDeleted) {
            "SELECT * FROM entries ORDER BY timestamp ASC, id ASC"
        } else {
            "SELECT * FROM entries WHERE COALESCE(deleted, 0) = 0 ORDER BY timestamp ASC, id ASC"
        }
        val out = mutableListOf<MoodEntry>()
        readableDatabase.rawQuery(sql, null).use { c ->
            while (c.moveToNext()) out.add(cursorToEntry(c))
        }
        return out
    }

    override fun countEntries(): Int {
        readableDatabase.rawQuery(
            "SELECT COUNT(*) FROM entries WHERE COALESCE(deleted, 0) = 0",
            null,
        ).use { c ->
            return if (c.moveToFirst()) c.getInt(0) else 0
        }
    }

    override fun deleteEntry(id: Long): Boolean {
        synchronized(writeLock) {
            val now = TimeUtils.utcNowIso()
            val cv = ContentValues().apply {
                put("deleted", 1)
                put("deleted_at", now)
                put("updated_at", now)
            }
            return writableDatabase.update(
                "entries",
                cv,
                "id = ? AND COALESCE(deleted, 0) = 0",
                arrayOf(id.toString()),
            ) > 0
        }
    }

    // --- Actions ---

    override fun saveAction(action: ActionItem): Long {
        synchronized(writeLock) {
            val db = writableDatabase
            if (action.uuid.isBlank()) action.uuid = TimeUtils.newUuid()
            action.deviceId = action.deviceId.ifBlank { getDeviceId() }
            action.updatedAt = TimeUtils.utcNowIso()
            if (action.entryUuid == null && action.entryId != null) {
                action.entryUuid = resolveUuidById(db, "entries", action.entryId!!)
            }
            val id = db.insertOrThrow("actions", null, actionToContentValues(action))
            action.id = id
            return id
        }
    }

    override fun listActions(isDone: Boolean?): List<ActionItem> {
        val conds = mutableListOf("COALESCE(deleted, 0) = 0")
        val params = mutableListOf<String>()
        if (isDone != null) {
            conds.add("is_done = ?")
            params.add(if (isDone) "1" else "0")
        }
        val sql = "SELECT * FROM actions WHERE ${conds.joinToString(" AND ")} ORDER BY is_done ASC, id DESC"
        val out = mutableListOf<ActionItem>()
        readableDatabase.rawQuery(sql, params.toTypedArray()).use { c ->
            while (c.moveToNext()) out.add(cursorToAction(c))
        }
        return out
    }

    override fun markActionDone(id: Long, done: Boolean): Boolean {
        synchronized(writeLock) {
            val now = TimeUtils.utcNowIso()
            val cv = ContentValues().apply {
                put("is_done", if (done) 1 else 0)
                if (done) put("completed_at", TimeUtils.localNowIso()) else putNull("completed_at")
                put("updated_at", now)
            }
            return writableDatabase.update(
                "actions",
                cv,
                "id = ? AND COALESCE(deleted, 0) = 0",
                arrayOf(id.toString()),
            ) > 0
        }
    }

    override fun deleteAction(id: Long): Boolean {
        synchronized(writeLock) {
            val now = TimeUtils.utcNowIso()
            val cv = ContentValues().apply {
                put("deleted", 1)
                put("deleted_at", now)
                put("updated_at", now)
            }
            return writableDatabase.update(
                "actions",
                cv,
                "id = ? AND COALESCE(deleted, 0) = 0",
                arrayOf(id.toString()),
            ) > 0
        }
    }

    // --- Anti-Procrastination Tasks ---

    override fun saveTask(task: AntiProcrastinationTask): Long {
        synchronized(writeLock) {
            if (task.uuid.isBlank()) task.uuid = TimeUtils.newUuid()
            task.deviceId = task.deviceId.ifBlank { getDeviceId() }
            task.updatedAt = TimeUtils.utcNowIso()
            val id = writableDatabase.insertOrThrow("anti_procrastination_tasks", null, taskToContentValues(task))
            task.id = id
            return id
        }
    }

    override fun getTask(id: Long): AntiProcrastinationTask? {
        readableDatabase.rawQuery(
            "SELECT * FROM anti_procrastination_tasks WHERE id = ? AND COALESCE(deleted, 0) = 0",
            arrayOf(id.toString()),
        ).use { c ->
            return if (c.moveToFirst()) cursorToTask(c) else null
        }
    }

    override fun listTasks(status: String?): List<AntiProcrastinationTask> {
        val conds = mutableListOf("COALESCE(deleted, 0) = 0")
        val params = mutableListOf<String>()
        if (!status.isNullOrBlank()) {
            conds.add("status = ?")
            params.add(status)
        }
        val sql = "SELECT * FROM anti_procrastination_tasks WHERE ${conds.joinToString(" AND ")} ORDER BY status ASC, id DESC"
        val out = mutableListOf<AntiProcrastinationTask>()
        readableDatabase.rawQuery(sql, params.toTypedArray()).use { c ->
            while (c.moveToNext()) out.add(cursorToTask(c))
        }
        return out
    }

    override fun completeTask(
        id: Long,
        actualDifficulty: Int,
        actualPleasure: Int,
        notes: String?,
    ): AntiProcrastinationTask? {
        synchronized(writeLock) {
            val task = getTask(id) ?: return null
            task.actualDifficulty = actualDifficulty
            task.actualPleasure = actualPleasure
            task.status = "completed"
            task.completedAt = TimeUtils.localNowIso()
            if (!notes.isNullOrBlank()) {
                task.notes = listOfNotNull(task.notes?.takeIf { it.isNotBlank() }, notes).joinToString(" | ")
            }
            task.updatedAt = TimeUtils.utcNowIso()
            writableDatabase.update("anti_procrastination_tasks", taskToContentValues(task), "id = ?", arrayOf(id.toString()))
            return task
        }
    }

    override fun deleteTask(id: Long): Boolean {
        synchronized(writeLock) {
            val now = TimeUtils.utcNowIso()
            val cv = ContentValues().apply {
                put("deleted", 1)
                put("deleted_at", now)
                put("updated_at", now)
            }
            return writableDatabase.update(
                "anti_procrastination_tasks",
                cv,
                "id = ? AND COALESCE(deleted, 0) = 0",
                arrayOf(id.toString()),
            ) > 0
        }
    }

    // --- DAS Assessments ---

    override fun saveDas(assessment: DASAssessment): Long {
        synchronized(writeLock) {
            if (assessment.uuid.isBlank()) assessment.uuid = TimeUtils.newUuid()
            assessment.deviceId = assessment.deviceId.ifBlank { getDeviceId() }
            assessment.updatedAt = TimeUtils.utcNowIso()
            val id = writableDatabase.insertOrThrow("das_assessments", null, dasToContentValues(assessment))
            assessment.id = id
            return id
        }
    }

    override fun listDas(): List<DASAssessment> {
        val out = mutableListOf<DASAssessment>()
        readableDatabase.rawQuery(
            "SELECT * FROM das_assessments WHERE COALESCE(deleted, 0) = 0 ORDER BY id DESC",
            null,
        ).use { c ->
            while (c.moveToNext()) out.add(cursorToDas(c))
        }
        return out
    }

    // --- Behavioral Experiments ---

    override fun saveExperiment(exp: BehavioralExperiment): Long {
        synchronized(writeLock) {
            if (exp.uuid.isBlank()) exp.uuid = TimeUtils.newUuid()
            exp.deviceId = exp.deviceId.ifBlank { getDeviceId() }
            exp.updatedAt = TimeUtils.utcNowIso()
            val id = writableDatabase.insertOrThrow("behavioral_experiments", null, experimentToContentValues(exp))
            exp.id = id
            return id
        }
    }

    override fun getExperiment(id: Long): BehavioralExperiment? {
        readableDatabase.rawQuery(
            "SELECT * FROM behavioral_experiments WHERE id = ? AND COALESCE(deleted, 0) = 0",
            arrayOf(id.toString()),
        ).use { c ->
            return if (c.moveToFirst()) cursorToExperiment(c) else null
        }
    }

    override fun listExperiments(status: String?): List<BehavioralExperiment> {
        val conds = mutableListOf("COALESCE(deleted, 0) = 0")
        val params = mutableListOf<String>()
        if (!status.isNullOrBlank()) {
            conds.add("status = ?")
            params.add(status)
        }
        val sql = "SELECT * FROM behavioral_experiments WHERE ${conds.joinToString(" AND ")} ORDER BY id DESC"
        val out = mutableListOf<BehavioralExperiment>()
        readableDatabase.rawQuery(sql, params.toTypedArray()).use { c ->
            while (c.moveToNext()) out.add(cursorToExperiment(c))
        }
        return out
    }

    override fun completeExperiment(
        id: Long,
        actualOutcome: String,
        actualSeverity: Int,
        fearRealized: Boolean,
        conclusion: String,
    ): BehavioralExperiment? {
        synchronized(writeLock) {
            val exp = getExperiment(id) ?: return null
            exp.actualOutcome = actualOutcome
            exp.actualSeverity = actualSeverity
            exp.fearRealized = fearRealized
            exp.conclusion = conclusion
            exp.status = "completed"
            exp.completedAt = TimeUtils.localNowIso()
            exp.updatedAt = TimeUtils.utcNowIso()
            writableDatabase.update("behavioral_experiments", experimentToContentValues(exp), "id = ?", arrayOf(id.toString()))
            return exp
        }
    }

    override fun deleteExperiment(id: Long): Boolean {
        synchronized(writeLock) {
            val now = TimeUtils.utcNowIso()
            val cv = ContentValues().apply {
                put("deleted", 1)
                put("deleted_at", now)
                put("updated_at", now)
            }
            return writableDatabase.update(
                "behavioral_experiments",
                cv,
                "id = ? AND COALESCE(deleted, 0) = 0",
                arrayOf(id.toString()),
            ) > 0
        }
    }

    // --- Exposure Ladders & Steps ---

    override fun saveLadder(ladder: ExposureLadder): Long {
        synchronized(writeLock) {
            if (ladder.uuid.isBlank()) ladder.uuid = TimeUtils.newUuid()
            ladder.deviceId = ladder.deviceId.ifBlank { getDeviceId() }
            ladder.updatedAt = TimeUtils.utcNowIso()
            val id = writableDatabase.insertOrThrow("exposure_ladders", null, ladderToContentValues(ladder))
            ladder.id = id
            return id
        }
    }

    override fun getLadder(id: Long): ExposureLadder? {
        readableDatabase.rawQuery(
            "SELECT * FROM exposure_ladders WHERE id = ? AND COALESCE(deleted, 0) = 0",
            arrayOf(id.toString()),
        ).use { c ->
            if (c.moveToFirst()) {
                val ladder = cursorToLadder(c)
                ladder.steps = listExposureSteps(id)
                return ladder
            }
        }
        return null
    }

    override fun listLadders(): List<ExposureLadder> {
        val out = mutableListOf<ExposureLadder>()
        readableDatabase.rawQuery(
            "SELECT * FROM exposure_ladders WHERE COALESCE(deleted, 0) = 0 ORDER BY id DESC",
            null,
        ).use { c ->
            while (c.moveToNext()) {
                val ladder = cursorToLadder(c)
                ladder.steps = listExposureSteps(ladder.id)
                out.add(ladder)
            }
        }
        return out
    }

    override fun deleteLadder(id: Long): Boolean {
        synchronized(writeLock) {
            val db = writableDatabase
            val now = TimeUtils.utcNowIso()
            val stepCv = ContentValues().apply {
                put("deleted", 1)
                put("deleted_at", now)
                put("updated_at", now)
            }
            db.update("exposure_steps", stepCv, "ladder_id = ? AND COALESCE(deleted, 0) = 0", arrayOf(id.toString()))

            val ladderCv = ContentValues().apply {
                put("deleted", 1)
                put("deleted_at", now)
                put("updated_at", now)
            }
            return db.update("exposure_ladders", ladderCv, "id = ? AND COALESCE(deleted, 0) = 0", arrayOf(id.toString())) > 0
        }
    }

    override fun saveExposureStep(step: ExposureStep): Long {
        synchronized(writeLock) {
            val db = writableDatabase
            if (step.uuid.isBlank()) step.uuid = TimeUtils.newUuid()
            step.deviceId = step.deviceId.ifBlank { getDeviceId() }
            step.updatedAt = TimeUtils.utcNowIso()
            if (step.ladderUuid == null && step.ladderId > 0) {
                step.ladderUuid = resolveUuidById(db, "exposure_ladders", step.ladderId)
            }
            val id = db.insertOrThrow("exposure_steps", null, stepToContentValues(step))
            step.id = id
            return id
        }
    }

    override fun getExposureStep(id: Long): ExposureStep? {
        readableDatabase.rawQuery(
            "SELECT * FROM exposure_steps WHERE id = ? AND COALESCE(deleted, 0) = 0",
            arrayOf(id.toString()),
        ).use { c ->
            return if (c.moveToFirst()) cursorToStep(c) else null
        }
    }

    override fun listExposureSteps(ladderId: Long?): List<ExposureStep> {
        val sql = if (ladderId != null) {
            "SELECT * FROM exposure_steps WHERE ladder_id = ? AND COALESCE(deleted, 0) = 0 ORDER BY target_suds ASC, step_order ASC"
        } else {
            "SELECT * FROM exposure_steps WHERE COALESCE(deleted, 0) = 0 ORDER BY target_suds ASC, step_order ASC"
        }
        val params = if (ladderId != null) arrayOf(ladderId.toString()) else null
        val out = mutableListOf<ExposureStep>()
        readableDatabase.rawQuery(sql, params).use { c ->
            while (c.moveToNext()) out.add(cursorToStep(c))
        }
        return out
    }

    override fun practiceExposureStep(stepId: Long, preSuds: Int, postSuds: Int, notes: String?): ExposureStep? {
        synchronized(writeLock) {
            val step = getExposureStep(stepId) ?: return null
            step.repetitionsDone += 1
            step.lastPreSuds = preSuds
            step.lastPostSuds = postSuds
            val drop = preSuds - postSuds
            if (postSuds <= 25 || (drop >= 20 && postSuds <= 40)) {
                step.status = "mastered"
                step.completedAt = TimeUtils.localNowIso()
            } else if (step.status == "pending") {
                step.status = "in_progress"
            }
            if (!notes.isNullOrBlank()) {
                step.notes = listOfNotNull(step.notes?.takeIf { it.isNotBlank() }, notes).joinToString(" | ")
            }
            step.updatedAt = TimeUtils.utcNowIso()
            writableDatabase.update("exposure_steps", stepToContentValues(step), "id = ?", arrayOf(stepId.toString()))
            return step
        }
    }

    override fun deleteExposureStep(stepId: Long): Boolean {
        synchronized(writeLock) {
            val now = TimeUtils.utcNowIso()
            val cv = ContentValues().apply {
                put("deleted", 1)
                put("deleted_at", now)
                put("updated_at", now)
            }
            return writableDatabase.update(
                "exposure_steps",
                cv,
                "id = ? AND COALESCE(deleted, 0) = 0",
                arrayOf(stepId.toString()),
            ) > 0
        }
    }

    // --- Backup / Restore / Clear ---

    override fun backupAll(): Map<String, Any?> {
        val db = readableDatabase
        return linkedMapOf(
            "version" to 1,
            "exported_at" to TimeUtils.localNowIso(),
            "entries" to queryRowsAsMaps(db, "SELECT * FROM entries WHERE COALESCE(deleted, 0) = 0"),
            "actions" to queryRowsAsMaps(db, "SELECT * FROM actions WHERE COALESCE(deleted, 0) = 0"),
            "tasks" to queryRowsAsMaps(db, "SELECT * FROM anti_procrastination_tasks WHERE COALESCE(deleted, 0) = 0"),
            "das" to queryRowsAsMaps(db, "SELECT * FROM das_assessments WHERE COALESCE(deleted, 0) = 0"),
            "experiments" to queryRowsAsMaps(db, "SELECT * FROM behavioral_experiments WHERE COALESCE(deleted, 0) = 0"),
            "ladders" to queryRowsAsMaps(db, "SELECT * FROM exposure_ladders WHERE COALESCE(deleted, 0) = 0"),
            "exposure_steps" to queryRowsAsMaps(db, "SELECT * FROM exposure_steps WHERE COALESCE(deleted, 0) = 0"),
        )
    }

    @Suppress("UNCHECKED_CAST")
    override fun restoreAll(data: Map<String, Any?>): Map<String, Int> {
        synchronized(writeLock) {
            val devId = getDeviceId()
            val now = TimeUtils.utcNowIso()
            val entryIdToUuid = HashMap<Long, String>()
            val ladderIdToUuid = HashMap<Long, String>()
            var entriesCount = 0
            var actionsCount = 0
            var tasksCount = 0
            var dasCount = 0
            var experimentsCount = 0
            var laddersCount = 0
            var stepsCount = 0

            val db = writableDatabase
            db.beginTransaction()
            try {
                for (raw in (data["entries"] as? List<Map<String, Any?>>).orEmpty()) {
                    val oldId = JsonHelpers.asLong(raw["id"])
                    val uuid = JsonHelpers.asString(raw["uuid"])?.lowercase() ?: TimeUtils.newUuid()
                    if (oldId != null) entryIdToUuid[oldId] = uuid
                    val env = SyncEnvelope(1, "entry", uuid, now, JsonHelpers.asString(raw["device_id"]) ?: devId, false, null, raw)
                    upsertSyncRecordInTx(db, env, ignoreLww = true)
                    entriesCount++
                }
                for (raw in (data["ladders"] as? List<Map<String, Any?>>).orEmpty()) {
                    val oldId = JsonHelpers.asLong(raw["id"])
                    val uuid = JsonHelpers.asString(raw["uuid"])?.lowercase() ?: TimeUtils.newUuid()
                    if (oldId != null) ladderIdToUuid[oldId] = uuid
                    val env = SyncEnvelope(1, "ladder", uuid, now, JsonHelpers.asString(raw["device_id"]) ?: devId, false, null, raw)
                    upsertSyncRecordInTx(db, env, ignoreLww = true)
                    laddersCount++
                }
                for (raw in (data["actions"] as? List<Map<String, Any?>>).orEmpty()) {
                    val m = raw.toMutableMap()
                    val oldEntryId = JsonHelpers.asLong(m["entry_id"])
                    if (m["entry_uuid"] == null && oldEntryId != null) {
                        m["entry_uuid"] = entryIdToUuid[oldEntryId]
                    }
                    val uuid = JsonHelpers.asString(m["uuid"])?.lowercase() ?: TimeUtils.newUuid()
                    val env = SyncEnvelope(1, "action", uuid, now, JsonHelpers.asString(m["device_id"]) ?: devId, false, null, m)
                    upsertSyncRecordInTx(db, env, ignoreLww = true)
                    actionsCount++
                }
                for (raw in (data["tasks"] as? List<Map<String, Any?>>).orEmpty()) {
                    val uuid = JsonHelpers.asString(raw["uuid"])?.lowercase() ?: TimeUtils.newUuid()
                    val env = SyncEnvelope(1, "task", uuid, now, JsonHelpers.asString(raw["device_id"]) ?: devId, false, null, raw)
                    upsertSyncRecordInTx(db, env, ignoreLww = true)
                    tasksCount++
                }
                for (raw in (data["das"] as? List<Map<String, Any?>>).orEmpty()) {
                    val uuid = JsonHelpers.asString(raw["uuid"])?.lowercase() ?: TimeUtils.newUuid()
                    val env = SyncEnvelope(1, "das", uuid, now, JsonHelpers.asString(raw["device_id"]) ?: devId, false, null, raw)
                    upsertSyncRecordInTx(db, env, ignoreLww = true)
                    dasCount++
                }
                for (raw in (data["experiments"] as? List<Map<String, Any?>>).orEmpty()) {
                    val uuid = JsonHelpers.asString(raw["uuid"])?.lowercase() ?: TimeUtils.newUuid()
                    val env = SyncEnvelope(1, "experiment", uuid, now, JsonHelpers.asString(raw["device_id"]) ?: devId, false, null, raw)
                    upsertSyncRecordInTx(db, env, ignoreLww = true)
                    experimentsCount++
                }
                for (raw in (data["exposure_steps"] as? List<Map<String, Any?>>).orEmpty()) {
                    val m = raw.toMutableMap()
                    val oldLadderId = JsonHelpers.asLong(m["ladder_id"])
                    if (m["ladder_uuid"] == null && oldLadderId != null) {
                        m["ladder_uuid"] = ladderIdToUuid[oldLadderId]
                    }
                    val uuid = JsonHelpers.asString(m["uuid"])?.lowercase() ?: TimeUtils.newUuid()
                    val env = SyncEnvelope(1, "exposure_step", uuid, now, JsonHelpers.asString(m["device_id"]) ?: devId, false, null, m)
                    upsertSyncRecordInTx(db, env, ignoreLww = true)
                    stepsCount++
                }
                db.setTransactionSuccessful()
            } finally {
                db.endTransaction()
            }
            return linkedMapOf(
                "entries" to entriesCount,
                "actions" to actionsCount,
                "tasks" to tasksCount,
                "das" to dasCount,
                "experiments" to experimentsCount,
                "ladders" to laddersCount,
                "exposure_steps" to stepsCount,
            )
        }
    }

    override fun clearAllSoftDelete(): Int {
        synchronized(writeLock) {
            val now = TimeUtils.utcNowIso()
            val cv = ContentValues().apply {
                put("deleted", 1)
                put("deleted_at", now)
                put("updated_at", now)
            }
            val tables = listOf(
                "entries",
                "actions",
                "anti_procrastination_tasks",
                "das_assessments",
                "behavioral_experiments",
                "exposure_ladders",
                "exposure_steps",
            )
            var total = 0
            val db = writableDatabase
            db.beginTransaction()
            try {
                for (t in tables) {
                    total += db.update(t, cv, "COALESCE(deleted, 0) = 0", null)
                }
                db.setTransactionSuccessful()
            } finally {
                db.endTransaction()
            }
            return total
        }
    }

    // --- Sync Primitives ---

    override fun getSyncManifest(): Map<String, SyncManifestEntry> {
        val out = LinkedHashMap<String, SyncManifestEntry>()
        val mapping = listOf(
            "entry" to "entries",
            "action" to "actions",
            "task" to "anti_procrastination_tasks",
            "das" to "das_assessments",
            "experiment" to "behavioral_experiments",
            "ladder" to "exposure_ladders",
            "exposure_step" to "exposure_steps",
        )
        val db = readableDatabase
        for ((entityType, table) in mapping) {
            db.rawQuery("SELECT uuid, updated_at, device_id, COALESCE(deleted, 0) FROM $table WHERE uuid IS NOT NULL", null).use { c ->
                while (c.moveToNext()) {
                    val uuid = c.getString(0)?.lowercase() ?: continue
                    val updatedAt = TimeUtils.normalizeUtcTimestamp(c.getString(1))
                    val devId = c.getString(2) ?: ""
                    val deleted = c.getInt(3) != 0
                    out["$entityType:$uuid"] = SyncManifestEntry(updatedAt, devId, deleted)
                }
            }
        }
        return out
    }

    override fun exportSyncRecords(entityType: String?, includeDeleted: Boolean): List<SyncEnvelope> {
        val out = mutableListOf<SyncEnvelope>()
        val db = readableDatabase
        val whereDeleted = if (includeDeleted) "" else " WHERE COALESCE(deleted, 0) = 0"

        if (entityType == null || entityType == "entry") {
            db.rawQuery("SELECT * FROM entries$whereDeleted", null).use { c ->
                while (c.moveToNext()) {
                    val e = cursorToEntry(c)
                    out.add(
                        SyncEnvelope(
                            schema_version = 1,
                            entity_type = "entry",
                            uuid = e.uuid,
                            updated_at = TimeUtils.normalizeUtcTimestamp(e.updatedAt),
                            device_id = e.deviceId,
                            deleted = e.deleted,
                            deleted_at = e.deletedAt,
                            payload = linkedMapOf(
                                "timestamp" to e.timestamp,
                                "entry_type" to e.entryType,
                                "initial_mood" to e.initialMood,
                                "primary_emotion" to e.primaryEmotion,
                                "emotion_intensity_initial" to e.emotionIntensityInitial,
                                "energy_level" to e.energyLevel,
                                "situation" to e.situation,
                                "automatic_thought" to e.automaticThought,
                                "belief_initial" to e.beliefInitial,
                                "distortions" to e.distortions,
                                "evidence_for" to e.evidenceFor,
                                "evidence_against" to e.evidenceAgainst,
                                "alternative_thought" to e.alternativeThought,
                                "belief_final" to e.beliefFinal,
                                "final_mood" to e.finalMood,
                                "emotion_intensity_final" to e.emotionIntensityFinal,
                                "action_plan" to e.actionPlan,
                                "technique_used" to e.techniqueUsed,
                                "technique_details" to e.techniqueDetails,
                                "tags" to e.tags,
                                "notes" to e.notes,
                            ),
                        ),
                    )
                }
            }
        }

        if (entityType == null || entityType == "action") {
            db.rawQuery("SELECT * FROM actions$whereDeleted", null).use { c ->
                while (c.moveToNext()) {
                    val a = cursorToAction(c)
                    val entryUuid = a.entryUuid ?: a.entryId?.let { resolveUuidById(db, "entries", it) }
                    out.add(
                        SyncEnvelope(
                            schema_version = 1,
                            entity_type = "action",
                            uuid = a.uuid,
                            updated_at = TimeUtils.normalizeUtcTimestamp(a.updatedAt),
                            device_id = a.deviceId,
                            deleted = a.deleted,
                            deleted_at = a.deletedAt,
                            payload = linkedMapOf(
                                "entry_uuid" to entryUuid,
                                "created_at" to a.createdAt,
                                "action_text" to a.actionText,
                                "is_done" to a.isDone,
                                "completed_at" to a.completedAt,
                            ),
                        ),
                    )
                }
            }
        }

        if (entityType == null || entityType == "task") {
            db.rawQuery("SELECT * FROM anti_procrastination_tasks$whereDeleted", null).use { c ->
                while (c.moveToNext()) {
                    val t = cursorToTask(c)
                    out.add(
                        SyncEnvelope(
                            schema_version = 1,
                            entity_type = "task",
                            uuid = t.uuid,
                            updated_at = TimeUtils.normalizeUtcTimestamp(t.updatedAt),
                            device_id = t.deviceId,
                            deleted = t.deleted,
                            deleted_at = t.deletedAt,
                            payload = linkedMapOf(
                                "created_at" to t.createdAt,
                                "task_name" to t.taskName,
                                "predicted_difficulty" to t.predictedDifficulty,
                                "predicted_pleasure" to t.predictedPleasure,
                                "actual_difficulty" to t.actualDifficulty,
                                "actual_pleasure" to t.actualPleasure,
                                "status" to t.status,
                                "completed_at" to t.completedAt,
                                "notes" to t.notes,
                            ),
                        ),
                    )
                }
            }
        }

        if (entityType == null || entityType == "das") {
            db.rawQuery("SELECT * FROM das_assessments$whereDeleted", null).use { c ->
                while (c.moveToNext()) {
                    val d = cursorToDas(c)
                    out.add(
                        SyncEnvelope(
                            schema_version = 1,
                            entity_type = "das",
                            uuid = d.uuid,
                            updated_at = TimeUtils.normalizeUtcTimestamp(d.updatedAt),
                            device_id = d.deviceId,
                            deleted = d.deleted,
                            deleted_at = d.deletedAt,
                            payload = linkedMapOf(
                                "timestamp" to d.timestamp,
                                "scores_json" to d.scoresJson,
                                "total_score" to d.totalScore,
                                "top_vulnerabilities" to d.topVulnerabilities,
                                "notes" to d.notes,
                            ),
                        ),
                    )
                }
            }
        }

        if (entityType == null || entityType == "experiment") {
            db.rawQuery("SELECT * FROM behavioral_experiments$whereDeleted", null).use { c ->
                while (c.moveToNext()) {
                    val ex = cursorToExperiment(c)
                    out.add(
                        SyncEnvelope(
                            schema_version = 1,
                            entity_type = "experiment",
                            uuid = ex.uuid,
                            updated_at = TimeUtils.normalizeUtcTimestamp(ex.updatedAt),
                            device_id = ex.deviceId,
                            deleted = ex.deleted,
                            deleted_at = ex.deletedAt,
                            payload = linkedMapOf(
                                "created_at" to ex.createdAt,
                                "title" to ex.title,
                                "fear_prediction" to ex.fearPrediction,
                                "predicted_belief" to ex.predictedBelief,
                                "experiment_plan" to ex.experimentPlan,
                                "actual_outcome" to ex.actualOutcome,
                                "actual_severity" to ex.actualSeverity,
                                "fear_realized" to ex.fearRealized,
                                "conclusion" to ex.conclusion,
                                "status" to ex.status,
                                "completed_at" to ex.completedAt,
                                "notes" to ex.notes,
                            ),
                        ),
                    )
                }
            }
        }

        if (entityType == null || entityType == "ladder") {
            db.rawQuery("SELECT * FROM exposure_ladders$whereDeleted", null).use { c ->
                while (c.moveToNext()) {
                    val l = cursorToLadder(c)
                    out.add(
                        SyncEnvelope(
                            schema_version = 1,
                            entity_type = "ladder",
                            uuid = l.uuid,
                            updated_at = TimeUtils.normalizeUtcTimestamp(l.updatedAt),
                            device_id = l.deviceId,
                            deleted = l.deleted,
                            deleted_at = l.deletedAt,
                            payload = linkedMapOf(
                                "created_at" to l.createdAt,
                                "fear_theme" to l.fearTheme,
                                "notes" to l.notes,
                            ),
                        ),
                    )
                }
            }
        }

        if (entityType == null || entityType == "exposure_step") {
            db.rawQuery("SELECT * FROM exposure_steps$whereDeleted", null).use { c ->
                while (c.moveToNext()) {
                    val s = cursorToStep(c)
                    val ladderUuid = s.ladderUuid ?: resolveUuidById(db, "exposure_ladders", s.ladderId)
                    out.add(
                        SyncEnvelope(
                            schema_version = 1,
                            entity_type = "exposure_step",
                            uuid = s.uuid,
                            updated_at = TimeUtils.normalizeUtcTimestamp(s.updatedAt),
                            device_id = s.deviceId,
                            deleted = s.deleted,
                            deleted_at = s.deletedAt,
                            payload = linkedMapOf(
                                "ladder_uuid" to ladderUuid,
                                "step_order" to s.stepOrder,
                                "description" to s.description,
                                "target_suds" to s.targetSuds,
                                "repetitions_done" to s.repetitionsDone,
                                "last_pre_suds" to s.lastPreSuds,
                                "last_post_suds" to s.lastPostSuds,
                                "status" to s.status,
                                "completed_at" to s.completedAt,
                                "notes" to s.notes,
                            ),
                        ),
                    )
                }
            }
        }

        return out
    }

    override fun upsertSyncRecord(envelope: SyncEnvelope): UpsertOutcome {
        synchronized(writeLock) {
            return upsertSyncRecordInTx(writableDatabase, envelope)
        }
    }

    private fun upsertSyncRecordInTx(
        db: SQLiteDatabase,
        envelope: SyncEnvelope,
        ignoreLww: Boolean = false,
    ): UpsertOutcome {
        val table = when (envelope.entity_type) {
            "entry" -> "entries"
            "action" -> "actions"
            "task" -> "anti_procrastination_tasks"
            "das" -> "das_assessments"
            "experiment" -> "behavioral_experiments"
            "ladder" -> "exposure_ladders"
            "exposure_step" -> "exposure_steps"
            else -> return UpsertOutcome.SKIPPED
        }
        val uuid = envelope.uuid.trim().lowercase()
        if (uuid.isEmpty()) return UpsertOutcome.SKIPPED
        val incomingUpdated = TimeUtils.normalizeUtcTimestamp(envelope.updated_at)
        val incomingDev = envelope.device_id
        val incomingDeleted = envelope.deleted
        val incomingDeletedAt = envelope.deleted_at?.let { TimeUtils.normalizeUtcTimestamp(it) }
            ?: if (incomingDeleted) incomingUpdated else null

        var existingId: Long? = null
        var existingUpdated: String? = null
        var existingDev: String? = null
        db.rawQuery("SELECT id, updated_at, device_id FROM $table WHERE uuid = ?", arrayOf(uuid)).use { c ->
            if (c.moveToFirst()) {
                existingId = c.getLong(0)
                existingUpdated = c.getString(1)
                existingDev = c.getString(2)
            }
        }

        if (!ignoreLww && existingId != null) {
            if (!existingUpdated.isNullOrBlank() &&
                PortableStore.compareLww(incomingUpdated, incomingDev, existingUpdated, existingDev) <= 0
            ) {
                return UpsertOutcome.SKIPPED
            }
        }

        val p = envelope.payload
        val cv = when (envelope.entity_type) {
            "entry" -> ContentValues().apply {
                put("uuid", uuid)
                put("updated_at", incomingUpdated)
                put("device_id", incomingDev)
                put("deleted", if (incomingDeleted) 1 else 0)
                if (incomingDeletedAt != null) put("deleted_at", incomingDeletedAt) else putNull("deleted_at")
                put("timestamp", JsonHelpers.asString(p["timestamp"]) ?: TimeUtils.localNowIso())
                put("entry_type", JsonHelpers.asString(p["entry_type"]) ?: "quick")
                put("initial_mood", JsonHelpers.asInt(p["initial_mood"]) ?: 5)
                put("primary_emotion", JsonHelpers.asString(p["primary_emotion"]) ?: "Neutral")
                put("emotion_intensity_initial", JsonHelpers.asInt(p["emotion_intensity_initial"]) ?: 50)
                JsonHelpers.asInt(p["energy_level"])?.let { put("energy_level", it) } ?: putNull("energy_level")
                putNullableString(this, "situation", JsonHelpers.asString(p["situation"]))
                putNullableString(this, "automatic_thought", JsonHelpers.asString(p["automatic_thought"]))
                JsonHelpers.asInt(p["belief_initial"])?.let { put("belief_initial", it) } ?: putNull("belief_initial")
                put("distortions", LeaheJson.gson.toJson(JsonHelpers.asStringList(p["distortions"])))
                putNullableString(this, "evidence_for", JsonHelpers.asString(p["evidence_for"]))
                putNullableString(this, "evidence_against", JsonHelpers.asString(p["evidence_against"]))
                putNullableString(this, "alternative_thought", JsonHelpers.asString(p["alternative_thought"]))
                JsonHelpers.asInt(p["belief_final"])?.let { put("belief_final", it) } ?: putNull("belief_final")
                JsonHelpers.asInt(p["final_mood"])?.let { put("final_mood", it) } ?: putNull("final_mood")
                JsonHelpers.asInt(p["emotion_intensity_final"])?.let { put("emotion_intensity_final", it) } ?: putNull("emotion_intensity_final")
                putNullableString(this, "action_plan", JsonHelpers.asString(p["action_plan"]))
                putNullableString(this, "technique_used", JsonHelpers.asString(p["technique_used"]))
                putNullableString(this, "technique_details", JsonHelpers.asJsonOrString(p["technique_details"]))
                put("tags", LeaheJson.gson.toJson(JsonHelpers.asStringList(p["tags"])))
                putNullableString(this, "notes", JsonHelpers.asString(p["notes"]))
            }
            "action" -> ContentValues().apply {
                val entryUuid = JsonHelpers.asString(p["entry_uuid"])?.lowercase()
                val resolvedEntryId = entryUuid?.let { resolveIdByUuid(db, "entries", it) }
                put("uuid", uuid)
                put("updated_at", incomingUpdated)
                put("device_id", incomingDev)
                put("deleted", if (incomingDeleted) 1 else 0)
                if (incomingDeletedAt != null) put("deleted_at", incomingDeletedAt) else putNull("deleted_at")
                if (resolvedEntryId != null) put("entry_id", resolvedEntryId) else putNull("entry_id")
                putNullableString(this, "entry_uuid", entryUuid)
                put("created_at", JsonHelpers.asString(p["created_at"]) ?: TimeUtils.localNowIso())
                put("action_text", JsonHelpers.asString(p["action_text"]) ?: "")
                put("is_done", if (JsonHelpers.asBool(p["is_done"]) == true) 1 else 0)
                putNullableString(this, "completed_at", JsonHelpers.asString(p["completed_at"]))
            }
            "task" -> ContentValues().apply {
                put("uuid", uuid)
                put("updated_at", incomingUpdated)
                put("device_id", incomingDev)
                put("deleted", if (incomingDeleted) 1 else 0)
                if (incomingDeletedAt != null) put("deleted_at", incomingDeletedAt) else putNull("deleted_at")
                put("created_at", JsonHelpers.asString(p["created_at"]) ?: TimeUtils.localNowIso())
                put("task_name", JsonHelpers.asString(p["task_name"]) ?: "")
                put("predicted_difficulty", JsonHelpers.asInt(p["predicted_difficulty"]) ?: 50)
                put("predicted_pleasure", JsonHelpers.asInt(p["predicted_pleasure"]) ?: 50)
                JsonHelpers.asInt(p["actual_difficulty"])?.let { put("actual_difficulty", it) } ?: putNull("actual_difficulty")
                JsonHelpers.asInt(p["actual_pleasure"])?.let { put("actual_pleasure", it) } ?: putNull("actual_pleasure")
                put("status", JsonHelpers.asString(p["status"]) ?: "pending")
                putNullableString(this, "completed_at", JsonHelpers.asString(p["completed_at"]))
                putNullableString(this, "notes", JsonHelpers.asString(p["notes"]))
            }
            "das" -> ContentValues().apply {
                put("uuid", uuid)
                put("updated_at", incomingUpdated)
                put("device_id", incomingDev)
                put("deleted", if (incomingDeleted) 1 else 0)
                if (incomingDeletedAt != null) put("deleted_at", incomingDeletedAt) else putNull("deleted_at")
                put("timestamp", JsonHelpers.asString(p["timestamp"]) ?: TimeUtils.localNowIso())
                put("scores_json", JsonHelpers.asString(p["scores_json"]) ?: "{}")
                put("total_score", JsonHelpers.asInt(p["total_score"]) ?: 0)
                put("top_vulnerabilities", JsonHelpers.asString(p["top_vulnerabilities"]) ?: "")
                putNullableString(this, "notes", JsonHelpers.asString(p["notes"]))
            }
            "experiment" -> ContentValues().apply {
                put("uuid", uuid)
                put("updated_at", incomingUpdated)
                put("device_id", incomingDev)
                put("deleted", if (incomingDeleted) 1 else 0)
                if (incomingDeletedAt != null) put("deleted_at", incomingDeletedAt) else putNull("deleted_at")
                put("created_at", JsonHelpers.asString(p["created_at"]) ?: TimeUtils.localNowIso())
                put("title", JsonHelpers.asString(p["title"]) ?: "")
                put("fear_prediction", JsonHelpers.asString(p["fear_prediction"]) ?: "")
                put("predicted_belief", JsonHelpers.asInt(p["predicted_belief"]) ?: 80)
                put("experiment_plan", JsonHelpers.asString(p["experiment_plan"]) ?: "")
                putNullableString(this, "actual_outcome", JsonHelpers.asString(p["actual_outcome"]))
                JsonHelpers.asInt(p["actual_severity"])?.let { put("actual_severity", it) } ?: putNull("actual_severity")
                JsonHelpers.asBool(p["fear_realized"])?.let { put("fear_realized", if (it) 1 else 0) } ?: putNull("fear_realized")
                putNullableString(this, "conclusion", JsonHelpers.asString(p["conclusion"]))
                put("status", JsonHelpers.asString(p["status"]) ?: "pending")
                putNullableString(this, "completed_at", JsonHelpers.asString(p["completed_at"]))
                putNullableString(this, "notes", JsonHelpers.asString(p["notes"]))
            }
            "ladder" -> ContentValues().apply {
                put("uuid", uuid)
                put("updated_at", incomingUpdated)
                put("device_id", incomingDev)
                put("deleted", if (incomingDeleted) 1 else 0)
                if (incomingDeletedAt != null) put("deleted_at", incomingDeletedAt) else putNull("deleted_at")
                put("created_at", JsonHelpers.asString(p["created_at"]) ?: TimeUtils.localNowIso())
                put("fear_theme", JsonHelpers.asString(p["fear_theme"]) ?: "")
                putNullableString(this, "notes", JsonHelpers.asString(p["notes"]))
            }
            "exposure_step" -> ContentValues().apply {
                val ladderUuid = JsonHelpers.asString(p["ladder_uuid"])?.lowercase()
                val resolvedLadderId = ladderUuid?.let { resolveIdByUuid(db, "exposure_ladders", it) }
                    ?: 0L
                put("uuid", uuid)
                put("updated_at", incomingUpdated)
                put("device_id", incomingDev)
                put("deleted", if (incomingDeleted) 1 else 0)
                if (incomingDeletedAt != null) put("deleted_at", incomingDeletedAt) else putNull("deleted_at")
                put("ladder_id", resolvedLadderId)
                putNullableString(this, "ladder_uuid", ladderUuid)
                put("step_order", JsonHelpers.asInt(p["step_order"]) ?: 1)
                put("description", JsonHelpers.asString(p["description"]) ?: "")
                put("target_suds", JsonHelpers.asInt(p["target_suds"]) ?: 50)
                put("repetitions_done", JsonHelpers.asInt(p["repetitions_done"]) ?: 0)
                JsonHelpers.asInt(p["last_pre_suds"])?.let { put("last_pre_suds", it) } ?: putNull("last_pre_suds")
                JsonHelpers.asInt(p["last_post_suds"])?.let { put("last_post_suds", it) } ?: putNull("last_post_suds")
                put("status", JsonHelpers.asString(p["status"]) ?: "pending")
                putNullableString(this, "completed_at", JsonHelpers.asString(p["completed_at"]))
                putNullableString(this, "notes", JsonHelpers.asString(p["notes"]))
            }
            else -> return UpsertOutcome.SKIPPED
        }

        val rowId: Long
        val outcome: UpsertOutcome
        if (existingId != null) {
            db.update(table, cv, "id = ?", arrayOf(existingId.toString()))
            rowId = existingId!!
            outcome = if (incomingDeleted) UpsertOutcome.TOMBSTONE_APPLIED else UpsertOutcome.UPDATED
        } else {
            rowId = db.insertOrThrow(table, null, cv)
            outcome = if (incomingDeleted) UpsertOutcome.TOMBSTONE_APPLIED else UpsertOutcome.IMPORTED
        }

        // Heal relational foreign keys if child rows arrived before parents
        if (envelope.entity_type == "entry") {
            val healCv = ContentValues().apply { put("entry_id", rowId) }
            db.update("actions", healCv, "entry_uuid = ?", arrayOf(uuid))
        } else if (envelope.entity_type == "ladder") {
            val healCv = ContentValues().apply { put("ladder_id", rowId) }
            db.update("exposure_steps", healCv, "ladder_uuid = ?", arrayOf(uuid))
        }
        return outcome
    }

    // --- Helpers & Row Mappers ---

    private fun resolveUuidById(db: SQLiteDatabase, table: String, id: Long): String? {
        db.rawQuery("SELECT uuid FROM $table WHERE id = ?", arrayOf(id.toString())).use { c ->
            return if (c.moveToFirst()) c.getString(0) else null
        }
    }

    private fun resolveIdByUuid(db: SQLiteDatabase, table: String, uuid: String): Long? {
        db.rawQuery("SELECT id FROM $table WHERE uuid = ?", arrayOf(uuid.lowercase())).use { c ->
            return if (c.moveToFirst()) c.getLong(0) else null
        }
    }

    private fun putNullableString(cv: ContentValues, key: String, value: String?) {
        if (value != null) cv.put(key, value) else cv.putNull(key)
    }

    private fun queryRowsAsMaps(db: SQLiteDatabase, sql: String): List<Map<String, Any?>> {
        val list = mutableListOf<Map<String, Any?>>()
        db.rawQuery(sql, null).use { c ->
            val colCount = c.columnCount
            while (c.moveToNext()) {
                val row = LinkedHashMap<String, Any?>()
                for (i in 0 until colCount) {
                    val name = c.getColumnName(i)
                    row[name] = when (c.getType(i)) {
                        Cursor.FIELD_TYPE_NULL -> null
                        Cursor.FIELD_TYPE_INTEGER -> c.getLong(i)
                        Cursor.FIELD_TYPE_FLOAT -> c.getDouble(i)
                        Cursor.FIELD_TYPE_STRING -> c.getString(i)
                        else -> null
                    }
                }
                list.add(row)
            }
        }
        return list
    }

    private fun Cursor.optString(col: String): String? {
        val idx = getColumnIndex(col)
        return if (idx < 0 || isNull(idx)) null else getString(idx)
    }

    private fun Cursor.optInt(col: String): Int? {
        val idx = getColumnIndex(col)
        return if (idx < 0 || isNull(idx)) null else getInt(idx)
    }

    private fun Cursor.optLong(col: String): Long? {
        val idx = getColumnIndex(col)
        return if (idx < 0 || isNull(idx)) null else getLong(idx)
    }

    private fun entryToContentValues(e: MoodEntry) = ContentValues().apply {
        put("timestamp", e.timestamp)
        put("entry_type", e.entryType)
        put("initial_mood", e.initialMood)
        put("primary_emotion", e.primaryEmotion)
        put("emotion_intensity_initial", e.emotionIntensityInitial)
        e.energyLevel?.let { put("energy_level", it) } ?: putNull("energy_level")
        putNullableString(this, "situation", e.situation)
        putNullableString(this, "automatic_thought", e.automaticThought)
        e.beliefInitial?.let { put("belief_initial", it) } ?: putNull("belief_initial")
        put("distortions", LeaheJson.gson.toJson(e.distortions))
        putNullableString(this, "evidence_for", e.evidenceFor)
        putNullableString(this, "evidence_against", e.evidenceAgainst)
        putNullableString(this, "alternative_thought", e.alternativeThought)
        e.beliefFinal?.let { put("belief_final", it) } ?: putNull("belief_final")
        e.finalMood?.let { put("final_mood", it) } ?: putNull("final_mood")
        e.emotionIntensityFinal?.let { put("emotion_intensity_final", it) } ?: putNull("emotion_intensity_final")
        putNullableString(this, "action_plan", e.actionPlan)
        putNullableString(this, "technique_used", e.techniqueUsed)
        putNullableString(this, "technique_details", e.techniqueDetails)
        put("tags", LeaheJson.gson.toJson(e.tags))
        putNullableString(this, "notes", e.notes)
        put("uuid", e.uuid.lowercase())
        put("updated_at", e.updatedAt)
        put("device_id", e.deviceId)
        put("deleted", if (e.deleted) 1 else 0)
        putNullableString(this, "deleted_at", e.deletedAt)
    }

    private fun cursorToEntry(c: Cursor) = MoodEntry(
        id = c.optLong("id"),
        uuid = c.optString("uuid") ?: TimeUtils.newUuid(),
        updatedAt = c.optString("updated_at") ?: TimeUtils.utcNowIso(),
        deviceId = c.optString("device_id") ?: "",
        deleted = (c.optInt("deleted") ?: 0) != 0,
        deletedAt = c.optString("deleted_at"),
        timestamp = c.optString("timestamp") ?: TimeUtils.localNowIso(),
        entryType = c.optString("entry_type") ?: "quick",
        initialMood = c.optInt("initial_mood") ?: 5,
        primaryEmotion = c.optString("primary_emotion") ?: "Neutral",
        emotionIntensityInitial = c.optInt("emotion_intensity_initial") ?: 50,
        energyLevel = c.optInt("energy_level"),
        situation = c.optString("situation"),
        automaticThought = c.optString("automatic_thought"),
        beliefInitial = c.optInt("belief_initial"),
        distortions = JsonHelpers.asStringList(c.optString("distortions")),
        evidenceFor = c.optString("evidence_for"),
        evidenceAgainst = c.optString("evidence_against"),
        alternativeThought = c.optString("alternative_thought"),
        beliefFinal = c.optInt("belief_final"),
        finalMood = c.optInt("final_mood"),
        emotionIntensityFinal = c.optInt("emotion_intensity_final"),
        actionPlan = c.optString("action_plan"),
        techniqueUsed = c.optString("technique_used"),
        techniqueDetails = c.optString("technique_details"),
        tags = JsonHelpers.asStringList(c.optString("tags")),
        notes = c.optString("notes"),
    )

    private fun actionToContentValues(a: ActionItem) = ContentValues().apply {
        a.entryId?.let { put("entry_id", it) } ?: putNull("entry_id")
        putNullableString(this, "entry_uuid", a.entryUuid)
        put("created_at", a.createdAt)
        put("action_text", a.actionText)
        put("is_done", if (a.isDone) 1 else 0)
        putNullableString(this, "completed_at", a.completedAt)
        put("uuid", a.uuid.lowercase())
        put("updated_at", a.updatedAt)
        put("device_id", a.deviceId)
        put("deleted", if (a.deleted) 1 else 0)
        putNullableString(this, "deleted_at", a.deletedAt)
    }

    private fun cursorToAction(c: Cursor) = ActionItem(
        id = c.optLong("id"),
        uuid = c.optString("uuid") ?: TimeUtils.newUuid(),
        updatedAt = c.optString("updated_at") ?: TimeUtils.utcNowIso(),
        deviceId = c.optString("device_id") ?: "",
        deleted = (c.optInt("deleted") ?: 0) != 0,
        deletedAt = c.optString("deleted_at"),
        entryId = c.optLong("entry_id"),
        entryUuid = c.optString("entry_uuid"),
        createdAt = c.optString("created_at") ?: TimeUtils.localNowIso(),
        actionText = c.optString("action_text") ?: "",
        isDone = (c.optInt("is_done") ?: 0) != 0,
        completedAt = c.optString("completed_at"),
    )

    private fun taskToContentValues(t: AntiProcrastinationTask) = ContentValues().apply {
        put("created_at", t.createdAt)
        put("task_name", t.taskName)
        put("predicted_difficulty", t.predictedDifficulty)
        put("predicted_pleasure", t.predictedPleasure)
        t.actualDifficulty?.let { put("actual_difficulty", it) } ?: putNull("actual_difficulty")
        t.actualPleasure?.let { put("actual_pleasure", it) } ?: putNull("actual_pleasure")
        put("status", t.status)
        putNullableString(this, "completed_at", t.completedAt)
        putNullableString(this, "notes", t.notes)
        put("uuid", t.uuid.lowercase())
        put("updated_at", t.updatedAt)
        put("device_id", t.deviceId)
        put("deleted", if (t.deleted) 1 else 0)
        putNullableString(this, "deleted_at", t.deletedAt)
    }

    private fun cursorToTask(c: Cursor) = AntiProcrastinationTask(
        id = c.optLong("id"),
        uuid = c.optString("uuid") ?: TimeUtils.newUuid(),
        updatedAt = c.optString("updated_at") ?: TimeUtils.utcNowIso(),
        deviceId = c.optString("device_id") ?: "",
        deleted = (c.optInt("deleted") ?: 0) != 0,
        deletedAt = c.optString("deleted_at"),
        createdAt = c.optString("created_at") ?: TimeUtils.localNowIso(),
        taskName = c.optString("task_name") ?: "",
        predictedDifficulty = c.optInt("predicted_difficulty") ?: 50,
        predictedPleasure = c.optInt("predicted_pleasure") ?: 50,
        actualDifficulty = c.optInt("actual_difficulty"),
        actualPleasure = c.optInt("actual_pleasure"),
        status = c.optString("status") ?: "pending",
        completedAt = c.optString("completed_at"),
        notes = c.optString("notes"),
    )

    private fun dasToContentValues(d: DASAssessment) = ContentValues().apply {
        put("timestamp", d.timestamp)
        put("scores_json", d.scoresJson)
        put("total_score", d.totalScore)
        put("top_vulnerabilities", d.topVulnerabilities)
        putNullableString(this, "notes", d.notes)
        put("uuid", d.uuid.lowercase())
        put("updated_at", d.updatedAt)
        put("device_id", d.deviceId)
        put("deleted", if (d.deleted) 1 else 0)
        putNullableString(this, "deleted_at", d.deletedAt)
    }

    private fun cursorToDas(c: Cursor) = DASAssessment(
        id = c.optLong("id"),
        uuid = c.optString("uuid") ?: TimeUtils.newUuid(),
        updatedAt = c.optString("updated_at") ?: TimeUtils.utcNowIso(),
        deviceId = c.optString("device_id") ?: "",
        deleted = (c.optInt("deleted") ?: 0) != 0,
        deletedAt = c.optString("deleted_at"),
        timestamp = c.optString("timestamp") ?: TimeUtils.localNowIso(),
        scoresJson = c.optString("scores_json") ?: "{}",
        totalScore = c.optInt("total_score") ?: 0,
        topVulnerabilities = c.optString("top_vulnerabilities") ?: "",
        notes = c.optString("notes"),
    )

    private fun experimentToContentValues(ex: BehavioralExperiment) = ContentValues().apply {
        put("created_at", ex.createdAt)
        put("title", ex.title)
        put("fear_prediction", ex.fearPrediction)
        put("predicted_belief", ex.predictedBelief)
        put("experiment_plan", ex.experimentPlan)
        putNullableString(this, "actual_outcome", ex.actualOutcome)
        ex.actualSeverity?.let { put("actual_severity", it) } ?: putNull("actual_severity")
        ex.fearRealized?.let { put("fear_realized", if (it) 1 else 0) } ?: putNull("fear_realized")
        putNullableString(this, "conclusion", ex.conclusion)
        put("status", ex.status)
        putNullableString(this, "completed_at", ex.completedAt)
        putNullableString(this, "notes", ex.notes)
        put("uuid", ex.uuid.lowercase())
        put("updated_at", ex.updatedAt)
        put("device_id", ex.deviceId)
        put("deleted", if (ex.deleted) 1 else 0)
        putNullableString(this, "deleted_at", ex.deletedAt)
    }

    private fun cursorToExperiment(c: Cursor) = BehavioralExperiment(
        id = c.optLong("id"),
        uuid = c.optString("uuid") ?: TimeUtils.newUuid(),
        updatedAt = c.optString("updated_at") ?: TimeUtils.utcNowIso(),
        deviceId = c.optString("device_id") ?: "",
        deleted = (c.optInt("deleted") ?: 0) != 0,
        deletedAt = c.optString("deleted_at"),
        createdAt = c.optString("created_at") ?: TimeUtils.localNowIso(),
        title = c.optString("title") ?: "",
        fearPrediction = c.optString("fear_prediction") ?: "",
        predictedBelief = c.optInt("predicted_belief") ?: 80,
        experimentPlan = c.optString("experiment_plan") ?: "",
        actualOutcome = c.optString("actual_outcome"),
        actualSeverity = c.optInt("actual_severity"),
        fearRealized = c.optInt("fear_realized")?.let { it != 0 },
        conclusion = c.optString("conclusion"),
        status = c.optString("status") ?: "pending",
        completedAt = c.optString("completed_at"),
        notes = c.optString("notes"),
    )

    private fun ladderToContentValues(l: ExposureLadder) = ContentValues().apply {
        put("created_at", l.createdAt)
        put("fear_theme", l.fearTheme)
        putNullableString(this, "notes", l.notes)
        put("uuid", l.uuid.lowercase())
        put("updated_at", l.updatedAt)
        put("device_id", l.deviceId)
        put("deleted", if (l.deleted) 1 else 0)
        putNullableString(this, "deleted_at", l.deletedAt)
    }

    private fun cursorToLadder(c: Cursor) = ExposureLadder(
        id = c.optLong("id"),
        uuid = c.optString("uuid") ?: TimeUtils.newUuid(),
        updatedAt = c.optString("updated_at") ?: TimeUtils.utcNowIso(),
        deviceId = c.optString("device_id") ?: "",
        deleted = (c.optInt("deleted") ?: 0) != 0,
        deletedAt = c.optString("deleted_at"),
        createdAt = c.optString("created_at") ?: TimeUtils.localNowIso(),
        fearTheme = c.optString("fear_theme") ?: "",
        notes = c.optString("notes"),
    )

    private fun stepToContentValues(s: ExposureStep) = ContentValues().apply {
        put("ladder_id", s.ladderId)
        putNullableString(this, "ladder_uuid", s.ladderUuid)
        put("step_order", s.stepOrder)
        put("description", s.description)
        put("target_suds", s.targetSuds)
        put("repetitions_done", s.repetitionsDone)
        s.lastPreSuds?.let { put("last_pre_suds", it) } ?: putNull("last_pre_suds")
        s.lastPostSuds?.let { put("last_post_suds", it) } ?: putNull("last_post_suds")
        put("status", s.status)
        putNullableString(this, "completed_at", s.completedAt)
        putNullableString(this, "notes", s.notes)
        put("uuid", s.uuid.lowercase())
        put("updated_at", s.updatedAt)
        put("device_id", s.deviceId)
        put("deleted", if (s.deleted) 1 else 0)
        putNullableString(this, "deleted_at", s.deletedAt)
    }

    private fun cursorToStep(c: Cursor) = ExposureStep(
        id = c.optLong("id"),
        uuid = c.optString("uuid") ?: TimeUtils.newUuid(),
        updatedAt = c.optString("updated_at") ?: TimeUtils.utcNowIso(),
        deviceId = c.optString("device_id") ?: "",
        deleted = (c.optInt("deleted") ?: 0) != 0,
        deletedAt = c.optString("deleted_at"),
        ladderId = c.optLong("ladder_id") ?: 0L,
        ladderUuid = c.optString("ladder_uuid"),
        stepOrder = c.optInt("step_order") ?: 1,
        description = c.optString("description") ?: "",
        targetSuds = c.optInt("target_suds") ?: 50,
        repetitionsDone = c.optInt("repetitions_done") ?: 0,
        lastPreSuds = c.optInt("last_pre_suds"),
        lastPostSuds = c.optInt("last_post_suds"),
        status = c.optString("status") ?: "pending",
        completedAt = c.optString("completed_at"),
        notes = c.optString("notes"),
    )
}

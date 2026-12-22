"""SQLite Database storage, migrations, and sync metadata for Leahe."""

import os
import sqlite3
import json
from pathlib import Path
from typing import List, Optional, Tuple, Dict, Any
from datetime import datetime

from .models import (
    MoodEntry,
    ActionItem,
    AntiProcrastinationTask,
    DASAssessment,
    BehavioralExperiment,
    ExposureStep,
    ExposureLadder,
    generate_uuid,
    utc_now_iso,
    normalize_utc_timestamp,
)

DEFAULT_DB_DIR = Path.home() / ".local" / "share" / "leahe"
DEFAULT_DB_PATH = DEFAULT_DB_DIR / "leahe.db"
FALLBACK_DB_PATH = Path("./data/leahe.db")

ENTITY_TO_TABLE: Dict[str, str] = {
    "entry": "entries",
    "action": "actions",
    "task": "anti_procrastination_tasks",
    "das": "das_assessments",
    "experiment": "behavioral_experiments",
    "ladder": "exposure_ladders",
    "exposure_step": "exposure_steps",
}

TABLE_TO_ENTITY: Dict[str, str] = {v: k for k, v in ENTITY_TO_TABLE.items()}

ALL_TABLES: List[str] = list(ENTITY_TO_TABLE.values())

SCHEMA_SQL = """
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
);

CREATE TABLE IF NOT EXISTS actions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entry_id INTEGER,
    created_at TEXT NOT NULL,
    action_text TEXT NOT NULL,
    is_done INTEGER DEFAULT 0,
    completed_at TEXT,
    uuid TEXT,
    entry_uuid TEXT,
    updated_at TEXT,
    device_id TEXT,
    deleted INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT
);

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
);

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
);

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
);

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
);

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
    ladder_uuid TEXT,
    updated_at TEXT,
    device_id TEXT,
    deleted INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS sync_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_entries_timestamp ON entries(timestamp);
CREATE INDEX IF NOT EXISTS idx_entries_type ON entries(entry_type);
CREATE INDEX IF NOT EXISTS idx_actions_status ON actions(is_done);
CREATE INDEX IF NOT EXISTS idx_procrastination_status ON anti_procrastination_tasks(status);
CREATE INDEX IF NOT EXISTS idx_exp_status ON behavioral_experiments(status);
CREATE INDEX IF NOT EXISTS idx_ladder_steps ON exposure_steps(ladder_id);
"""


class Database:
    def __init__(
        self,
        db_path: Optional[Path] = None,
        notes_dir: Optional[Path] = None,
        auto_sync_notes: bool = True,
    ):
        if db_path is None:
            env_path = os.getenv("LEAHE_DB") or os.getenv("CBT_MOOD_DB")
            if env_path:
                self.db_path = Path(env_path)
            else:
                self.db_path = DEFAULT_DB_PATH
        else:
            self.db_path = Path(db_path)

        self.notes_dir = notes_dir
        self.auto_sync_notes = auto_sync_notes
        self.last_restore_stats: Dict[str, int] = {}

        self._ensure_dir()
        self._init_db()

    def _ensure_dir(self):
        try:
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
        except OSError:
            # Fallback to local ./data or /tmp if user home is read-only
            try:
                self.db_path = FALLBACK_DB_PATH
                self.db_path.parent.mkdir(parents=True, exist_ok=True)
            except OSError:
                self.db_path = Path("/tmp/leahe/leahe.db")
                self.db_path.parent.mkdir(parents=True, exist_ok=True)

    def _get_connection(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout = 15000")
        if str(self.db_path) != ":memory:":
            try:
                conn.execute("PRAGMA journal_mode = WAL")
            except sqlite3.OperationalError:
                pass
        return conn

    def _init_db(self):
        with self._get_connection() as conn:
            conn.executescript(SCHEMA_SQL)
            cursor = conn.cursor()

            # Legacy column migrations on entries
            cursor.execute("PRAGMA table_info(entries)")
            entry_cols = {row["name"] for row in cursor.fetchall()}
            if "technique_used" not in entry_cols:
                cursor.execute("ALTER TABLE entries ADD COLUMN technique_used TEXT")
            if "technique_details" not in entry_cols:
                cursor.execute("ALTER TABLE entries ADD COLUMN technique_details TEXT")
            if "tags" not in entry_cols:
                cursor.execute("ALTER TABLE entries ADD COLUMN tags TEXT")

            # Sync column migrations across all 7 tables
            for table in ALL_TABLES:
                cursor.execute(f"PRAGMA table_info({table})")
                cols = {row["name"] for row in cursor.fetchall()}
                if "uuid" not in cols:
                    cursor.execute(f"ALTER TABLE {table} ADD COLUMN uuid TEXT")
                if "updated_at" not in cols:
                    cursor.execute(f"ALTER TABLE {table} ADD COLUMN updated_at TEXT")
                if "device_id" not in cols:
                    cursor.execute(f"ALTER TABLE {table} ADD COLUMN device_id TEXT")
                if "deleted" not in cols:
                    cursor.execute(f"ALTER TABLE {table} ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0")
                if "deleted_at" not in cols:
                    cursor.execute(f"ALTER TABLE {table} ADD COLUMN deleted_at TEXT")

                if table == "actions" and "entry_uuid" not in cols:
                    cursor.execute("ALTER TABLE actions ADD COLUMN entry_uuid TEXT")
                if table == "exposure_steps" and "ladder_uuid" not in cols:
                    cursor.execute("ALTER TABLE exposure_steps ADD COLUMN ladder_uuid TEXT")

            # Ensure device_id exists in sync_meta
            device_id = self._ensure_device_id_conn(conn)

            # Backfill missing uuid / updated_at / device_id / deleted
            now_iso = utc_now_iso()
            for table in ALL_TABLES:
                ts_col = "timestamp" if table in ("entries", "das_assessments") else (
                    "created_at" if table in ("actions", "anti_procrastination_tasks", "behavioral_experiments", "exposure_ladders") else None
                )
                cursor.execute(f"SELECT * FROM {table}")
                rows = cursor.fetchall()
                for row in rows:
                    row_dict = dict(row)
                    updates = {}
                    if not row_dict.get("uuid"):
                        updates["uuid"] = generate_uuid()
                    if not row_dict.get("updated_at"):
                        raw_ts = row_dict.get(ts_col) if ts_col else None
                        updates["updated_at"] = normalize_utc_timestamp(raw_ts) if raw_ts else now_iso
                    if not row_dict.get("device_id"):
                        updates["device_id"] = device_id
                    if row_dict.get("deleted") is None:
                        updates["deleted"] = 0
                    if updates:
                        set_clause = ", ".join(f"{k} = ?" for k in updates)
                        cursor.execute(
                            f"UPDATE {table} SET {set_clause} WHERE id = ?",
                            list(updates.values()) + [row_dict["id"]],
                        )

            # Backfill relational UUIDs
            cursor.execute(
                """
                UPDATE actions
                SET entry_uuid = (SELECT uuid FROM entries WHERE entries.id = actions.entry_id)
                WHERE entry_id IS NOT NULL AND (entry_uuid IS NULL OR entry_uuid = '')
                """
            )
            cursor.execute(
                """
                UPDATE exposure_steps
                SET ladder_uuid = (SELECT uuid FROM exposure_ladders WHERE exposure_ladders.id = exposure_steps.ladder_id)
                WHERE ladder_id IS NOT NULL AND (ladder_uuid IS NULL OR ladder_uuid = '')
                """
            )

            # Create indexes after migrations & backfill
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_entries_technique ON entries(technique_used)")
            for table in ALL_TABLES:
                cursor.execute(f"CREATE UNIQUE INDEX IF NOT EXISTS idx_{table}_uuid ON {table}(uuid)")
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_actions_entry_uuid ON actions(entry_uuid)")
            cursor.execute("CREATE INDEX IF NOT EXISTS idx_steps_ladder_uuid ON exposure_steps(ladder_uuid)")

            conn.commit()

    def _ensure_device_id_conn(self, conn: sqlite3.Connection) -> str:
        cursor = conn.cursor()
        cursor.execute("SELECT value FROM sync_meta WHERE key = 'device_id'")
        row = cursor.fetchone()
        if row and row["value"]:
            return row["value"]

        device_id_file = self.db_path.parent / "device_id"
        device_id = None
        if self.db_path.name == "leahe.db" and device_id_file.exists():
            try:
                candidate = device_id_file.read_text(encoding="utf-8").strip()
                if candidate:
                    device_id = candidate
            except OSError:
                pass

        if not device_id:
            device_id = generate_uuid()

        cursor.execute(
            "INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('device_id', ?)",
            (device_id,),
        )
        if self.db_path.name == "leahe.db":
            try:
                device_id_file.write_text(device_id, encoding="utf-8")
            except OSError:
                pass
        return device_id

    def get_device_id(self) -> str:
        with self._get_connection() as conn:
            dev_id = self._ensure_device_id_conn(conn)
            conn.commit()
            return dev_id

    def get_sync_meta(self, key: str, default: Optional[str] = None) -> Optional[str]:
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT value FROM sync_meta WHERE key = ?", (key,))
            row = cursor.fetchone()
            return row["value"] if row else default

    def set_sync_meta(self, key: str, value: str) -> None:
        with self._get_connection() as conn:
            conn.execute(
                "INSERT OR REPLACE INTO sync_meta (key, value) VALUES (?, ?)",
                (key, value),
            )
            conn.commit()

    # --- Mood Entries ---
    def save_entry(self, entry: MoodEntry) -> int:
        dev_id = self.get_device_id()
        if not entry.uuid:
            entry.uuid = generate_uuid()
        now_iso = utc_now_iso()
        entry.updated_at = now_iso
        entry.device_id = entry.device_id or dev_id
        entry.deleted = False
        entry.deleted_at = None

        query = """
        INSERT INTO entries (
            timestamp, entry_type, initial_mood, primary_emotion,
            emotion_intensity_initial, energy_level, situation,
            automatic_thought, belief_initial, distortions,
            evidence_for, evidence_against, alternative_thought,
            belief_final, final_mood, emotion_intensity_final,
            action_plan, technique_used, technique_details, tags, notes,
            uuid, updated_at, device_id, deleted, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """
        tags_json = json.dumps(entry.tags)
        params = (
            entry.timestamp,
            entry.entry_type,
            entry.initial_mood,
            entry.primary_emotion,
            entry.emotion_intensity_initial,
            entry.energy_level,
            entry.situation,
            entry.automatic_thought,
            entry.belief_initial,
            entry.distortions_as_json(),
            entry.evidence_for,
            entry.evidence_against,
            entry.alternative_thought,
            entry.belief_final,
            entry.final_mood,
            entry.emotion_intensity_final,
            entry.action_plan,
            entry.technique_used,
            entry.technique_details,
            tags_json,
            entry.notes,
            entry.uuid,
            entry.updated_at,
            entry.device_id,
            0,
            None,
        )
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, params)
            conn.commit()
            entry.id = cursor.lastrowid

            # Auto-create action item if action plan is specified
            if entry.action_plan and entry.action_plan.strip():
                try:
                    conn.execute(
                        """
                        INSERT INTO actions (
                            entry_id, entry_uuid, created_at, action_text, is_done,
                            uuid, updated_at, device_id, deleted, deleted_at
                        ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, 0, NULL)
                        """,
                        (
                            entry.id,
                            entry.uuid,
                            entry.timestamp,
                            entry.action_plan.strip(),
                            generate_uuid(),
                            now_iso,
                            dev_id,
                        ),
                    )
                    conn.commit()
                except Exception:
                    pass

        if self.auto_sync_notes:
            try:
                from .notes import save_note_file
                save_note_file(entry, self.notes_dir)
            except Exception:
                pass

        return entry.id

    def update_entry(self, entry: MoodEntry) -> None:
        if entry.id is None:
            raise ValueError("Entry has no ID to update")
        dev_id = self.get_device_id()
        entry.updated_at = utc_now_iso()
        entry.device_id = dev_id

        query = """
        UPDATE entries SET
            timestamp = ?,
            entry_type = ?,
            initial_mood = ?,
            primary_emotion = ?,
            emotion_intensity_initial = ?,
            energy_level = ?,
            situation = ?,
            automatic_thought = ?,
            belief_initial = ?,
            distortions = ?,
            evidence_for = ?,
            evidence_against = ?,
            alternative_thought = ?,
            belief_final = ?,
            final_mood = ?,
            emotion_intensity_final = ?,
            action_plan = ?,
            technique_used = ?,
            technique_details = ?,
            tags = ?,
            notes = ?,
            updated_at = ?,
            device_id = ?
        WHERE id = ? AND COALESCE(deleted, 0) = 0
        """
        tags_json = json.dumps(entry.tags)
        params = (
            entry.timestamp,
            entry.entry_type,
            entry.initial_mood,
            entry.primary_emotion,
            entry.emotion_intensity_initial,
            entry.energy_level,
            entry.situation,
            entry.automatic_thought,
            entry.belief_initial,
            entry.distortions_as_json(),
            entry.evidence_for,
            entry.evidence_against,
            entry.alternative_thought,
            entry.belief_final,
            entry.final_mood,
            entry.emotion_intensity_final,
            entry.action_plan,
            entry.technique_used,
            entry.technique_details,
            tags_json,
            entry.notes,
            entry.updated_at,
            entry.device_id,
            entry.id,
        )
        with self._get_connection() as conn:
            conn.execute(query, params)
            conn.commit()

        if self.auto_sync_notes:
            try:
                from .notes import save_note_file
                save_note_file(entry, self.notes_dir)
            except Exception:
                pass

    def get_entry(self, entry_id: int) -> Optional[MoodEntry]:
        query = "SELECT * FROM entries WHERE id = ? AND COALESCE(deleted, 0) = 0"
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, (entry_id,))
            row = cursor.fetchone()
            if row:
                return MoodEntry.from_row(dict(row))
        return None

    def get_entry_by_uuid(self, entry_uuid: str, include_deleted: bool = False) -> Optional[MoodEntry]:
        sql = "SELECT * FROM entries WHERE uuid = ?"
        if not include_deleted:
            sql += " AND COALESCE(deleted, 0) = 0"
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(sql, (entry_uuid,))
            row = cursor.fetchone()
            if row:
                return MoodEntry.from_row(dict(row))
        return None

    def delete_entry(self, entry_id: int) -> bool:
        now_iso = utc_now_iso()
        dev_id = self.get_device_id()
        entry_uuid = None
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT uuid FROM entries WHERE id = ? AND COALESCE(deleted, 0) = 0",
                (entry_id,),
            )
            row = cursor.fetchone()
            if not row:
                return False
            entry_uuid = row["uuid"]
            cursor.execute(
                "UPDATE entries SET deleted = 1, deleted_at = ?, updated_at = ?, device_id = ? WHERE id = ?",
                (now_iso, now_iso, dev_id, entry_id),
            )
            conn.commit()
            success = cursor.rowcount > 0

        if success and self.auto_sync_notes:
            try:
                from .notes import delete_note_file, delete_note_by_uuid
                delete_note_file(entry_id, self.notes_dir)
                if entry_uuid and self.notes_dir:
                    delete_note_by_uuid(entry_uuid, Path(self.notes_dir), entry_id=entry_id)
            except Exception:
                pass

        return success

    def list_entries(
        self,
        limit: int = 50,
        offset: int = 0,
        entry_type: Optional[str] = None,
        distortion: Optional[str] = None,
        technique: Optional[str] = None,
        tag: Optional[str] = None,
        min_mood: Optional[int] = None,
        max_mood: Optional[int] = None,
        query: Optional[str] = None,
    ) -> List[MoodEntry]:
        conditions = ["COALESCE(deleted, 0) = 0"]
        params: List[Any] = []

        if entry_type:
            conditions.append("entry_type = ?")
            params.append(entry_type)
        if distortion:
            from .cbt_data import distortion_match_variants
            variants = distortion_match_variants(distortion)
            if variants:
                or_clause = " OR ".join("distortions LIKE ?" for _ in variants)
                conditions.append(f"({or_clause})")
                params.extend(f'%"{v}"%' for v in variants)
        if technique:
            conditions.append("technique_used = ?")
            params.append(technique)
        if tag:
            clean_tag = tag.lstrip("#").lower()
            conditions.append("lower(tags) LIKE ?")
            params.append(f'%"{clean_tag}"%')
        if min_mood is not None:
            conditions.append("initial_mood >= ?")
            params.append(min_mood)
        if max_mood is not None:
            conditions.append("initial_mood <= ?")
            params.append(max_mood)
        if query:
            conditions.append(
                "(situation LIKE ? OR automatic_thought LIKE ? OR alternative_thought LIKE ? OR notes LIKE ?)"
            )
            wildcard = f"%{query}%"
            params.extend([wildcard, wildcard, wildcard, wildcard])

        where_clause = " WHERE " + " AND ".join(conditions)
        sql = f"SELECT * FROM entries{where_clause} ORDER BY timestamp DESC, id DESC LIMIT ? OFFSET ?"
        params.extend([limit, offset])

        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(sql, params)
            rows = cursor.fetchall()
            return [MoodEntry.from_row(dict(r)) for r in rows]

    def get_all_entries(self) -> List[MoodEntry]:
        sql = "SELECT * FROM entries WHERE COALESCE(deleted, 0) = 0 ORDER BY timestamp ASC, id ASC"
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(sql)
            rows = cursor.fetchall()
            return [MoodEntry.from_row(dict(r)) for r in rows]

    def count_entries(self) -> int:
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute("SELECT COUNT(*) FROM entries WHERE COALESCE(deleted, 0) = 0")
            return cursor.fetchone()[0]

    # --- Actions Management ---
    def save_action(self, action: ActionItem) -> int:
        dev_id = self.get_device_id()
        if not action.uuid:
            action.uuid = generate_uuid()
        now_iso = utc_now_iso()
        action.updated_at = now_iso
        action.device_id = action.device_id or dev_id
        action.deleted = False
        action.deleted_at = None

        with self._get_connection() as conn:
            if action.entry_id is not None and not action.entry_uuid:
                row = conn.execute("SELECT uuid FROM entries WHERE id = ?", (action.entry_id,)).fetchone()
                if row:
                    action.entry_uuid = row["uuid"]
            elif action.entry_uuid and action.entry_id is None:
                row = conn.execute("SELECT id FROM entries WHERE uuid = ?", (action.entry_uuid,)).fetchone()
                if row:
                    action.entry_id = row["id"]

            query = """
            INSERT INTO actions (
                entry_id, entry_uuid, created_at, action_text, is_done, completed_at,
                uuid, updated_at, device_id, deleted, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)
            """
            cursor = conn.cursor()
            cursor.execute(
                query,
                (
                    action.entry_id,
                    action.entry_uuid,
                    action.created_at,
                    action.action_text,
                    1 if action.is_done else 0,
                    action.completed_at,
                    action.uuid,
                    action.updated_at,
                    action.device_id,
                ),
            )
            conn.commit()
            action.id = cursor.lastrowid
            return cursor.lastrowid

    def list_actions(self, is_done: Optional[bool] = None) -> List[ActionItem]:
        query = "SELECT * FROM actions WHERE COALESCE(deleted, 0) = 0"
        params: List[Any] = []
        if is_done is not None:
            query += " AND is_done = ?"
            params.append(1 if is_done else 0)
        query += " ORDER BY is_done ASC, id DESC"
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, params)
            rows = cursor.fetchall()
            return [ActionItem.from_row(dict(r)) for r in rows]

    def mark_action_done(self, action_id: int, done: bool = True) -> bool:
        completed_at = datetime.now().isoformat() if done else None
        now_iso = utc_now_iso()
        dev_id = self.get_device_id()
        query = """
        UPDATE actions
        SET is_done = ?, completed_at = ?, updated_at = ?, device_id = ?
        WHERE id = ? AND COALESCE(deleted, 0) = 0
        """
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, (1 if done else 0, completed_at, now_iso, dev_id, action_id))
            conn.commit()
            return cursor.rowcount > 0

    def delete_action(self, action_id: int) -> bool:
        now_iso = utc_now_iso()
        dev_id = self.get_device_id()
        query = """
        UPDATE actions
        SET deleted = 1, deleted_at = ?, updated_at = ?, device_id = ?
        WHERE id = ? AND COALESCE(deleted, 0) = 0
        """
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, (now_iso, now_iso, dev_id, action_id))
            conn.commit()
            return cursor.rowcount > 0

    # --- Anti-Procrastination Tasks Management ---
    def save_task(self, task: AntiProcrastinationTask) -> int:
        dev_id = self.get_device_id()
        if not task.uuid:
            task.uuid = generate_uuid()
        now_iso = utc_now_iso()
        task.updated_at = now_iso
        task.device_id = task.device_id or dev_id
        task.deleted = False
        task.deleted_at = None

        query = """
        INSERT INTO anti_procrastination_tasks (
            created_at, task_name, predicted_difficulty, predicted_pleasure,
            actual_difficulty, actual_pleasure, status, completed_at, notes,
            uuid, updated_at, device_id, deleted, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)
        """
        params = (
            task.created_at,
            task.task_name,
            task.predicted_difficulty,
            task.predicted_pleasure,
            task.actual_difficulty,
            task.actual_pleasure,
            task.status,
            task.completed_at,
            task.notes,
            task.uuid,
            task.updated_at,
            task.device_id,
        )
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, params)
            conn.commit()
            task.id = cursor.lastrowid

        if self.auto_sync_notes:
            try:
                from .notes import save_task_note_file
                save_task_note_file(task, self.notes_dir)
            except Exception:
                pass

        return task.id

    def update_task(self, task: AntiProcrastinationTask) -> None:
        if task.id is None:
            raise ValueError("Task has no ID to update")
        dev_id = self.get_device_id()
        task.updated_at = utc_now_iso()
        task.device_id = dev_id

        query = """
        UPDATE anti_procrastination_tasks SET
            task_name = ?,
            predicted_difficulty = ?,
            predicted_pleasure = ?,
            actual_difficulty = ?,
            actual_pleasure = ?,
            status = ?,
            completed_at = ?,
            notes = ?,
            updated_at = ?,
            device_id = ?
        WHERE id = ? AND COALESCE(deleted, 0) = 0
        """
        params = (
            task.task_name,
            task.predicted_difficulty,
            task.predicted_pleasure,
            task.actual_difficulty,
            task.actual_pleasure,
            task.status,
            task.completed_at,
            task.notes,
            task.updated_at,
            task.device_id,
            task.id,
        )
        with self._get_connection() as conn:
            conn.execute(query, params)
            conn.commit()

        if self.auto_sync_notes:
            try:
                from .notes import save_task_note_file
                save_task_note_file(task, self.notes_dir)
            except Exception:
                pass

    def get_task(self, task_id: int) -> Optional[AntiProcrastinationTask]:
        query = "SELECT * FROM anti_procrastination_tasks WHERE id = ? AND COALESCE(deleted, 0) = 0"
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, (task_id,))
            row = cursor.fetchone()
            if row:
                return AntiProcrastinationTask.from_row(dict(row))
        return None

    def list_tasks(self, status: Optional[str] = None) -> List[AntiProcrastinationTask]:
        query = "SELECT * FROM anti_procrastination_tasks WHERE COALESCE(deleted, 0) = 0"
        params: List[Any] = []
        if status:
            query += " AND status = ?"
            params.append(status)
        query += " ORDER BY status ASC, id DESC"
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, params)
            rows = cursor.fetchall()
            return [AntiProcrastinationTask.from_row(dict(r)) for r in rows]

    def complete_task(
        self,
        task_id: int,
        actual_difficulty: int = 50,
        actual_pleasure: int = 50,
        notes: Optional[str] = None,
    ) -> Optional[AntiProcrastinationTask]:
        task = self.get_task(task_id)
        if not task:
            return None
        task.actual_difficulty = actual_difficulty
        task.actual_pleasure = actual_pleasure
        task.status = "completed"
        task.completed_at = datetime.now().isoformat()
        if notes:
            task.notes = f"{task.notes or ''} | {notes}".strip(" | ")
        self.update_task(task)
        return task

    def delete_task(self, task_id: int) -> bool:
        now_iso = utc_now_iso()
        dev_id = self.get_device_id()
        query = """
        UPDATE anti_procrastination_tasks
        SET deleted = 1, deleted_at = ?, updated_at = ?, device_id = ?
        WHERE id = ? AND COALESCE(deleted, 0) = 0
        """
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, (now_iso, now_iso, dev_id, task_id))
            conn.commit()
            success = cursor.rowcount > 0

        if success and self.auto_sync_notes:
            try:
                from .notes import delete_task_note_file
                delete_task_note_file(task_id, self.notes_dir)
            except Exception:
                pass
        return success

    # Aliases for task management
    list_procrastination_tasks = list_tasks
    save_procrastination_task = save_task
    complete_procrastination_task = complete_task
    delete_procrastination_task = delete_task

    # --- DAS (Dysfunctional Attitude Scale) Assessments ---
    def save_das(self, assessment: DASAssessment) -> int:
        dev_id = self.get_device_id()
        if not assessment.uuid:
            assessment.uuid = generate_uuid()
        now_iso = utc_now_iso()
        assessment.updated_at = now_iso
        assessment.device_id = assessment.device_id or dev_id
        assessment.deleted = False
        assessment.deleted_at = None

        query = """
        INSERT INTO das_assessments (
            timestamp, scores_json, total_score, top_vulnerabilities, notes,
            uuid, updated_at, device_id, deleted, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)
        """
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                query,
                (
                    assessment.timestamp,
                    assessment.scores_json,
                    assessment.total_score,
                    assessment.top_vulnerabilities,
                    assessment.notes,
                    assessment.uuid,
                    assessment.updated_at,
                    assessment.device_id,
                ),
            )
            conn.commit()
            assessment.id = cursor.lastrowid
            return cursor.lastrowid

    def list_das(self) -> List[DASAssessment]:
        query = "SELECT * FROM das_assessments WHERE COALESCE(deleted, 0) = 0 ORDER BY id DESC"
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query)
            rows = cursor.fetchall()
            return [DASAssessment.from_row(dict(r)) for r in rows]

    # --- Behavioral Experiments (Fear Testing) ---
    def save_experiment(self, exp: BehavioralExperiment) -> int:
        dev_id = self.get_device_id()
        if not exp.uuid:
            exp.uuid = generate_uuid()
        now_iso = utc_now_iso()
        exp.updated_at = now_iso
        exp.device_id = exp.device_id or dev_id
        exp.deleted = False
        exp.deleted_at = None

        query = """
        INSERT INTO behavioral_experiments (
            created_at, title, fear_prediction, predicted_belief,
            experiment_plan, actual_outcome, actual_severity,
            fear_realized, conclusion, status, completed_at, notes,
            uuid, updated_at, device_id, deleted, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)
        """
        params = (
            exp.created_at,
            exp.title,
            exp.fear_prediction,
            exp.predicted_belief,
            exp.experiment_plan,
            exp.actual_outcome,
            exp.actual_severity,
            1 if exp.fear_realized else (0 if exp.fear_realized is not None else None),
            exp.conclusion,
            exp.status,
            exp.completed_at,
            exp.notes,
            exp.uuid,
            exp.updated_at,
            exp.device_id,
        )
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, params)
            conn.commit()
            exp.id = cursor.lastrowid

        if self.auto_sync_notes:
            try:
                from .notes import save_experiment_note_file
                save_experiment_note_file(exp, self.notes_dir)
            except Exception:
                pass

        return exp.id

    def update_experiment(self, exp: BehavioralExperiment) -> None:
        if exp.id is None:
            raise ValueError("Experiment has no ID to update")
        dev_id = self.get_device_id()
        exp.updated_at = utc_now_iso()
        exp.device_id = dev_id

        query = """
        UPDATE behavioral_experiments SET
            title = ?,
            fear_prediction = ?,
            predicted_belief = ?,
            experiment_plan = ?,
            actual_outcome = ?,
            actual_severity = ?,
            fear_realized = ?,
            conclusion = ?,
            status = ?,
            completed_at = ?,
            notes = ?,
            updated_at = ?,
            device_id = ?
        WHERE id = ? AND COALESCE(deleted, 0) = 0
        """
        params = (
            exp.title,
            exp.fear_prediction,
            exp.predicted_belief,
            exp.experiment_plan,
            exp.actual_outcome,
            exp.actual_severity,
            1 if exp.fear_realized else (0 if exp.fear_realized is not None else None),
            exp.conclusion,
            exp.status,
            exp.completed_at,
            exp.notes,
            exp.updated_at,
            exp.device_id,
            exp.id,
        )
        with self._get_connection() as conn:
            conn.execute(query, params)
            conn.commit()

        if self.auto_sync_notes:
            try:
                from .notes import save_experiment_note_file
                save_experiment_note_file(exp, self.notes_dir)
            except Exception:
                pass

    def get_experiment(self, exp_id: int) -> Optional[BehavioralExperiment]:
        query = "SELECT * FROM behavioral_experiments WHERE id = ? AND COALESCE(deleted, 0) = 0"
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, (exp_id,))
            row = cursor.fetchone()
            if row:
                return BehavioralExperiment.from_row(dict(row))
        return None

    def list_experiments(self, status: Optional[str] = None) -> List[BehavioralExperiment]:
        query = "SELECT * FROM behavioral_experiments WHERE COALESCE(deleted, 0) = 0"
        params: List[Any] = []
        if status:
            query += " AND status = ?"
            params.append(status)
        query += " ORDER BY id DESC"
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, params)
            rows = cursor.fetchall()
            return [BehavioralExperiment.from_row(dict(r)) for r in rows]

    def delete_experiment(self, exp_id: int) -> bool:
        now_iso = utc_now_iso()
        dev_id = self.get_device_id()
        query = """
        UPDATE behavioral_experiments
        SET deleted = 1, deleted_at = ?, updated_at = ?, device_id = ?
        WHERE id = ? AND COALESCE(deleted, 0) = 0
        """
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, (now_iso, now_iso, dev_id, exp_id))
            conn.commit()
            success = cursor.rowcount > 0

        if success and self.auto_sync_notes:
            try:
                from .notes import delete_experiment_note_file
                delete_experiment_note_file(exp_id, self.notes_dir)
            except Exception:
                pass
        return success

    def complete_experiment(
        self,
        experiment_id: int,
        actual_outcome: str,
        actual_severity: int = 0,
        fear_realized: bool = False,
        conclusion: str = "",
    ) -> Optional[BehavioralExperiment]:
        exp = self.get_experiment(experiment_id)
        if not exp:
            return None
        exp.actual_outcome = actual_outcome
        exp.actual_severity = actual_severity
        exp.fear_realized = 1 if fear_realized else 0
        exp.conclusion = conclusion
        exp.status = "completed"
        exp.completed_at = datetime.now().isoformat()
        self.update_experiment(exp)
        return exp

    # --- Exposure Ladders & Steps ---
    def save_ladder(self, ladder: ExposureLadder) -> int:
        dev_id = self.get_device_id()
        if not ladder.uuid:
            ladder.uuid = generate_uuid()
        now_iso = utc_now_iso()
        ladder.updated_at = now_iso
        ladder.device_id = ladder.device_id or dev_id
        ladder.deleted = False
        ladder.deleted_at = None

        query = """
        INSERT INTO exposure_ladders (
            created_at, fear_theme, notes, uuid, updated_at, device_id, deleted, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, NULL)
        """
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(
                query,
                (
                    ladder.created_at,
                    ladder.fear_theme,
                    ladder.notes,
                    ladder.uuid,
                    ladder.updated_at,
                    ladder.device_id,
                ),
            )
            conn.commit()
            ladder.id = cursor.lastrowid
            return ladder.id

    def get_ladder(self, ladder_id: int) -> Optional[ExposureLadder]:
        query = "SELECT * FROM exposure_ladders WHERE id = ? AND COALESCE(deleted, 0) = 0"
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, (ladder_id,))
            row = cursor.fetchone()
            if row:
                steps = self.list_exposure_steps(ladder_id=ladder_id)
                return ExposureLadder.from_row(dict(row), steps=steps)
        return None

    def list_ladders(self) -> List[ExposureLadder]:
        query = "SELECT * FROM exposure_ladders WHERE COALESCE(deleted, 0) = 0 ORDER BY id DESC"
        ladders = []
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query)
            rows = cursor.fetchall()
            for r in rows:
                ladder_id = r["id"]
                steps = self.list_exposure_steps(ladder_id=ladder_id)
                ladders.append(ExposureLadder.from_row(dict(r), steps=steps))
        return ladders

    def delete_ladder(self, ladder_id: int) -> bool:
        now_iso = utc_now_iso()
        dev_id = self.get_device_id()
        with self._get_connection() as conn:
            conn.execute(
                """
                UPDATE exposure_steps
                SET deleted = 1, deleted_at = ?, updated_at = ?, device_id = ?
                WHERE ladder_id = ? AND COALESCE(deleted, 0) = 0
                """,
                (now_iso, now_iso, dev_id, ladder_id),
            )
            cursor = conn.cursor()
            cursor.execute(
                """
                UPDATE exposure_ladders
                SET deleted = 1, deleted_at = ?, updated_at = ?, device_id = ?
                WHERE id = ? AND COALESCE(deleted, 0) = 0
                """,
                (now_iso, now_iso, dev_id, ladder_id),
            )
            conn.commit()
            return cursor.rowcount > 0

    def save_exposure_step(self, step: ExposureStep) -> int:
        dev_id = self.get_device_id()
        if not step.uuid:
            step.uuid = generate_uuid()
        now_iso = utc_now_iso()
        step.updated_at = now_iso
        step.device_id = step.device_id or dev_id
        step.deleted = False
        step.deleted_at = None

        with self._get_connection() as conn:
            if step.ladder_id and not step.ladder_uuid:
                row = conn.execute("SELECT uuid FROM exposure_ladders WHERE id = ?", (step.ladder_id,)).fetchone()
                if row:
                    step.ladder_uuid = row["uuid"]
            elif step.ladder_uuid and not step.ladder_id:
                row = conn.execute("SELECT id FROM exposure_ladders WHERE uuid = ?", (step.ladder_uuid,)).fetchone()
                if row:
                    step.ladder_id = row["id"]

            query = """
            INSERT INTO exposure_steps (
                ladder_id, ladder_uuid, step_order, description, target_suds,
                repetitions_done, last_pre_suds, last_post_suds,
                status, completed_at, notes,
                uuid, updated_at, device_id, deleted, deleted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)
            """
            params = (
                step.ladder_id,
                step.ladder_uuid,
                step.step_order,
                step.description,
                step.target_suds,
                step.repetitions_done,
                step.last_pre_suds,
                step.last_post_suds,
                step.status,
                step.completed_at,
                step.notes,
                step.uuid,
                step.updated_at,
                step.device_id,
            )
            cursor = conn.cursor()
            cursor.execute(query, params)
            conn.commit()
            step.id = cursor.lastrowid
            return step.id

    def update_exposure_step(self, step: ExposureStep) -> None:
        if step.id is None:
            raise ValueError("Step has no ID to update")
        dev_id = self.get_device_id()
        step.updated_at = utc_now_iso()
        step.device_id = dev_id

        query = """
        UPDATE exposure_steps SET
            step_order = ?,
            description = ?,
            target_suds = ?,
            repetitions_done = ?,
            last_pre_suds = ?,
            last_post_suds = ?,
            status = ?,
            completed_at = ?,
            notes = ?,
            updated_at = ?,
            device_id = ?
        WHERE id = ? AND COALESCE(deleted, 0) = 0
        """
        params = (
            step.step_order,
            step.description,
            step.target_suds,
            step.repetitions_done,
            step.last_pre_suds,
            step.last_post_suds,
            step.status,
            step.completed_at,
            step.notes,
            step.updated_at,
            step.device_id,
            step.id,
        )
        with self._get_connection() as conn:
            conn.execute(query, params)
            conn.commit()

    def get_exposure_step(self, step_id: int) -> Optional[ExposureStep]:
        query = "SELECT * FROM exposure_steps WHERE id = ? AND COALESCE(deleted, 0) = 0"
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, (step_id,))
            row = cursor.fetchone()
            if row:
                return ExposureStep.from_row(dict(row))
        return None

    def list_exposure_steps(self, ladder_id: Optional[int] = None) -> List[ExposureStep]:
        query = "SELECT * FROM exposure_steps WHERE COALESCE(deleted, 0) = 0"
        params: List[Any] = []
        if ladder_id is not None:
            query += " AND ladder_id = ?"
            params.append(ladder_id)
        query += " ORDER BY target_suds ASC, step_order ASC"
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, params)
            rows = cursor.fetchall()
            return [ExposureStep.from_row(dict(r)) for r in rows]

    def delete_exposure_step(self, step_id: int) -> bool:
        now_iso = utc_now_iso()
        dev_id = self.get_device_id()
        query = """
        UPDATE exposure_steps
        SET deleted = 1, deleted_at = ?, updated_at = ?, device_id = ?
        WHERE id = ? AND COALESCE(deleted, 0) = 0
        """
        with self._get_connection() as conn:
            cursor = conn.cursor()
            cursor.execute(query, (now_iso, now_iso, dev_id, step_id))
            conn.commit()
            return cursor.rowcount > 0

    # Aliases for exposure ladder management
    list_exposure_ladders = list_ladders
    get_exposure_steps = list_exposure_steps

    # --- Backup & Restore ---
    def backup_all(self) -> Dict[str, Any]:
        with self._get_connection() as conn:
            c = conn.cursor()
            c.execute("SELECT * FROM entries WHERE COALESCE(deleted, 0) = 0")
            entries = [dict(r) for r in c.fetchall()]

            c.execute("SELECT * FROM actions WHERE COALESCE(deleted, 0) = 0")
            actions = [dict(r) for r in c.fetchall()]

            c.execute("SELECT * FROM anti_procrastination_tasks WHERE COALESCE(deleted, 0) = 0")
            tasks = [dict(r) for r in c.fetchall()]

            c.execute("SELECT * FROM das_assessments WHERE COALESCE(deleted, 0) = 0")
            das = [dict(r) for r in c.fetchall()]

            c.execute("SELECT * FROM behavioral_experiments WHERE COALESCE(deleted, 0) = 0")
            experiments = [dict(r) for r in c.fetchall()]

            c.execute("SELECT * FROM exposure_ladders WHERE COALESCE(deleted, 0) = 0")
            ladders = [dict(r) for r in c.fetchall()]

            c.execute("SELECT * FROM exposure_steps WHERE COALESCE(deleted, 0) = 0")
            steps = [dict(r) for r in c.fetchall()]

            return {
                "version": 1,
                "exported_at": datetime.now().isoformat(),
                "entries": entries,
                "actions": actions,
                "tasks": tasks,
                "das": das,
                "experiments": experiments,
                "ladders": ladders,
                "exposure_steps": steps,
            }

    def _restore_table_row(
        self,
        conn: sqlite3.Connection,
        table: str,
        row_data: Dict[str, Any],
        allowed_cols: List[str],
        dev_id: str,
    ) -> int:
        copy = dict(row_data)
        copy.pop("id", None)
        rec_uuid = copy.get("uuid") or generate_uuid()
        copy["uuid"] = rec_uuid
        copy["updated_at"] = copy.get("updated_at") or utc_now_iso()
        copy["device_id"] = copy.get("device_id") or dev_id
        copy["deleted"] = 0
        copy["deleted_at"] = None

        filtered = {k: copy[k] for k in allowed_cols if k in copy}
        existing = conn.execute(f"SELECT id FROM {table} WHERE uuid = ?", (rec_uuid,)).fetchone()
        if existing:
            set_cols = [k for k in filtered if k != "uuid"]
            set_clause = ", ".join(f"{k} = ?" for k in set_cols)
            conn.execute(
                f"UPDATE {table} SET {set_clause} WHERE id = ?",
                [filtered[k] for k in set_cols] + [existing["id"]],
            )
            return existing["id"]

        keys = list(filtered.keys())
        placeholders = ", ".join(["?"] * len(keys))
        sql = f"INSERT INTO {table} ({', '.join(keys)}) VALUES ({placeholders})"
        cur = conn.execute(sql, [filtered[k] for k in keys])
        return cur.lastrowid

    def restore_all(self, data: Dict[str, Any]) -> Tuple[int, int, int, int]:
        entries_count = 0
        actions_count = 0
        tasks_count = 0
        das_count = 0
        experiments_count = 0
        ladders_count = 0
        steps_count = 0

        dev_id = self.get_device_id()
        entry_id_map: Dict[int, int] = {}
        entry_uuid_map: Dict[int, str] = {}
        ladder_id_map: Dict[int, int] = {}
        ladder_uuid_map: Dict[int, str] = {}

        entry_cols = [
            "timestamp", "entry_type", "initial_mood", "primary_emotion",
            "emotion_intensity_initial", "energy_level", "situation",
            "automatic_thought", "belief_initial", "distortions",
            "evidence_for", "evidence_against", "alternative_thought",
            "belief_final", "final_mood", "emotion_intensity_final",
            "action_plan", "technique_used", "technique_details", "tags", "notes",
            "uuid", "updated_at", "device_id", "deleted", "deleted_at",
        ]
        action_cols = [
            "entry_id", "entry_uuid", "created_at", "action_text", "is_done",
            "completed_at", "uuid", "updated_at", "device_id", "deleted", "deleted_at",
        ]
        task_cols = [
            "created_at", "task_name", "predicted_difficulty", "predicted_pleasure",
            "actual_difficulty", "actual_pleasure", "status", "completed_at", "notes",
            "uuid", "updated_at", "device_id", "deleted", "deleted_at",
        ]
        das_cols = [
            "timestamp", "scores_json", "total_score", "top_vulnerabilities", "notes",
            "uuid", "updated_at", "device_id", "deleted", "deleted_at",
        ]
        exp_cols = [
            "created_at", "title", "fear_prediction", "predicted_belief",
            "experiment_plan", "actual_outcome", "actual_severity",
            "fear_realized", "conclusion", "status", "completed_at", "notes",
            "uuid", "updated_at", "device_id", "deleted", "deleted_at",
        ]
        ladder_cols = [
            "created_at", "fear_theme", "notes",
            "uuid", "updated_at", "device_id", "deleted", "deleted_at",
        ]
        step_cols = [
            "ladder_id", "ladder_uuid", "step_order", "description", "target_suds",
            "repetitions_done", "last_pre_suds", "last_post_suds", "status",
            "completed_at", "notes", "uuid", "updated_at", "device_id", "deleted", "deleted_at",
        ]

        with self._get_connection() as conn:
            for e in data.get("entries", []):
                e_copy = dict(e)
                old_id = e_copy.get("id")
                if not e_copy.get("uuid"):
                    e_copy["uuid"] = generate_uuid()
                new_id = self._restore_table_row(conn, "entries", e_copy, entry_cols, dev_id)
                if old_id is not None:
                    entry_id_map[int(old_id)] = new_id
                    entry_uuid_map[int(old_id)] = e_copy["uuid"]
                entries_count += 1

            for a in data.get("actions", []):
                a_copy = dict(a)
                old_eid = a_copy.get("entry_id")
                if a_copy.get("entry_uuid"):
                    row = conn.execute("SELECT id FROM entries WHERE uuid = ?", (a_copy["entry_uuid"],)).fetchone()
                    a_copy["entry_id"] = row["id"] if row else entry_id_map.get(int(old_eid)) if old_eid is not None else None
                elif old_eid is not None and int(old_eid) in entry_id_map:
                    a_copy["entry_id"] = entry_id_map[int(old_eid)]
                    a_copy["entry_uuid"] = entry_uuid_map[int(old_eid)]
                self._restore_table_row(conn, "actions", a_copy, action_cols, dev_id)
                actions_count += 1

            for t in data.get("tasks", []):
                self._restore_table_row(conn, "anti_procrastination_tasks", t, task_cols, dev_id)
                tasks_count += 1

            for d in data.get("das", []):
                self._restore_table_row(conn, "das_assessments", d, das_cols, dev_id)
                das_count += 1

            for ex in data.get("experiments", []):
                self._restore_table_row(conn, "behavioral_experiments", ex, exp_cols, dev_id)
                experiments_count += 1

            for ld in data.get("ladders", []):
                ld_copy = dict(ld)
                old_lid = ld_copy.get("id")
                if not ld_copy.get("uuid"):
                    ld_copy["uuid"] = generate_uuid()
                new_lid = self._restore_table_row(conn, "exposure_ladders", ld_copy, ladder_cols, dev_id)
                if old_lid is not None:
                    ladder_id_map[int(old_lid)] = new_lid
                    ladder_uuid_map[int(old_lid)] = ld_copy["uuid"]
                ladders_count += 1

            for st in data.get("exposure_steps", []):
                st_copy = dict(st)
                old_lid = st_copy.get("ladder_id")
                if st_copy.get("ladder_uuid"):
                    row = conn.execute("SELECT id FROM exposure_ladders WHERE uuid = ?", (st_copy["ladder_uuid"],)).fetchone()
                    if row:
                        st_copy["ladder_id"] = row["id"]
                elif old_lid is not None and int(old_lid) in ladder_id_map:
                    st_copy["ladder_id"] = ladder_id_map[int(old_lid)]
                    st_copy["ladder_uuid"] = ladder_uuid_map[int(old_lid)]
                if st_copy.get("ladder_id") is None:
                    st_copy["ladder_id"] = 0
                self._restore_table_row(conn, "exposure_steps", st_copy, step_cols, dev_id)
                steps_count += 1

            conn.commit()

        self.last_restore_stats = {
            "entries": entries_count,
            "actions": actions_count,
            "tasks": tasks_count,
            "das": das_count,
            "experiments": experiments_count,
            "ladders": ladders_count,
            "exposure_steps": steps_count,
        }
        return entries_count, actions_count, tasks_count, das_count

    # --- Sync Engine Support Methods ---
    def soft_delete_all_records(self) -> int:
        """Soft-delete all active records across all 7 tables (for demo clear)."""
        now_iso = utc_now_iso()
        dev_id = self.get_device_id()
        total = 0
        with self._get_connection() as conn:
            cursor = conn.cursor()
            for table in ALL_TABLES:
                cursor.execute(
                    f"""
                    UPDATE {table}
                    SET deleted = 1, deleted_at = ?, updated_at = ?, device_id = ?
                    WHERE COALESCE(deleted, 0) = 0
                    """,
                    (now_iso, now_iso, dev_id),
                )
                total += cursor.rowcount
            conn.commit()

        if self.auto_sync_notes and self.notes_dir and Path(self.notes_dir).exists():
            try:
                for md in Path(self.notes_dir).glob("*.md"):
                    md.unlink()
            except OSError:
                pass
        return total

    def get_sync_manifest(self) -> Dict[str, Dict[str, Any]]:
        """Return manifest keyed by '<entity_type>:<uuid>' including tombstones."""
        manifest: Dict[str, Dict[str, Any]] = {}
        with self._get_connection() as conn:
            cursor = conn.cursor()
            for entity_type, table in ENTITY_TO_TABLE.items():
                cursor.execute(
                    f"SELECT uuid, updated_at, device_id, deleted, deleted_at FROM {table} WHERE uuid IS NOT NULL"
                )
                for row in cursor.fetchall():
                    key = f"{entity_type}:{row['uuid']}"
                    manifest[key] = {
                        "entity_type": entity_type,
                        "uuid": row["uuid"],
                        "updated_at": row["updated_at"],
                        "device_id": row["device_id"] or "",
                        "deleted": bool(row["deleted"]),
                        "deleted_at": row["deleted_at"],
                    }
        return manifest

    def _row_to_envelope(self, conn: sqlite3.Connection, entity_type: str, row_dict: Dict[str, Any]) -> Dict[str, Any]:
        payload: Dict[str, Any] = {}
        if entity_type == "entry":
            distortions = row_dict.get("distortions")
            if isinstance(distortions, str):
                try:
                    distortions = json.loads(distortions)
                except Exception:
                    distortions = [d.strip() for d in distortions.split(",") if d.strip()]
            tags = row_dict.get("tags")
            if isinstance(tags, str):
                try:
                    tags = json.loads(tags)
                except Exception:
                    tags = [t.strip().lstrip("#") for t in tags.split(",") if t.strip()]
            payload = {
                "timestamp": row_dict.get("timestamp"),
                "entry_type": row_dict.get("entry_type"),
                "initial_mood": row_dict.get("initial_mood"),
                "primary_emotion": row_dict.get("primary_emotion"),
                "emotion_intensity_initial": row_dict.get("emotion_intensity_initial"),
                "energy_level": row_dict.get("energy_level"),
                "situation": row_dict.get("situation"),
                "automatic_thought": row_dict.get("automatic_thought"),
                "belief_initial": row_dict.get("belief_initial"),
                "distortions": distortions or [],
                "evidence_for": row_dict.get("evidence_for"),
                "evidence_against": row_dict.get("evidence_against"),
                "alternative_thought": row_dict.get("alternative_thought"),
                "belief_final": row_dict.get("belief_final"),
                "final_mood": row_dict.get("final_mood"),
                "emotion_intensity_final": row_dict.get("emotion_intensity_final"),
                "action_plan": row_dict.get("action_plan"),
                "technique_used": row_dict.get("technique_used"),
                "technique_details": row_dict.get("technique_details"),
                "tags": tags or [],
                "notes": row_dict.get("notes"),
            }
        elif entity_type == "action":
            entry_uuid = row_dict.get("entry_uuid")
            if not entry_uuid and row_dict.get("entry_id") is not None:
                erow = conn.execute("SELECT uuid FROM entries WHERE id = ?", (row_dict["entry_id"],)).fetchone()
                if erow:
                    entry_uuid = erow["uuid"]
            payload = {
                "entry_uuid": entry_uuid,
                "created_at": row_dict.get("created_at"),
                "action_text": row_dict.get("action_text"),
                "is_done": bool(row_dict.get("is_done")),
                "completed_at": row_dict.get("completed_at"),
            }
        elif entity_type == "task":
            payload = {
                "created_at": row_dict.get("created_at"),
                "task_name": row_dict.get("task_name"),
                "predicted_difficulty": row_dict.get("predicted_difficulty"),
                "predicted_pleasure": row_dict.get("predicted_pleasure"),
                "actual_difficulty": row_dict.get("actual_difficulty"),
                "actual_pleasure": row_dict.get("actual_pleasure"),
                "status": row_dict.get("status"),
                "completed_at": row_dict.get("completed_at"),
                "notes": row_dict.get("notes"),
            }
        elif entity_type == "das":
            payload = {
                "timestamp": row_dict.get("timestamp"),
                "scores_json": row_dict.get("scores_json"),
                "total_score": row_dict.get("total_score"),
                "top_vulnerabilities": row_dict.get("top_vulnerabilities"),
                "notes": row_dict.get("notes"),
            }
        elif entity_type == "experiment":
            fr = row_dict.get("fear_realized")
            payload = {
                "created_at": row_dict.get("created_at"),
                "title": row_dict.get("title"),
                "fear_prediction": row_dict.get("fear_prediction"),
                "predicted_belief": row_dict.get("predicted_belief"),
                "experiment_plan": row_dict.get("experiment_plan"),
                "actual_outcome": row_dict.get("actual_outcome"),
                "actual_severity": row_dict.get("actual_severity"),
                "fear_realized": bool(fr) if fr is not None else None,
                "conclusion": row_dict.get("conclusion"),
                "status": row_dict.get("status"),
                "completed_at": row_dict.get("completed_at"),
                "notes": row_dict.get("notes"),
            }
        elif entity_type == "ladder":
            payload = {
                "created_at": row_dict.get("created_at"),
                "fear_theme": row_dict.get("fear_theme"),
                "notes": row_dict.get("notes"),
            }
        elif entity_type == "exposure_step":
            ladder_uuid = row_dict.get("ladder_uuid")
            if not ladder_uuid and row_dict.get("ladder_id"):
                lrow = conn.execute("SELECT uuid FROM exposure_ladders WHERE id = ?", (row_dict["ladder_id"],)).fetchone()
                if lrow:
                    ladder_uuid = lrow["uuid"]
            payload = {
                "ladder_uuid": ladder_uuid,
                "step_order": row_dict.get("step_order"),
                "description": row_dict.get("description"),
                "target_suds": row_dict.get("target_suds"),
                "repetitions_done": row_dict.get("repetitions_done"),
                "last_pre_suds": row_dict.get("last_pre_suds"),
                "last_post_suds": row_dict.get("last_post_suds"),
                "status": row_dict.get("status"),
                "completed_at": row_dict.get("completed_at"),
                "notes": row_dict.get("notes"),
            }

        return {
            "schema_version": 1,
            "entity_type": entity_type,
            "uuid": row_dict["uuid"],
            "updated_at": row_dict["updated_at"],
            "device_id": row_dict.get("device_id") or "",
            "deleted": bool(row_dict.get("deleted")),
            "deleted_at": row_dict.get("deleted_at"),
            "payload": payload,
        }

    def export_sync_records(
        self,
        entity_type: Optional[str] = None,
        include_deleted: bool = True,
    ) -> List[Dict[str, Any]]:
        """Export canonical JSON envelopes from SQLite."""
        if entity_type is not None:
            if entity_type not in ENTITY_TO_TABLE:
                raise ValueError(f"Unknown entity_type: {entity_type}")
            types_to_export = [entity_type]
        else:
            types_to_export = ["entry", "task", "das", "experiment", "ladder", "action", "exposure_step"]

        envelopes: List[Dict[str, Any]] = []
        with self._get_connection() as conn:
            cursor = conn.cursor()
            for et in types_to_export:
                table = ENTITY_TO_TABLE[et]
                sql = f"SELECT * FROM {table}"
                if not include_deleted:
                    sql += " WHERE COALESCE(deleted, 0) = 0"
                sql += " ORDER BY id ASC"
                cursor.execute(sql)
                for r in cursor.fetchall():
                    envelopes.append(self._row_to_envelope(conn, et, dict(r)))
        return envelopes

    def upsert_sync_record(self, envelope: Dict[str, Any]) -> str:
        """Upsert a canonical sync record envelope preserving metadata verbatim without side effects."""
        entity_type = envelope.get("entity_type")
        if entity_type not in ENTITY_TO_TABLE:
            raise ValueError(f"Unknown entity_type: {entity_type}")
        rec_uuid = envelope.get("uuid")
        if not rec_uuid:
            raise ValueError("Sync envelope missing uuid")

        table = ENTITY_TO_TABLE[entity_type]
        updated_at = envelope.get("updated_at") or utc_now_iso()
        device_id = envelope.get("device_id") or ""
        deleted_int = 1 if envelope.get("deleted") else 0
        deleted_at = envelope.get("deleted_at")
        if deleted_int and not deleted_at:
            deleted_at = updated_at
        payload = envelope.get("payload") or {}

        cols_values: Dict[str, Any] = {
            "uuid": rec_uuid,
            "updated_at": updated_at,
            "device_id": device_id,
            "deleted": deleted_int,
            "deleted_at": deleted_at,
        }

        with self._get_connection() as conn:
            if entity_type == "entry":
                dist = payload.get("distortions") or []
                if isinstance(dist, str):
                    try:
                        dist = json.loads(dist)
                    except Exception:
                        dist = [d.strip() for d in dist.split(",") if d.strip()]
                tags = payload.get("tags") or []
                if isinstance(tags, str):
                    try:
                        tags = json.loads(tags)
                    except Exception:
                        tags = [t.strip().lstrip("#") for t in tags.split(",") if t.strip()]
                cols_values.update({
                    "timestamp": payload.get("timestamp") or updated_at,
                    "entry_type": payload.get("entry_type") or "quick",
                    "initial_mood": int(payload.get("initial_mood", 5)),
                    "primary_emotion": payload.get("primary_emotion") or "Neutral",
                    "emotion_intensity_initial": int(payload.get("emotion_intensity_initial", 50)),
                    "energy_level": int(payload["energy_level"]) if payload.get("energy_level") is not None else None,
                    "situation": payload.get("situation"),
                    "automatic_thought": payload.get("automatic_thought"),
                    "belief_initial": int(payload["belief_initial"]) if payload.get("belief_initial") is not None else None,
                    "distortions": json.dumps(dist),
                    "evidence_for": payload.get("evidence_for"),
                    "evidence_against": payload.get("evidence_against"),
                    "alternative_thought": payload.get("alternative_thought"),
                    "belief_final": int(payload["belief_final"]) if payload.get("belief_final") is not None else None,
                    "final_mood": int(payload["final_mood"]) if payload.get("final_mood") is not None else None,
                    "emotion_intensity_final": int(payload["emotion_intensity_final"]) if payload.get("emotion_intensity_final") is not None else None,
                    "action_plan": payload.get("action_plan"),
                    "technique_used": payload.get("technique_used"),
                    "technique_details": payload.get("technique_details"),
                    "tags": json.dumps(tags),
                    "notes": payload.get("notes"),
                })
            elif entity_type == "action":
                entry_uuid = payload.get("entry_uuid")
                entry_id = None
                if entry_uuid:
                    erow = conn.execute("SELECT id FROM entries WHERE uuid = ?", (entry_uuid,)).fetchone()
                    if erow:
                        entry_id = erow["id"]
                cols_values.update({
                    "entry_id": entry_id,
                    "entry_uuid": entry_uuid,
                    "created_at": payload.get("created_at") or updated_at,
                    "action_text": payload.get("action_text") or "",
                    "is_done": 1 if payload.get("is_done") else 0,
                    "completed_at": payload.get("completed_at"),
                })
            elif entity_type == "task":
                cols_values.update({
                    "created_at": payload.get("created_at") or updated_at,
                    "task_name": payload.get("task_name") or "",
                    "predicted_difficulty": int(payload.get("predicted_difficulty", 50)),
                    "predicted_pleasure": int(payload.get("predicted_pleasure", 50)),
                    "actual_difficulty": int(payload["actual_difficulty"]) if payload.get("actual_difficulty") is not None else None,
                    "actual_pleasure": int(payload["actual_pleasure"]) if payload.get("actual_pleasure") is not None else None,
                    "status": payload.get("status") or "pending",
                    "completed_at": payload.get("completed_at"),
                    "notes": payload.get("notes"),
                })
            elif entity_type == "das":
                cols_values.update({
                    "timestamp": payload.get("timestamp") or updated_at,
                    "scores_json": payload.get("scores_json") or "{}",
                    "total_score": int(payload.get("total_score", 0)),
                    "top_vulnerabilities": payload.get("top_vulnerabilities") or "",
                    "notes": payload.get("notes"),
                })
            elif entity_type == "experiment":
                fr = payload.get("fear_realized")
                cols_values.update({
                    "created_at": payload.get("created_at") or updated_at,
                    "title": payload.get("title") or "",
                    "fear_prediction": payload.get("fear_prediction") or "",
                    "predicted_belief": int(payload.get("predicted_belief", 80)),
                    "experiment_plan": payload.get("experiment_plan") or "",
                    "actual_outcome": payload.get("actual_outcome"),
                    "actual_severity": int(payload["actual_severity"]) if payload.get("actual_severity") is not None else None,
                    "fear_realized": (1 if fr else 0) if fr is not None else None,
                    "conclusion": payload.get("conclusion"),
                    "status": payload.get("status") or "pending",
                    "completed_at": payload.get("completed_at"),
                    "notes": payload.get("notes"),
                })
            elif entity_type == "ladder":
                cols_values.update({
                    "created_at": payload.get("created_at") or updated_at,
                    "fear_theme": payload.get("fear_theme") or "",
                    "notes": payload.get("notes"),
                })
            elif entity_type == "exposure_step":
                ladder_uuid = payload.get("ladder_uuid")
                ladder_id = 0
                if ladder_uuid:
                    lrow = conn.execute("SELECT id FROM exposure_ladders WHERE uuid = ?", (ladder_uuid,)).fetchone()
                    if lrow:
                        ladder_id = lrow["id"]
                cols_values.update({
                    "ladder_id": ladder_id,
                    "ladder_uuid": ladder_uuid,
                    "step_order": int(payload.get("step_order", 1)),
                    "description": payload.get("description") or "",
                    "target_suds": int(payload.get("target_suds", 50)),
                    "repetitions_done": int(payload.get("repetitions_done", 0)),
                    "last_pre_suds": int(payload["last_pre_suds"]) if payload.get("last_pre_suds") is not None else None,
                    "last_post_suds": int(payload["last_post_suds"]) if payload.get("last_post_suds") is not None else None,
                    "status": payload.get("status") or "pending",
                    "completed_at": payload.get("completed_at"),
                    "notes": payload.get("notes"),
                })

            existing = conn.execute(f"SELECT id FROM {table} WHERE uuid = ?", (rec_uuid,)).fetchone()
            if existing:
                set_cols = [k for k in cols_values if k != "uuid"]
                set_clause = ", ".join(f"{k} = ?" for k in set_cols)
                conn.execute(
                    f"UPDATE {table} SET {set_clause} WHERE uuid = ?",
                    [cols_values[k] for k in set_cols] + [rec_uuid],
                )
                row_id = existing["id"]
                outcome = "deleted" if deleted_int else "updated"
            else:
                keys = list(cols_values.keys())
                placeholders = ", ".join(["?"] * len(keys))
                cur = conn.execute(
                    f"INSERT INTO {table} ({', '.join(keys)}) VALUES ({placeholders})",
                    [cols_values[k] for k in keys],
                )
                row_id = cur.lastrowid
                outcome = "deleted" if deleted_int else "inserted"

            # Heal relational foreign keys if children arrived earlier
            if entity_type == "entry":
                conn.execute("UPDATE actions SET entry_id = ? WHERE entry_uuid = ?", (row_id, rec_uuid))
            elif entity_type == "ladder":
                conn.execute("UPDATE exposure_steps SET ladder_id = ? WHERE ladder_uuid = ?", (row_id, rec_uuid))

            conn.commit()
            return outcome

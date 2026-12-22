"""Black-box integration tests for external folder synchronization (Syncthing/Nextcloud/Dropbox)."""

from __future__ import annotations

import json
import time
from pathlib import Path

from leahe.database import Database, ENTITY_TO_TABLE
from leahe.models import (
    ActionItem,
    AntiProcrastinationTask,
    BehavioralExperiment,
    DASAssessment,
    ExposureLadder,
    ExposureStep,
    MoodEntry,
)
from leahe.notes import entry_to_markdown, save_sync_note_file
from leahe.sync_engine import sync_external_folder, write_json_atomic


def test_external_folder_canonical_layout_and_roundtrip(tmp_path: Path) -> None:
    sync_dir = tmp_path / "sync_folder"
    notes_a = tmp_path / "notes_a"
    notes_b = tmp_path / "notes_b"

    db_a = Database(tmp_path / "a.db", notes_dir=notes_a)
    db_b = Database(tmp_path / "b.db", notes_dir=notes_b)

    entry = MoodEntry(
        timestamp="2026-12-10T08:30:00",
        entry_type="cbt_record",
        initial_mood=4,
        primary_emotion="Worried",
        emotion_intensity_initial=75,
        situation="Presentation prep",
        automatic_thought="I will blank out",
        alternative_thought="I have notes and know the material",
        final_mood=7,
        emotion_intensity_final=30,
        action_plan="Rehearse slides once",
    )
    eid = db_a.save_entry(entry)
    db_a.save_action(ActionItem(entry_id=eid, action_text="Print cue cards"))
    db_a.save_task(AntiProcrastinationTask(task_name="Clean desk", predicted_difficulty=60, predicted_pleasure=30))
    db_a.save_das(DASAssessment(scores_json='{"1": 3}', total_score=3, top_vulnerabilities="Approval"))
    db_a.save_experiment(
        BehavioralExperiment(
            title="Ask for feedback",
            fear_prediction="Harsh rejection",
            predicted_belief=70,
            experiment_plan="Send draft",
        )
    )
    lid = db_a.save_ladder(ExposureLadder(fear_theme="Networking"))
    db_a.save_exposure_step(ExposureStep(ladder_id=lid, step_order=1, description="Say hello", target_suds=25))

    stats_a = sync_external_folder(db_a, sync_dir, notes_dir=notes_a)
    assert stats_a["exported"] >= 7

    # Canonical directory layout & no .db or temp files in sync_dir
    assert (sync_dir / "manifest.json").is_file()
    for et in ENTITY_TO_TABLE:
        et_dir = sync_dir / "records" / et
        assert et_dir.is_dir()
        json_files = list(et_dir.glob("*.json"))
        assert len(json_files) >= 1
        data = json.loads(json_files[0].read_text(encoding="utf-8"))
        assert data["schema_version"] == 1
        assert data["entity_type"] == et
        assert "uuid" in data and "updated_at" in data and "payload" in data

    assert list((sync_dir / "notes").glob("*.md"))
    assert list(sync_dir.rglob("*.db")) == []
    assert list(sync_dir.rglob("*.sqlite*")) == []
    assert list(sync_dir.rglob(".tmp.*")) == []

    # Reconcile into Store B
    stats_b = sync_external_folder(db_b, sync_dir, notes_dir=notes_b)
    assert stats_b["imported"] >= 7
    assert len(db_b.get_all_entries()) == 1
    assert len(db_b.list_actions()) == 2
    assert len(db_b.list_tasks()) == 1
    assert len(db_b.list_das()) == 1
    assert len(db_b.list_experiments()) == 1
    b_ladders = db_b.list_ladders()
    assert len(b_ladders) == 1 and len(b_ladders[0].steps) == 1


def test_external_folder_syncthing_conflicts_and_lww(tmp_path: Path) -> None:
    sync_dir = tmp_path / "sync_folder"
    notes_a = tmp_path / "notes_a"
    db_a = Database(tmp_path / "a.db", notes_dir=notes_a)

    e1 = MoodEntry(
        timestamp="2026-12-10T09:00:00",
        entry_type="quick",
        initial_mood=5,
        primary_emotion="Neutral",
        emotion_intensity_initial=50,
        situation="Conflict JSON test",
        notes="Base note",
    )
    e2 = MoodEntry(
        timestamp="2026-12-10T09:30:00",
        entry_type="quick",
        initial_mood=6,
        primary_emotion="Calm",
        emotion_intensity_initial=40,
        situation="Conflict MD test",
        notes="Base MD note",
    )
    db_a.save_entry(e1)
    db_a.save_entry(e2)
    sync_external_folder(db_a, sync_dir, notes_dir=notes_a)

    # Create a newer Syncthing JSON conflict and an older Syncthing JSON conflict for e1
    canonical_e1_path = sync_dir / "records" / "entry" / f"{e1.uuid}.json"
    canonical_e1 = json.loads(canonical_e1_path.read_text(encoding="utf-8"))

    newer_conflict = json.loads(json.dumps(canonical_e1))
    newer_conflict["updated_at"] = "2099-01-01T00:00:00.000000Z"
    newer_conflict["device_id"] = "remote-peer-1"
    newer_conflict["payload"]["notes"] = "Winning Syncthing conflict"
    newer_conflict_path = (
        sync_dir / "records" / "entry" / f"{e1.uuid}.sync-conflict-20261212-120000-AAAAAAA.json"
    )
    write_json_atomic(newer_conflict_path, newer_conflict)

    older_conflict = json.loads(json.dumps(canonical_e1))
    older_conflict["updated_at"] = "2000-01-01T00:00:00.000000Z"
    older_conflict["device_id"] = "remote-peer-2"
    older_conflict["payload"]["notes"] = "Stale Syncthing conflict"
    older_conflict_path = (
        sync_dir / "records" / "entry" / f"{e1.uuid}.sync-conflict-20261212-110000-BBBBBBB.json"
    )
    write_json_atomic(older_conflict_path, older_conflict)

    # Create a newer Syncthing Markdown conflict for e2
    e2_copy = MoodEntry(
        id=e2.id,
        uuid=e2.uuid,
        timestamp=e2.timestamp,
        updated_at="2099-01-02T00:00:00.000000Z",
        device_id="remote-peer-3",
        entry_type="quick",
        initial_mood=9,
        primary_emotion="Happy",
        emotion_intensity_initial=20,
        situation="Conflict MD test",
        notes="Winning MD conflict body",
    )
    md_conflict_path = (
        sync_dir / "notes" / f"2026-12-10-conflict-md-test-{e2.uuid[:8]}.sync-conflict-20261212-120000-CCCCCCC.md"
    )
    md_conflict_path.write_text(entry_to_markdown(e2_copy), encoding="utf-8")

    stats = sync_external_folder(db_a, sync_dir, notes_dir=notes_a)
    assert stats["conflicts_resolved"] >= 3

    # Conflict files removed cleanly
    assert list(sync_dir.rglob("*.sync-conflict-*")) == []

    # Winners applied in DB and canonical JSON
    updated_e1 = db_a.get_entry_by_uuid(e1.uuid)
    assert updated_e1 is not None
    assert updated_e1.notes == "Winning Syncthing conflict"
    disk_e1 = json.loads(canonical_e1_path.read_text(encoding="utf-8"))
    assert disk_e1["payload"]["notes"] == "Winning Syncthing conflict"

    updated_e2 = db_a.get_entry_by_uuid(e2.uuid)
    assert updated_e2 is not None
    assert updated_e2.initial_mood == 9
    assert "Winning MD conflict body" in (updated_e2.notes or "")


def test_external_folder_markdown_import_and_cascading_tombstones(tmp_path: Path) -> None:
    sync_dir = tmp_path / "sync_folder"
    notes_a = tmp_path / "notes_a"
    notes_b = tmp_path / "notes_b"
    db_a = Database(tmp_path / "a.db", notes_dir=notes_a)
    db_b = Database(tmp_path / "b.db", notes_dir=notes_b)

    # Create a brand-new Markdown note directly in <sync_dir>/notes/
    sync_notes = sync_dir / "notes"
    sync_notes.mkdir(parents=True, exist_ok=True)
    external_entry = MoodEntry(
        timestamp="2026-12-11T14:00:00",
        entry_type="quick",
        initial_mood=7,
        primary_emotion="Relieved",
        emotion_intensity_initial=30,
        situation="External markdown entry",
        notes="Created in Obsidian",
    )
    save_sync_note_file(external_entry, sync_notes)

    # Also create a ladder + 2 steps in db_a
    lid = db_a.save_ladder(ExposureLadder(fear_theme="Driving"))
    db_a.save_exposure_step(ExposureStep(ladder_id=lid, step_order=1, description="Sit in car", target_suds=20))
    db_a.save_exposure_step(ExposureStep(ladder_id=lid, step_order=2, description="Drive block", target_suds=50))

    sync_external_folder(db_a, sync_dir, notes_dir=notes_a)
    sync_external_folder(db_b, sync_dir, notes_dir=notes_b)

    # Both DBs should have the externally created markdown entry + canonical JSON
    assert (sync_dir / "records" / "entry" / f"{external_entry.uuid}.json").is_file()
    b_ext = db_b.get_entry_by_uuid(external_entry.uuid)
    assert b_ext is not None
    assert b_ext.situation == "External markdown entry"
    assert len(db_b.list_ladders()) == 1
    assert len(db_b.list_exposure_steps()) == 2

    # Cascading ladder + step deletion and entry deletion on Store A
    time.sleep(0.01)
    assert db_a.delete_ladder(lid) is True
    a_ext = db_a.get_entry_by_uuid(external_entry.uuid)
    assert a_ext is not None and a_ext.id is not None
    assert db_a.delete_entry(a_ext.id) is True

    sync_external_folder(db_a, sync_dir, notes_dir=notes_a)
    stats_b = sync_external_folder(db_b, sync_dir, notes_dir=notes_b)

    assert stats_b["tombstones_applied"] >= 4  # 1 entry + 1 ladder + 2 steps
    assert db_b.get_all_entries() == []
    assert db_b.list_ladders() == []
    assert db_b.list_exposure_steps() == []
    assert list(sync_notes.glob("*.md")) == []
    assert list(notes_b.glob("*.md")) == []

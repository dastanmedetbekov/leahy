"""Black-box integration tests for Git-based multi-device synchronization."""

from __future__ import annotations

import json
import subprocess
import time
from pathlib import Path

from leahe.database import Database
from leahe.models import (
    ActionItem,
    AntiProcrastinationTask,
    BehavioralExperiment,
    DASAssessment,
    ExposureLadder,
    ExposureStep,
    MoodEntry,
)
from leahe.sync_engine import sync_git


def _init_bare_remote(remote_dir: Path) -> None:
    remote_dir.mkdir(parents=True, exist_ok=True)
    proc = subprocess.run(
        ["git", "init", "--bare", "-b", "main", str(remote_dir)],
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        subprocess.run(["git", "init", "--bare", str(remote_dir)], check=True, capture_output=True)
        subprocess.run(
            ["git", "--git-dir", str(remote_dir), "symbolic-ref", "HEAD", "refs/heads/main"],
            check=True,
            capture_output=True,
        )


def _assert_no_git_conflict_markers(repo_dir: Path) -> None:
    for path in repo_dir.rglob("*"):
        if not path.is_file():
            continue
        if ".git" in path.parts:
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        assert "<<<<<<<" not in text, f"Conflict marker found in {path}"
        assert "=======" not in text, f"Conflict marker found in {path}"
        assert ">>>>>>>" not in text, f"Conflict marker found in {path}"


def test_git_sync_roundtrip_all_entities(tmp_path: Path) -> None:
    remote_dir = tmp_path / "remote.git"
    _init_bare_remote(remote_dir)

    notes_a = tmp_path / "notes_a"
    notes_b = tmp_path / "notes_b"
    repo_a = tmp_path / "repo_a"
    repo_b = tmp_path / "repo_b"

    db_a = Database(tmp_path / "a.db", notes_dir=notes_a)
    db_b = Database(tmp_path / "b.db", notes_dir=notes_b)

    entry = MoodEntry(
        timestamp="2026-12-10T09:00:00",
        entry_type="cbt_record",
        initial_mood=3,
        primary_emotion="Anxious",
        emotion_intensity_initial=80,
        situation="Project review",
        automatic_thought="I will fail",
        belief_initial=85,
        distortions=["Catastrophizing"],
        evidence_for="Complex scope",
        evidence_against="Past wins",
        alternative_thought="I can handle one step at a time.",
        belief_final=85,
        final_mood=7,
        emotion_intensity_final=25,
        action_plan="Draft agenda",
        tags=["work", "focus"],
    )
    entry_id = db_a.save_entry(entry)
    extra_action = ActionItem(entry_id=entry_id, action_text="Send summary email", is_done=False)
    db_a.save_action(extra_action)

    task = AntiProcrastinationTask(
        task_name="Organize receipts",
        predicted_difficulty=75,
        predicted_pleasure=20,
        notes="Quarterly chore",
    )
    db_a.save_task(task)

    das = DASAssessment(
        scores_json=json.dumps({"1": 4, "2": 3}),
        total_score=7,
        top_vulnerabilities="Perfectionism",
        notes="Baseline DAS",
    )
    db_a.save_das(das)

    exp = BehavioralExperiment(
        title="Speak up in meeting",
        fear_prediction="People will ignore me",
        predicted_belief=80,
        experiment_plan="Ask one clarifying question",
        notes="Experiment note",
    )
    db_a.save_experiment(exp)

    ladder = ExposureLadder(fear_theme="Public speaking", notes="Hierarchy")
    ladder_id = db_a.save_ladder(ladder)
    step = ExposureStep(
        ladder_id=ladder_id,
        step_order=1,
        description="Speak for 1 minute in standup",
        target_suds=35,
    )
    db_a.save_exposure_step(step)

    res_a = sync_git(db_a, repo_a, remote_url=str(remote_dir), branch="main", notes_dir=notes_a)
    assert res_a["status"] == "synced"
    assert res_a["pushed"] is True
    assert res_a["commit"]

    res_b = sync_git(db_b, repo_b, remote_url=str(remote_dir), branch="main", notes_dir=notes_b)
    assert res_b["status"] == "synced"
    assert res_b["imported"] >= 7

    # Verify all 7 entity types on Store B with relational integrity
    b_entries = db_b.get_all_entries()
    assert len(b_entries) == 1
    assert b_entries[0].uuid == entry.uuid
    assert b_entries[0].situation == "Project review"
    assert b_entries[0].tags == ["work", "focus"]

    b_actions = db_b.list_actions()
    assert len(b_actions) == 2
    assert all(a.entry_uuid == entry.uuid for a in b_actions)
    assert all(a.entry_id == b_entries[0].id for a in b_actions)

    b_tasks = db_b.list_tasks()
    assert len(b_tasks) == 1
    assert b_tasks[0].uuid == task.uuid
    assert b_tasks[0].task_name == "Organize receipts"

    b_das = db_b.list_das()
    assert len(b_das) == 1
    assert b_das[0].uuid == das.uuid
    assert b_das[0].total_score == 7

    b_exps = db_b.list_experiments()
    assert len(b_exps) == 1
    assert b_exps[0].uuid == exp.uuid
    assert b_exps[0].title == "Speak up in meeting"

    b_ladders = db_b.list_ladders()
    assert len(b_ladders) == 1
    assert b_ladders[0].uuid == ladder.uuid
    assert len(b_ladders[0].steps) == 1
    assert b_ladders[0].steps[0].uuid == step.uuid
    assert b_ladders[0].steps[0].ladder_id == b_ladders[0].id

    assert list(notes_b.glob("*.md"))


def test_git_sync_lww_conflict_resolution_converges(tmp_path: Path) -> None:
    remote_dir = tmp_path / "remote.git"
    _init_bare_remote(remote_dir)

    notes_a = tmp_path / "notes_a"
    notes_b = tmp_path / "notes_b"
    repo_a = tmp_path / "repo_a"
    repo_b = tmp_path / "repo_b"

    db_a = Database(tmp_path / "a.db", notes_dir=notes_a)
    db_b = Database(tmp_path / "b.db", notes_dir=notes_b)

    entry = MoodEntry(
        timestamp="2026-12-10T10:00:00",
        entry_type="quick",
        initial_mood=5,
        primary_emotion="Neutral",
        emotion_intensity_initial=50,
        situation="Shared note",
        notes="Initial text",
    )
    eid = db_a.save_entry(entry)

    sync_git(db_a, repo_a, remote_url=str(remote_dir), branch="main", notes_dir=notes_a)
    sync_git(db_b, repo_b, remote_url=str(remote_dir), branch="main", notes_dir=notes_b)

    # Store A makes an older edit (does not push yet)
    entry_a = db_a.get_entry(eid)
    assert entry_a is not None
    entry_a.notes = "Older edit from A"
    entry_a.initial_mood = 4
    db_a.update_entry(entry_a)

    time.sleep(0.02)

    # Store B makes a strictly newer edit and pushes first
    entry_b = db_b.get_entry_by_uuid(entry.uuid)
    assert entry_b is not None
    entry_b.notes = "Newer winner from B"
    entry_b.initial_mood = 8
    db_b.update_entry(entry_b)
    sync_git(db_b, repo_b, remote_url=str(remote_dir), branch="main", notes_dir=notes_b)

    # Store A now syncs, hitting git merge conflict on record + note + manifest
    res_a = sync_git(db_a, repo_a, remote_url=str(remote_dir), branch="main", notes_dir=notes_a)
    assert res_a["status"] == "synced"
    assert res_a["pushed"] is True
    assert res_a["conflicts_resolved"] >= 1

    # Sync Store B again to converge
    sync_git(db_b, repo_b, remote_url=str(remote_dir), branch="main", notes_dir=notes_b)

    _assert_no_git_conflict_markers(repo_a)
    _assert_no_git_conflict_markers(repo_b)

    final_a = db_a.get_entry_by_uuid(entry.uuid)
    final_b = db_b.get_entry_by_uuid(entry.uuid)
    assert final_a is not None and final_b is not None
    assert final_a.notes == "Newer winner from B"
    assert final_b.notes == "Newer winner from B"
    assert final_a.initial_mood == 8
    assert final_b.initial_mood == 8


def test_git_sync_tombstone_propagation_and_idempotent_resync(tmp_path: Path) -> None:
    remote_dir = tmp_path / "remote.git"
    _init_bare_remote(remote_dir)

    notes_a = tmp_path / "notes_a"
    notes_b = tmp_path / "notes_b"
    repo_a = tmp_path / "repo_a"
    repo_b = tmp_path / "repo_b"

    db_a = Database(tmp_path / "a.db", notes_dir=notes_a)
    db_b = Database(tmp_path / "b.db", notes_dir=notes_b)

    entry = MoodEntry(
        timestamp="2026-12-10T11:00:00",
        entry_type="quick",
        initial_mood=6,
        primary_emotion="Calm",
        emotion_intensity_initial=40,
        situation="To be deleted",
    )
    entry_id = db_a.save_entry(entry)
    ladder = ExposureLadder(fear_theme="Heights")
    ladder_id = db_a.save_ladder(ladder)
    db_a.save_exposure_step(ExposureStep(ladder_id=ladder_id, step_order=1, description="Balcony", target_suds=40))

    sync_git(db_a, repo_a, remote_url=str(remote_dir), branch="main", notes_dir=notes_a)
    sync_git(db_b, repo_b, remote_url=str(remote_dir), branch="main", notes_dir=notes_b)
    assert len(db_b.get_all_entries()) == 1
    assert len(db_b.list_ladders()) == 1
    assert len(list(notes_b.glob("*.md"))) == 1

    # Delete on Store A
    time.sleep(0.01)
    assert db_a.delete_entry(entry_id) is True
    assert db_a.delete_ladder(ladder_id) is True

    sync_git(db_a, repo_a, remote_url=str(remote_dir), branch="main", notes_dir=notes_a)
    res_b = sync_git(db_b, repo_b, remote_url=str(remote_dir), branch="main", notes_dir=notes_b)

    assert res_b["tombstones_applied"] >= 3
    assert db_b.get_all_entries() == []
    assert db_b.list_ladders() == []
    assert db_b.list_exposure_steps() == []
    assert list(notes_b.glob("*.md")) == []
    assert list((repo_b / "notes").glob("*.md")) == []

    # Idempotent re-sync on both stores
    again_a = sync_git(db_a, repo_a, remote_url=str(remote_dir), branch="main", notes_dir=notes_a)
    again_b = sync_git(db_b, repo_b, remote_url=str(remote_dir), branch="main", notes_dir=notes_b)
    for res in (again_a, again_b):
        assert res["imported"] == 0
        assert res["updated"] == 0
        assert res["tombstones_applied"] == 0
    assert db_a.get_all_entries() == []
    assert db_b.get_all_entries() == []

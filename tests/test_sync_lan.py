"""Black-box integration tests for LAN peer-to-peer HTTP synchronization."""

from __future__ import annotations

import json
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from leahe.models import (
    ActionItem,
    AntiProcrastinationTask,
    BehavioralExperiment,
    DASAssessment,
    ExposureLadder,
    ExposureStep,
    MoodEntry,
)
from leahe.server import LeaheHttpServer
from leahe.sync_engine import sync_with_lan_peer


def _http_call(
    url: str,
    method: str = "GET",
    body: Optional[Dict[str, Any]] = None,
    headers: Optional[Dict[str, str]] = None,
) -> Tuple[int, Dict[str, Any]]:
    req_headers = {"Accept": "application/json"}
    if headers:
        req_headers.update(headers)
    data = None
    if body is not None:
        req_headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10.0) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        return err.code, (json.loads(raw) if raw else {})


def test_lan_token_enforcement_and_mode_isolation(tmp_path: Path) -> None:
    token = "lan-secret-token-42"
    srv = LeaheHttpServer(
        db_path=tmp_path / "lan_srv.db",
        notes_dir=tmp_path / "notes",
        host="127.0.0.1",
        port=0,
        lan_mode=True,
        lan_token=token,
    )
    with srv:
        # /api/sync/v1/info is accessible without token
        status, info = _http_call(f"{srv.url}/api/sync/v1/info")
        assert status == 200
        assert info["app"] == "leahe"
        assert info["protocol"] == 1
        assert info["auth_required"] is True

        # Non-sync API endpoints are blocked when lan_mode=True
        status_blocked, _ = _http_call(f"{srv.url}/api/entries")
        assert status_blocked == 403

        # Missing or wrong token on sync v1 endpoints -> 401
        for method, path, payload in (
            ("GET", "/api/sync/v1/manifest", None),
            ("POST", "/api/sync/v1/pull", {"keys": []}),
            ("POST", "/api/sync/v1/push", {"records": []}),
        ):
            s_missing, _ = _http_call(f"{srv.url}{path}", method=method, body=payload)
            assert s_missing == 401
            s_wrong, _ = _http_call(
                f"{srv.url}{path}",
                method=method,
                body=payload,
                headers={"X-Leahe-Sync-Token": "wrong-token"},
            )
            assert s_wrong == 401

            s_ok, _ = _http_call(
                f"{srv.url}{path}",
                method=method,
                body=payload,
                headers={"X-Leahe-Sync-Token": token},
            )
            assert s_ok == 200


def test_lan_bidirectional_sync_and_relational_integrity(tmp_path: Path) -> None:
    token = "shared-lan-token-99"
    srv_a = LeaheHttpServer(
        db_path=tmp_path / "a.db",
        notes_dir=tmp_path / "notes_a",
        host="127.0.0.1",
        port=0,
        lan_token=token,
    )
    srv_b = LeaheHttpServer(
        db_path=tmp_path / "b.db",
        notes_dir=tmp_path / "notes_b",
        host="127.0.0.1",
        port=0,
        lan_token=token,
    )

    with srv_a, srv_b:
        # Populate Store A across all entity types
        entry_a = MoodEntry(
            timestamp="2026-12-10T09:00:00",
            entry_type="cbt_record",
            initial_mood=3,
            primary_emotion="Anxious",
            emotion_intensity_initial=80,
            situation="Client demo",
            automatic_thought="Everything will break",
            alternative_thought="We tested the flow thoroughly",
            final_mood=7,
            emotion_intensity_final=25,
            action_plan="Run final checklist",
        )
        eid_a = srv_a.db.save_entry(entry_a)
        extra_action = ActionItem(entry_id=eid_a, action_text="Verify microphone")
        srv_a.db.save_action(extra_action)
        srv_a.db.save_task(AntiProcrastinationTask(task_name="Send slides", predicted_difficulty=60, predicted_pleasure=30))
        srv_a.db.save_das(DASAssessment(scores_json='{"1": 4}', total_score=4, top_vulnerabilities="Perfectionism"))
        srv_a.db.save_experiment(
            BehavioralExperiment(
                title="Share unfinished draft",
                fear_prediction="Teammates will laugh",
                predicted_belief=75,
                experiment_plan="Post in channel",
            )
        )
        lid_a = srv_a.db.save_ladder(ExposureLadder(fear_theme="Cold calls"))
        step_a = ExposureStep(ladder_id=lid_a, step_order=1, description="Dial voicemail", target_suds=30)
        srv_a.db.save_exposure_step(step_a)

        # Populate Store B with its own entry + ladder
        entry_b = MoodEntry(
            timestamp="2026-12-10T11:00:00",
            entry_type="quick",
            initial_mood=8,
            primary_emotion="Calm",
            emotion_intensity_initial=25,
            situation="Evening walk",
        )
        srv_b.db.save_entry(entry_b)
        lid_b = srv_b.db.save_ladder(ExposureLadder(fear_theme="Elevators"))
        srv_b.db.save_exposure_step(ExposureStep(ladder_id=lid_b, step_order=1, description="Ride 2 floors", target_suds=35))

        # Bidirectional sync via sync_with_lan_peer
        res = sync_with_lan_peer(srv_a.db, srv_b.url, token=token)
        assert res["status"] == "synced"
        assert res["pulled"] >= 3
        assert res["pushed"] >= 7

        # Verify both instances converged with relational FKs intact
        assert srv_a.db.count_entries() == 2
        assert srv_b.db.count_entries() == 2

        b_entry_a = srv_b.db.get_entry_by_uuid(entry_a.uuid)
        assert b_entry_a is not None
        b_actions = srv_b.db.list_actions()
        assert len(b_actions) == 2
        assert all(a.entry_uuid == entry_a.uuid and a.entry_id == b_entry_a.id for a in b_actions)

        b_ladders = {l.fear_theme: l for l in srv_b.db.list_ladders()}
        assert set(b_ladders.keys()) == {"Cold calls", "Elevators"}
        cold_ladder = b_ladders["Cold calls"]
        assert len(cold_ladder.steps) == 1
        assert cold_ladder.steps[0].uuid == step_a.uuid
        assert cold_ladder.steps[0].ladder_id == cold_ladder.id

        a_ladders = {l.fear_theme: l for l in srv_a.db.list_ladders()}
        assert set(a_ladders.keys()) == {"Cold calls", "Elevators"}
        assert len(a_ladders["Elevators"].steps) == 1


def test_lan_concurrent_edits_and_deletions_via_http_api(tmp_path: Path) -> None:
    token = "lan-converge-token"
    srv_a = LeaheHttpServer(
        db_path=tmp_path / "a.db",
        notes_dir=tmp_path / "notes_a",
        host="127.0.0.1",
        port=0,
        lan_token=token,
    )
    srv_b = LeaheHttpServer(
        db_path=tmp_path / "b.db",
        notes_dir=tmp_path / "notes_b",
        host="127.0.0.1",
        port=0,
        lan_token=token,
    )

    with srv_a, srv_b:
        e_shared = MoodEntry(
            timestamp="2026-12-10T12:00:00",
            entry_type="quick",
            initial_mood=5,
            primary_emotion="Neutral",
            emotion_intensity_initial=50,
            situation="Shared record",
            notes="Original",
        )
        e_to_delete = MoodEntry(
            timestamp="2026-12-10T12:30:00",
            entry_type="quick",
            initial_mood=4,
            primary_emotion="Tired",
            emotion_intensity_initial=60,
            situation="Delete me",
        )
        eid_shared = srv_a.db.save_entry(e_shared)
        eid_delete = srv_a.db.save_entry(e_to_delete)
        lid = srv_a.db.save_ladder(ExposureLadder(fear_theme="Heights"))
        srv_a.db.save_exposure_step(ExposureStep(ladder_id=lid, step_order=1, description="Step 1", target_suds=30))

        # Initial sync via HTTP /api/sync/lan/sync
        status1, body1 = _http_call(
            f"{srv_a.url}/api/sync/lan/sync",
            method="POST",
            body={"peer_url": srv_b.url, "token": token},
        )
        assert status1 == 200
        assert body1["status"] == "synced"
        assert srv_b.db.count_entries() == 2

        # Concurrent edits + deletions on both instances
        a_shared = srv_a.db.get_entry(eid_shared)
        assert a_shared is not None
        a_shared.notes = "Older edit from A"
        srv_a.db.update_entry(a_shared)

        time.sleep(0.02)

        b_shared = srv_b.db.get_entry_by_uuid(e_shared.uuid)
        assert b_shared is not None
        b_shared.notes = "Newer edit from B"
        b_shared.initial_mood = 9
        srv_b.db.update_entry(b_shared)

        # Delete entry on A, delete ladder on B
        assert srv_a.db.delete_entry(eid_delete) is True
        b_ladders = srv_b.db.list_ladders()
        assert len(b_ladders) == 1 and b_ladders[0].id is not None
        assert srv_b.db.delete_ladder(b_ladders[0].id) is True

        # Trigger sync via Server A's REST endpoint
        status2, body2 = _http_call(
            f"{srv_a.url}/api/sync/lan/sync",
            method="POST",
            body={"peer_url": srv_b.url, "token": token},
        )
        assert status2 == 200
        assert body2["status"] == "synced"

        # Both instances converged
        final_a = srv_a.db.get_entry_by_uuid(e_shared.uuid)
        final_b = srv_b.db.get_entry_by_uuid(e_shared.uuid)
        assert final_a is not None and final_b is not None
        assert final_a.notes == "Newer edit from B"
        assert final_b.notes == "Newer edit from B"
        assert final_a.initial_mood == 9
        assert final_b.initial_mood == 9

        assert srv_a.db.get_entry_by_uuid(e_to_delete.uuid) is None
        assert srv_b.db.get_entry_by_uuid(e_to_delete.uuid) is None
        assert srv_a.db.list_ladders() == []
        assert srv_b.db.list_ladders() == []
        assert srv_a.db.list_exposure_steps() == []
        assert srv_b.db.list_exposure_steps() == []

        # Idempotent re-sync
        status3, body3 = _http_call(
            f"{srv_a.url}/api/sync/lan/sync",
            method="POST",
            body={"peer_url": srv_b.url, "token": token},
        )
        assert status3 == 200
        assert body3["pulled"] == 0
        assert body3["pushed"] == 0

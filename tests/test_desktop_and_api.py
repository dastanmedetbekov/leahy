"""Black-box acceptance tests for REST API, static GUI serving, desktop window, screenshots, and asset parity."""

from __future__ import annotations

import http.client
import json
import os
import subprocess
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

import pytest

from leahe.desktop_app import capture_gui_screenshots, launch_desktop_gui
from leahe.server import DEFAULT_DIST_DIR, LeaheHttpServer


def _api(
    base_url: str,
    path: str,
    method: str = "GET",
    body: Optional[Dict[str, Any]] = None,
) -> Tuple[int, Any]:
    headers = {"Accept": "application/json"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(f"{base_url}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10.0) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw) if raw else {}
        except Exception:
            parsed = {"raw": raw}
        return err.code, parsed


def test_all_rest_api_endpoints_and_static_serving(tmp_path: Path) -> None:
    notes_dir = tmp_path / "notes"
    ext_sync_dir = tmp_path / "ext_sync"
    git_repo_dir = tmp_path / "git_repo"
    git_remote_dir = tmp_path / "git_remote.git"
    subprocess.run(["git", "init", "--bare", str(git_remote_dir)], check=True, capture_output=True)

    srv = LeaheHttpServer(
        db_path=tmp_path / "api_test.db",
        notes_dir=notes_dir,
        host="127.0.0.1",
        port=0,
    )
    with srv:
        # 1. Status & empty stats
        st, data = _api(srv.url, "/api/status")
        assert st == 200
        assert data["status"] == "ok"
        assert data["app"] == "Leahe"
        assert data["device_id"]

        st, stats0 = _api(srv.url, "/api/stats")
        assert st == 200
        assert stats0["total_entries"] == 0

        # 2. Catalogs
        for ep in ("/api/distortions", "/api/methods", "/api/das/questions"):
            s, items = _api(srv.url, ep)
            assert s == 200 and isinstance(items, list) and len(items) > 0
        s, emotions = _api(srv.url, "/api/emotions")
        assert s == 200 and "categories" in emotions and "map" in emotions

        # 3. Entries CRUD + PUT + DELETE
        st, created_entry = _api(
            srv.url,
            "/api/entries",
            method="POST",
            body={
                "entry_type": "cbt_record",
                "initial_mood": 3,
                "primary_emotion": "Anxious",
                "emotion_intensity_initial": 80,
                "situation": "API Test Trigger",
                "automatic_thought": "Nothing works",
                "belief_initial": 85,
                "distortions": ["All-or-Nothing Thinking"],
                "evidence_for": "One failed script",
                "evidence_against": "Tests usually pass",
                "alternative_thought": "A single bug can be isolated and fixed step by step.",
                "belief_final": 85,
                "final_mood": 7,
                "emotion_intensity_final": 25,
                "action_plan": "Run unit suite",
                "tags": ["qa", "api"],
            },
        )
        assert st == 201
        entry_id = created_entry["id"]

        st, fetched = _api(srv.url, f"/api/entries/{entry_id}")
        assert st == 200 and fetched["situation"] == "API Test Trigger"

        st, updated = _api(
            srv.url,
            f"/api/entries/{entry_id}",
            method="PUT",
            body={"final_mood": 8, "notes": "Updated via PUT"},
        )
        assert st == 200 and updated["final_mood"] == 8 and updated["notes"] == "Updated via PUT"

        st, listed = _api(srv.url, "/api/entries?entry_type=cbt_record&tag=qa&q=Trigger")
        assert st == 200 and listed["total"] == 1 and len(listed["entries"]) == 1

        # 4. Thought evaluation & clinical verify
        st, eval_res = _api(
            srv.url,
            "/api/evaluate-thought",
            method="POST",
            body={
                "automatic_thought": "I always fail",
                "alternative_thought": "Evidence shows I succeed often when I plan carefully.",
                "belief_initial": 90,
                "belief_final": 85,
                "distortions": ["Overgeneralization"],
            },
        )
        assert st == 200 and "overall_score" in eval_res and "rating" in eval_res

        st, verify_res = _api(srv.url, "/api/verify")
        assert st == 200 and verify_res["total_entries"] == 1

        # 5. DAS
        st, das_created = _api(
            srv.url,
            "/api/das",
            method="POST",
            body={"scores": {"1": 4, "2": 3, "3": 5}, "notes": "DAS API check"},
        )
        assert st == 201 and das_created["id"] > 0
        st, das_list = _api(srv.url, "/api/das")
        assert st == 200 and len(das_list) == 1

        # 6. Behavioral Experiments
        st, exp_created = _api(
            srv.url,
            "/api/experiments",
            method="POST",
            body={
                "title": "Send proposal",
                "fear_prediction": "Immediate rejection",
                "predicted_belief": 80,
                "experiment_plan": "Email client",
            },
        )
        assert st == 201
        exp_id = exp_created["id"]
        st, exp_done = _api(
            srv.url,
            f"/api/experiments/{exp_id}/complete",
            method="POST",
            body={
                "actual_outcome": "Client asked good questions",
                "actual_severity": 10,
                "fear_realized": False,
                "conclusion": "Worst case did not happen",
            },
        )
        assert st == 200 and exp_done["status"] == "completed"
        st, exp_list = _api(srv.url, "/api/experiments")
        assert st == 200 and len(exp_list) == 1 and exp_list[0]["is_completed"] is True

        # 7. Anti-Procrastination Tasks
        st, task_created = _api(
            srv.url,
            "/api/tasks",
            method="POST",
            body={"task_name": "Write docs", "predicted_difficulty": 80, "predicted_pleasure": 20},
        )
        assert st == 201
        task_id = task_created["id"]
        st, task_done = _api(
            srv.url,
            f"/api/tasks/{task_id}/complete",
            method="POST",
            body={"actual_difficulty": 30, "actual_pleasure": 75},
        )
        assert st == 200 and task_done["status"] == "completed"
        st, task_list = _api(srv.url, "/api/tasks")
        assert st == 200 and len(task_list) == 1 and task_list[0]["status"] == "completed"

        # 8. Ladders + build + step + practice
        st, built_ladder = _api(
            srv.url,
            "/api/ladders/build",
            method="POST",
            body={
                "fear_theme": "Phone Calls",
                "steps": [
                    {"description": "Call automated info line", "target_suds": 20},
                    {"description": "Call cafe for hours", "target_suds": 40},
                ],
            },
        )
        assert st == 201 and built_ladder["steps_count"] == 2
        ladder_id = built_ladder["id"]

        st, added_step = _api(
            srv.url,
            f"/api/ladders/{ladder_id}/steps",
            method="POST",
            body={"description": "Call colleague", "target_suds": 60},
        )
        assert st == 201
        step_id = added_step["id"]

        st, practiced = _api(
            srv.url,
            f"/api/exposure-steps/{step_id}/practice",
            method="POST",
            body={"pre_suds": 55, "post_suds": 20, "mastered": True, "notes": "Went well"},
        )
        assert st == 200 and practiced["is_mastered"] is True

        st, ladders = _api(srv.url, "/api/ladders")
        assert st == 200 and len(ladders) == 1 and len(ladders[0]["steps"]) == 3

        # 9. Actions
        st, action_created = _api(
            srv.url,
            "/api/actions",
            method="POST",
            body={"entry_id": entry_id, "action_text": "Manual action"},
        )
        assert st == 201
        action_id = action_created["id"]
        st, toggled = _api(srv.url, f"/api/actions/{action_id}/toggle", method="POST", body={"done": True})
        assert st == 200 and toggled["is_done"] is True
        st, actions_done = _api(srv.url, "/api/actions?is_done=true")
        assert st == 200 and any(a["id"] == action_id for a in actions_done)

        # 10. Stats populated
        st, stats1 = _api(srv.url, "/api/stats")
        assert st == 200 and stats1["total_entries"] == 1 and stats1["exposure_stats"]["total_ladders"] == 1

        # 11. Notes CRUD + path validation
        st, note_saved = _api(
            srv.url,
            "/api/notes",
            method="POST",
            body={"title": "API Note", "mood": 7, "emotion": "Calm", "content": "Note body", "tags": ["journal"]},
        )
        assert st == 201
        fname = note_saved["filename"]
        st, notes_list = _api(srv.url, "/api/notes")
        assert st == 200 and any(n["filename"] == fname for n in notes_list["notes"])
        st, note_detail = _api(srv.url, f"/api/notes/{fname}")
        assert st == 200 and "Note body" in note_detail["content"]
        st, note_put = _api(
            srv.url,
            f"/api/notes/{fname}",
            method="PUT",
            body={"content": note_detail["content"] + "\nAppended line.\n"},
        )
        assert st == 200
        st_bad_note, _ = _api(srv.url, "/api/notes/..%2Fevil.md")
        assert st_bad_note in (400, 403)
        st, note_del = _api(srv.url, f"/api/notes/{fname}", method="DELETE")
        assert st == 200 and note_del["status"] == "deleted"

        # 12. Backup & Restore
        st, backup_payload = _api(srv.url, "/api/backup")
        assert st == 200 and len(backup_payload["entries"]) == 1

        # 13. Demo seed & soft-delete clear
        st, cleared = _api(srv.url, "/api/demo/clear", method="POST", body={})
        assert st == 200 and cleared["tombstones_created"] >= 1
        assert srv.db.count_entries() == 0
        # Verify tombstones exist in manifest (soft delete, not hard delete)
        assert len(srv.db.get_sync_manifest()) >= 1

        st, seeded = _api(srv.url, "/api/demo/seed", method="POST", body={})
        assert st == 200 and seeded["counts"]["entries"] >= 6

        st, restored = _api(srv.url, "/api/restore", method="POST", body=backup_payload)
        assert st == 200 and restored["stats"]["entries"] == 1

        # 14. Deletes on individual resources
        assert _api(srv.url, f"/api/actions/{action_id}", method="DELETE")[0] == 200
        assert _api(srv.url, f"/api/tasks/{task_id}", method="DELETE")[0] == 200
        assert _api(srv.url, f"/api/experiments/{exp_id}", method="DELETE")[0] == 200
        assert _api(srv.url, f"/api/exposure-steps/{step_id}", method="DELETE")[0] == 200
        assert _api(srv.url, f"/api/ladders/{ladder_id}", method="DELETE")[0] == 200
        assert _api(srv.url, f"/api/entries/{entry_id}", method="DELETE")[0] == 200

        # 15. Sync config (redacted tokens) + external/git/notes/lan sync endpoints
        st, cfg_saved = _api(
            srv.url,
            "/api/sync/config",
            method="PUT",
            body={
                "device_name": "qa-box",
                "git": {
                    "repo_dir": str(git_repo_dir),
                    "remote_url": str(git_remote_dir),
                    "branch": "main",
                    "token": "ghp_secret_123",
                },
                "external": {"sync_dir": str(ext_sync_dir)},
                "lan": {"port": 0, "token": "lan_secret_123", "peers": ["http://127.0.0.1:14201"]},
            },
        )
        assert st == 200
        assert cfg_saved["device_name"] == "qa-box"
        assert cfg_saved["git"]["has_token"] is True
        assert "token" not in cfg_saved["git"]
        assert cfg_saved["lan"]["has_token"] is True
        assert "token" not in cfg_saved["lan"]

        st, sync_status = _api(srv.url, "/api/sync/status")
        assert st == 200 and "lan_server" in sync_status
        st, sync_cfg = _api(srv.url, "/api/sync/config")
        assert st == 200 and sync_cfg["git"]["has_token"] is True

        assert _api(srv.url, "/api/sync", method="POST", body={})[0] == 200
        assert _api(srv.url, "/api/sync/external", method="POST", body={})[0] == 200
        assert _api(srv.url, "/api/sync/git", method="POST", body={})[0] == 200

        # LAN server toggle + status + peers
        st, lan_on = _api(
            srv.url,
            "/api/sync/lan/server",
            method="POST",
            body={"enabled": True, "port": 0, "token": "lan_secret_123"},
        )
        assert st == 200 and lan_on["running"] is True
        st, lan_st = _api(srv.url, "/api/sync/lan/status")
        assert st == 200 and lan_st["running"] is True
        st, lan_peers = _api(srv.url, "/api/sync/lan/peers")
        assert st == 200 and "peers" in lan_peers
        st, lan_off = _api(
            srv.url,
            "/api/sync/lan/server",
            method="POST",
            body={"enabled": False},
        )
        assert st == 200 and lan_off["running"] is False

        # 16. Static serving of gui/dist + path traversal protection
        assert (DEFAULT_DIST_DIR / "index.html").is_file()
        with urllib.request.urlopen(f"{srv.url}/", timeout=5.0) as resp:
            assert resp.status == 200
            html = resp.read().decode("utf-8")
            assert "<div id=\"root\"" in html or "Leahe" in html

        conn = http.client.HTTPConnection("127.0.0.1", srv.port, timeout=5.0)
        try:
            conn.request("GET", "/../pyproject.toml")
            trav_resp = conn.getresponse()
            trav_body = trav_resp.read().decode("utf-8", errors="replace")
            assert trav_resp.status == 403
            assert "[project]" not in trav_body

            conn.request("GET", "/%2e%2e/pyproject.toml")
            trav_resp2 = conn.getresponse()
            trav_body2 = trav_resp2.read().decode("utf-8", errors="replace")
            assert trav_resp2.status in (403, 404)
            assert "[project]" not in trav_body2
        finally:
            conn.close()


def test_desktop_window_smoke_launch_no_external_browser(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    monkeypatch.setenv("QTWEBENGINE_CHROMIUM_FLAGS", "--no-sandbox")
    monkeypatch.delenv("LEAHE_GUI_BACKEND", raising=False)

    def _forbid_browser(*_args: Any, **_kwargs: Any) -> bool:
        raise AssertionError("Standalone desktop GUI must never invoke an external web browser")

    monkeypatch.setattr(webbrowser, "open", _forbid_browser)
    monkeypatch.setattr(webbrowser, "open_new", _forbid_browser)
    monkeypatch.setattr(webbrowser, "open_new_tab", _forbid_browser)

    rc = launch_desktop_gui(
        db_path=tmp_path / "desktop_smoke.db",
        notes_dir=tmp_path / "notes",
        port=0,
        width=1280,
        height=820,
        auto_close_ms=800,
    )
    assert rc == 0


def test_capture_gui_screenshots_desktop_and_mobile_no_overflow(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("QT_QPA_PLATFORM", "offscreen")
    monkeypatch.setenv("QTWEBENGINE_CHROMIUM_FLAGS", "--no-sandbox")

    screens_dir = Path("/tmp/leahe_screenshots")
    if screens_dir.exists():
        for old_png in screens_dir.glob("*.png"):
            old_png.unlink()

    report = capture_gui_screenshots(screens_dir)
    assert report["status"] == "ok"
    assert report["console_errors"] == []

    expected_files = {
        "journal.png",
        "studios_5step.png",
        "behavioral_ladders.png",
        "stats.png",
        "sos_breathing.png",
        "sync_center.png",
        "mobile_journal.png",
        "mobile_more_sheet.png",
        "mobile_5step.png",
        "mobile_stats.png",
        "mobile_sync.png",
        "mobile_360_journal.png",
    }

    shots = report["screenshots"]
    produced_names = {Path(item["file"]).name for item in shots}
    assert expected_files.issubset(produced_names)

    for item in shots:
        assert item["overflow"] is False, f"Overflow detected in {item}"
        png_path = Path(item["file"])
        assert png_path.is_file()
        raw = png_path.read_bytes()
        assert len(raw) > 2048
        assert raw[:8] == b"\x89PNG\r\n\x1a\n"


def test_android_assets_www_parity_with_gui_dist() -> None:
    project_root = Path(__file__).resolve().parent.parent
    dist_dir = project_root / "gui" / "dist"
    android_www = project_root / "android" / "app" / "src" / "main" / "assets" / "www"
    if not android_www.exists():
        pytest.skip("android/app/src/main/assets/www/ not present yet")

    dist_files = {
        p.relative_to(dist_dir).as_posix(): p.read_bytes()
        for p in sorted(dist_dir.rglob("*"))
        if p.is_file()
    }
    android_files = {
        p.relative_to(android_www).as_posix(): p.read_bytes()
        for p in sorted(android_www.rglob("*"))
        if p.is_file()
    }
    assert set(dist_files.keys()) == set(android_files.keys())
    for rel, content in dist_files.items():
        assert android_files[rel] == content, f"Asset mismatch for {rel}"

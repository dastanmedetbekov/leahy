"""Release v1.0.5 regression and parity verification tests.

Strictly emoji-free.
"""

from __future__ import annotations

import http.client
import json
import re
import subprocess
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from click.testing import CliRunner

import leahe
from leahe.cli import main as cli_main
from leahe.database import Database
from leahe.models import MoodEntry
from leahe.server import LeaheHttpServer, MAX_REQUEST_BODY_BYTES
from leahe.stats import calculate_summary_stats
from leahe.sync_engine import _sanitize_git_error, sync_git

PROJECT_ROOT = Path(__file__).resolve().parent.parent


def _api(
    base_url: str,
    path: str,
    method: str = "GET",
    body: Optional[Dict[str, Any]] = None,
) -> Tuple[int, Any, Dict[str, str]]:
    headers = {"Accept": "application/json"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(f"{base_url}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=10.0) as resp:
            raw = resp.read().decode("utf-8")
            ctype = resp.headers.get("Content-Type", "")
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            parsed = json.loads(raw) if ("json" in ctype and raw) else raw
            return resp.status, parsed, resp_headers
    except urllib.error.HTTPError as err:
        raw = err.read().decode("utf-8", errors="replace")
        resp_headers = {k.lower(): v for k, v in err.headers.items()}
        try:
            parsed = json.loads(raw) if raw else {}
        except Exception:
            parsed = {"raw": raw}
        return err.code, parsed, resp_headers


def test_version_105_package_status_and_cli(tmp_path: Path) -> None:
    assert leahe.__version__ == "1.0.5"

    runner = CliRunner()
    res = runner.invoke(cli_main, ["--version"])
    assert res.exit_code == 0
    assert "1.0.5" in res.output

    srv = LeaheHttpServer(db_path=tmp_path / "ver.db", notes_dir=tmp_path / "notes", host="127.0.0.1", port=0)
    with srv:
        st, data, _ = _api(srv.url, "/api/status")
        assert st == 200
        assert data["version"] == "1.0.5"


def test_distortion_normalization_stats_and_filtering(tmp_path: Path) -> None:
    srv = LeaheHttpServer(db_path=tmp_path / "dist.db", notes_dir=tmp_path / "notes", host="127.0.0.1", port=0)
    with srv:
        st1, _, _ = _api(
            srv.url,
            "/api/entries",
            method="POST",
            body={
                "entry_type": "cbt_record",
                "initial_mood": 4,
                "final_mood": 7,
                "primary_emotion": "Anxious",
                "situation": "Entry by code",
                "automatic_thought": "All bad",
                "distortions": ["all_or_nothing"],
            },
        )
        st2, _, _ = _api(
            srv.url,
            "/api/entries",
            method="POST",
            body={
                "entry_type": "cbt_record",
                "initial_mood": 3,
                "final_mood": 6,
                "primary_emotion": "Self-critical",
                "situation": "Entry by display name",
                "automatic_thought": "Total failure",
                "distortions": ["All-or-Nothing Thinking"],
            },
        )
        assert st1 == 201 and st2 == 201

        st_stats, stats, _ = _api(srv.url, "/api/stats")
        assert st_stats == 200
        assert len(stats["distortions"]) == 1
        assert stats["distortions"][0]["code"] == "all_or_nothing"
        assert stats["distortions"][0]["count"] == 2

        st_f1, f1, _ = _api(srv.url, "/api/entries?distortion=all_or_nothing")
        assert st_f1 == 200 and f1["total"] == 2

        q_name = urllib.parse.quote("All-or-Nothing Thinking")
        st_f2, f2, _ = _api(srv.url, f"/api/entries?distortion={q_name}")
        assert st_f2 == 200 and f2["total"] == 2


def test_das_vulnerability_scale_uses_7_per_question(tmp_path: Path) -> None:
    srv = LeaheHttpServer(db_path=tmp_path / "das.db", notes_dir=tmp_path / "notes", host="127.0.0.1", port=0)
    with srv:
        # Questions 1 and 8 are both Perfectionism (max 14 on a 1-7 scale)
        st, created, _ = _api(
            srv.url,
            "/api/das",
            method="POST",
            body={"scores": {"1": 6, "8": 7}},
        )
        assert st == 201 and created["id"] > 0

        st_list, items, _ = _api(srv.url, "/api/das")
        assert st_list == 200 and len(items) == 1
        assert "Perfectionism (Score: 13/14)" in items[0]["top_vulnerabilities"]
        assert "/10)" not in items[0]["top_vulnerabilities"]


def test_markdown_export_endpoint(tmp_path: Path) -> None:
    srv = LeaheHttpServer(db_path=tmp_path / "md.db", notes_dir=tmp_path / "notes", host="127.0.0.1", port=0)
    with srv:
        _api(
            srv.url,
            "/api/entries",
            method="POST",
            body={
                "entry_type": "cbt_record",
                "initial_mood": 4,
                "final_mood": 8,
                "primary_emotion": "Anxious",
                "situation": "Export Test Meeting",
                "automatic_thought": "It will go poorly",
                "distortions": ["all_or_nothing"],
                "alternative_thought": "I prepared notes and can answer calmly.",
            },
        )
        st, md, headers = _api(srv.url, "/api/export/markdown")
        assert st == 200
        assert "text/markdown" in headers.get("content-type", "")
        assert "attachment" in headers.get("content-disposition", "")
        assert "Export Test Meeting" in md
        assert "All-or-Nothing Thinking" in md


def test_sanitize_git_error_and_askpass_single_quote_token(tmp_path: Path) -> None:
    secret = "ghp_super'secret\"token123"
    raw = f"fatal: https://alice:{secret}@github.com/u/r.git failed with {secret}"
    sanitized = _sanitize_git_error(raw, [secret])
    assert secret not in sanitized
    assert "alice:" not in sanitized
    assert "***" in sanitized

    remote_dir = tmp_path / "remote.git"
    subprocess.run(["git", "init", "--bare", "-b", "main", str(remote_dir)], check=True, capture_output=True)
    db = Database(tmp_path / "git.db", notes_dir=tmp_path / "notes")
    repo_dir = tmp_path / "repo"

    res = sync_git(
        db,
        repo_dir,
        remote_url=str(remote_dir),
        branch="main",
        username="user'name",
        token=secret,
    )
    assert res["status"] == "synced"
    assert res["pushed"] is True


def test_oversized_request_body_returns_413(tmp_path: Path) -> None:
    srv = LeaheHttpServer(db_path=tmp_path / "big.db", notes_dir=tmp_path / "notes", host="127.0.0.1", port=0)
    with srv:
        conn = http.client.HTTPConnection("127.0.0.1", srv.port, timeout=5.0)
        try:
            conn.putrequest("POST", "/api/entries")
            conn.putheader("Content-Type", "application/json")
            conn.putheader("Content-Length", str(MAX_REQUEST_BODY_BYTES + 1024))
            conn.endheaders()
            resp = conn.getresponse()
            body = json.loads(resp.read().decode("utf-8"))
            assert resp.status == 413
            assert "too large" in body.get("error", "").lower()
        finally:
            conn.close()


def test_put_quick_entry_preserves_none_final_mood(tmp_path: Path) -> None:
    srv = LeaheHttpServer(db_path=tmp_path / "quick.db", notes_dir=tmp_path / "notes", host="127.0.0.1", port=0)
    with srv:
        st, created, _ = _api(
            srv.url,
            "/api/entries",
            method="POST",
            body={
                "entry_type": "quick",
                "initial_mood": 6,
                "primary_emotion": "Calm",
                "situation": "Initial quick note",
            },
        )
        assert st == 201 and created["final_mood"] is None

        st_put, updated, _ = _api(
            srv.url,
            f"/api/entries/{created['id']}",
            method="PUT",
            body={"situation": "Edited quick note"},
        )
        assert st_put == 200
        assert updated["situation"] == "Edited quick note"
        assert updated["final_mood"] is None


def test_no_checkbox_uses_range_css_class() -> None:
    jsx_files = sorted((PROJECT_ROOT / "gui" / "src").rglob("*.jsx"))
    input_pattern = re.compile(r"<input\b[^>]*type=[\"']checkbox[\"'][^>]*>", re.DOTALL)
    for path in jsx_files:
        text = path.read_text(encoding="utf-8")
        for match in input_pattern.finditer(text):
            tag = match.group(0)
            assert "leahe-range-" not in tag, f"Checkbox uses range slider class in {path}: {tag}"


def test_mixed_timezone_timestamps_and_tag_distortion_stats() -> None:
    e_naive = MoodEntry(
        timestamp="2026-12-21T09:00:00",
        initial_mood=4,
        final_mood=7,
        primary_emotion="Anxious",
        situation="Naive timestamp entry",
        distortions=["All-or-Nothing Thinking"],
        tags=["work"],
    )
    e_utc = MoodEntry(
        timestamp="2026-12-22T12:00:00Z",
        initial_mood=6,
        final_mood=8,
        primary_emotion="Calm",
        situation="UTC timestamp entry",
        distortions=["all_or_nothing"],
        tags=["work"],
    )
    stats = calculate_summary_stats([e_naive, e_utc])
    assert len(stats["days"]) >= 1
    assert any(d["day"] == "Monday" for d in stats["days"])
    assert len(stats["tags"]) == 1
    assert stats["tags"][0]["tag"] == "work"
    assert stats["tags"][0]["top_distortion"] == "All-or-Nothing Thinking"


def test_cors_allows_loopback_and_blocks_external_origin(tmp_path: Path) -> None:
    srv = LeaheHttpServer(db_path=tmp_path / "cors.db", notes_dir=tmp_path / "notes", host="127.0.0.1", port=0)
    with srv:
        req_local = urllib.request.Request(
            f"{srv.url}/api/status",
            headers={"Origin": "http://localhost:1420"},
        )
        with urllib.request.urlopen(req_local, timeout=10.0) as resp:
            assert resp.status == 200
            assert resp.headers.get("Access-Control-Allow-Origin") == "http://localhost:1420"
            assert resp.headers.get("Vary") == "Origin"

        req_ext = urllib.request.Request(
            f"{srv.url}/api/status",
            headers={"Origin": "https://evil.example"},
        )
        with urllib.request.urlopen(req_ext, timeout=10.0) as resp:
            assert resp.status == 200
            assert resp.headers.get("Access-Control-Allow-Origin") is None

"""Embedded ThreadingHTTPServer REST API and LAN sync server for Leahe.

Strictly ASCII/Unicode text without emojis.
"""

from __future__ import annotations

import inspect
import json
import mimetypes
import socket
import threading
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import parse_qs, unquote, urlparse
import yaml

from . import __version__ as APP_VERSION
from .burns_methods import BURNS_METHODS
from .cbt_data import COGNITIVE_DISTORTIONS, STANDARD_EMOTIONS
from .das import DAS_QUESTIONS
from .database import Database
from .demo_data import clear_all_clinical_data, seed_clinical_demo_data
from .export import render_entries_markdown
from .ladder_builder import build_exposure_ladder
from .models import (
    ActionItem,
    AntiProcrastinationTask,
    BehavioralExperiment,
    DASAssessment,
    ExposureLadder,
    ExposureStep,
    MoodEntry,
    utc_now_iso,
)
from .notes import (
    ensure_notes_dir,
    entry_to_markdown,
    get_default_notes_dir,
    get_note_filename,
    list_note_files,
    markdown_to_entry,
    parse_markdown_with_frontmatter,
    save_note_file,
    sync_notes_with_db,
    write_text_atomic,
)
from .quality_check import evaluate_rational_response
from .stats import calculate_experiment_stats, calculate_summary_stats

DEFAULT_DIST_DIR = Path(__file__).resolve().parent.parent.parent / "gui" / "dist"
MAX_REQUEST_BODY_BYTES = 25 * 1024 * 1024


class _PayloadTooLargeError(Exception):
    pass

# Register common modern frontend MIME types explicitly.
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("application/json", ".json")
mimetypes.add_type("font/woff", ".woff")
mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("image/png", ".png")


def _safe_int(value: Any, default: Optional[int] = None) -> Optional[int]:
    if value is None or value == "":
        return default
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _safe_bool(value: Any, default: Optional[bool] = None) -> Optional[bool]:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        low = value.strip().lower()
        if low in ("1", "true", "yes", "on"):
            return True
        if low in ("0", "false", "no", "off"):
            return False
    return default


def _parse_str_list(value: Any) -> List[str]:
    if value is None:
        return []
    if isinstance(value, list):
        return [str(x).strip() for x in value if str(x).strip()]
    if isinstance(value, str):
        return [x.strip() for x in value.split(",") if x.strip()]
    return []


def _entry_to_dict(entry: MoodEntry) -> Dict[str, Any]:
    return {
        "id": entry.id,
        "uuid": getattr(entry, "uuid", None),
        "timestamp": entry.timestamp,
        "updated_at": getattr(entry, "updated_at", None),
        "device_id": getattr(entry, "device_id", None),
        "entry_type": entry.entry_type,
        "initial_mood": entry.initial_mood,
        "primary_emotion": entry.primary_emotion,
        "emotion_intensity_initial": entry.emotion_intensity_initial,
        "energy_level": entry.energy_level,
        "situation": entry.situation,
        "automatic_thought": entry.automatic_thought,
        "belief_initial": entry.belief_initial,
        "distortions": list(entry.distortions or []),
        "evidence_for": entry.evidence_for,
        "evidence_against": entry.evidence_against,
        "alternative_thought": entry.alternative_thought,
        "belief_final": entry.belief_final,
        "final_mood": entry.final_mood,
        "emotion_intensity_final": entry.emotion_intensity_final,
        "action_plan": entry.action_plan,
        "technique_used": entry.technique_used,
        "technique_details": entry.technique_details,
        "tags": list(entry.tags or []),
        "notes": entry.notes,
        "is_cbt": entry.is_cbt,
        "mood_delta": entry.mood_delta,
        "intensity_delta": entry.intensity_delta,
    }


def _action_to_dict(action: ActionItem) -> Dict[str, Any]:
    return {
        "id": action.id,
        "uuid": getattr(action, "uuid", None),
        "entry_id": action.entry_id,
        "created_at": action.created_at,
        "updated_at": getattr(action, "updated_at", None),
        "action_text": action.action_text,
        "is_done": bool(action.is_done),
        "completed_at": action.completed_at,
    }


def _task_to_dict(task: AntiProcrastinationTask) -> Dict[str, Any]:
    return {
        "id": task.id,
        "uuid": getattr(task, "uuid", None),
        "created_at": task.created_at,
        "updated_at": getattr(task, "updated_at", None),
        "task_name": task.task_name,
        "predicted_difficulty": task.predicted_difficulty,
        "predicted_pleasure": task.predicted_pleasure,
        "actual_difficulty": task.actual_difficulty,
        "actual_pleasure": task.actual_pleasure,
        "status": task.status,
        "completed_at": task.completed_at,
        "notes": task.notes,
        "difficulty_delta": task.difficulty_delta,
        "pleasure_delta": task.pleasure_delta,
    }


def _experiment_to_dict(exp: BehavioralExperiment) -> Dict[str, Any]:
    return {
        "id": exp.id,
        "uuid": getattr(exp, "uuid", None),
        "created_at": exp.created_at,
        "updated_at": getattr(exp, "updated_at", None),
        "title": exp.title,
        "fear_prediction": exp.fear_prediction,
        "predicted_belief": exp.predicted_belief,
        "experiment_plan": exp.experiment_plan,
        "actual_outcome": exp.actual_outcome,
        "actual_severity": exp.actual_severity,
        "fear_realized": exp.fear_realized,
        "conclusion": exp.conclusion,
        "status": exp.status,
        "completed_at": exp.completed_at,
        "notes": exp.notes,
        "is_completed": exp.is_completed,
        "fear_prediction_error": exp.fear_prediction_error,
    }


def _step_to_dict(step: ExposureStep) -> Dict[str, Any]:
    return {
        "id": step.id,
        "uuid": getattr(step, "uuid", None),
        "ladder_id": step.ladder_id,
        "step_order": step.step_order,
        "description": step.description,
        "target_suds": step.target_suds,
        "repetitions_done": step.repetitions_done,
        "last_pre_suds": step.last_pre_suds,
        "last_post_suds": step.last_post_suds,
        "status": step.status,
        "completed_at": step.completed_at,
        "notes": step.notes,
        "is_mastered": step.is_mastered,
        "suds_relief": step.suds_relief,
    }


def _ladder_to_dict(ladder: ExposureLadder) -> Dict[str, Any]:
    return {
        "id": ladder.id,
        "uuid": getattr(ladder, "uuid", None),
        "created_at": ladder.created_at,
        "updated_at": getattr(ladder, "updated_at", None),
        "fear_theme": ladder.fear_theme,
        "notes": ladder.notes,
        "steps": [_step_to_dict(s) for s in (ladder.steps or [])],
    }


def _das_to_dict(item: DASAssessment) -> Dict[str, Any]:
    try:
        scores = json.loads(item.scores_json or "{}")
    except Exception:
        scores = {}
    return {
        "id": item.id,
        "uuid": getattr(item, "uuid", None),
        "timestamp": item.timestamp,
        "updated_at": getattr(item, "updated_at", None),
        "scores": scores,
        "total_score": item.total_score,
        "top_vulnerabilities": item.top_vulnerabilities,
        "notes": item.notes,
    }


def _compute_das_vulnerabilities(scores: Dict[str, Any]) -> str:
    domain_totals: Dict[str, int] = {}
    domain_max: Dict[str, int] = {}
    for q in DAS_QUESTIONS:
        raw_val = scores.get(str(q.id), scores.get(q.id))
        if raw_val is None:
            continue
        val = _safe_int(raw_val, 0) or 0
        domain_totals[q.domain] = domain_totals.get(q.domain, 0) + val
        domain_max[q.domain] = domain_max.get(q.domain, 0) + 7
    ranked = sorted(
        domain_totals.items(),
        key=lambda kv: (kv[1] / max(1, domain_max[kv[0]]), kv[1]),
        reverse=True,
    )
    top = [f"{dom} (Score: {sc}/{domain_max[dom]})" for dom, sc in ranked[:2] if sc > 0]
    return ", ".join(top)


def _load_sync_engine():
    from . import sync_engine
    return sync_engine


def _get_device_id(db: Database) -> str:
    try:
        se = _load_sync_engine()
        return se.get_or_create_device_id(db)
    except Exception:
        return "linux-local"


def _get_device_name(db: Database) -> str:
    try:
        se = _load_sync_engine()
        cfg = se.get_sync_config(db)
        if cfg.get("device_name"):
            return str(cfg["device_name"])
    except Exception:
        pass
    return socket.gethostname() or "Leahe Linux"


def _redact_sync_config(cfg: Dict[str, Any], device_id: str, device_name: str) -> Dict[str, Any]:
    git_cfg = dict(cfg.get("git") or {})
    ext_cfg = dict(cfg.get("external") or {})
    lan_cfg = dict(cfg.get("lan") or {})
    last_sync = dict(cfg.get("last_sync") or {})
    return {
        "device_id": cfg.get("device_id") or device_id,
        "device_name": cfg.get("device_name") or device_name,
        "git": {
            "repo_dir": git_cfg.get("repo_dir") or "",
            "remote_url": git_cfg.get("remote_url") or "",
            "branch": git_cfg.get("branch") or "main",
            "username": git_cfg.get("username") or "",
            "author_name": git_cfg.get("author_name") or "",
            "author_email": git_cfg.get("author_email") or "",
            "has_token": bool(git_cfg.get("token") or git_cfg.get("has_token")),
        },
        "external": {
            "sync_dir": ext_cfg.get("sync_dir") or "",
            "saf_uri": ext_cfg.get("saf_uri") or "",
        },
        "lan": {
            "enabled": bool(lan_cfg.get("enabled", False)),
            "port": _safe_int(lan_cfg.get("port"), 14201) or 14201,
            "has_token": bool(lan_cfg.get("token") or lan_cfg.get("has_token")),
            "peers": list(lan_cfg.get("peers") or []),
        },
        "last_sync": {
            "git": last_sync.get("git"),
            "external": last_sync.get("external"),
            "lan": last_sync.get("lan"),
        },
    }


def _call_with_supported_kwargs(fn, *args, **kwargs):
    sig = inspect.signature(fn)
    params = sig.parameters
    if any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params.values()):
        return fn(*args, **kwargs)
    filtered = {k: v for k, v in kwargs.items() if k in params}
    return fn(*args, **filtered)


_STRUCTURED_NOTE_KEYS = (
    "parsed",
    "title",
    "situation",
    "initial_mood",
    "final_mood",
    "primary_emotion",
    "emotion_intensity_initial",
    "emotion_intensity_final",
    "energy_level",
    "automatic_thought",
    "belief_initial",
    "distortions",
    "evidence_for",
    "evidence_against",
    "alternative_thought",
    "belief_final",
    "action_plan",
    "technique_used",
    "tags",
    "notes",
    "entry_type",
    "type",
)


def _extract_markdown_section(body_md: str, headers: Tuple[str, ...]) -> Optional[str]:
    capture = False
    collected: List[str] = []
    for line in body_md.splitlines():
        if line.startswith("#"):
            if capture:
                break
            low = line.lstrip("#").strip().lower()
            if any(h in low for h in headers):
                capture = True
            continue
        if capture:
            collected.append(line)
    text = "\n".join(collected).strip()
    return text or None


def _replace_or_remove_markdown_section(
    body_md: str,
    match_headers: Tuple[str, ...],
    heading_title: str,
    new_text: Optional[str],
) -> str:
    lines = body_md.splitlines()
    out: List[str] = []
    skipping = False
    replaced = False

    for line in lines:
        if line.startswith("# ") or line.startswith("## "):
            if line.startswith("## "):
                low = line.lstrip("#").strip().lower()
                if any(h in low for h in match_headers):
                    skipping = True
                    if not replaced and new_text:
                        while out and out[-1] == "":
                            out.pop()
                        if out:
                            out.append("")
                        out.append(f"## {heading_title}")
                        out.append("")
                        out.append(new_text)
                        replaced = True
                    continue
            if skipping:
                skipping = False
        if skipping:
            continue
        out.append(line)

    if not replaced and new_text:
        while out and out[-1] == "":
            out.pop()
        if out:
            out.append("")
        out.append(f"## {heading_title}")
        out.append("")
        out.append(new_text)

    return "\n".join(out).strip()


def _replace_h1_heading(body_md: str, new_title: str) -> str:
    lines = body_md.splitlines()
    for idx, line in enumerate(lines):
        if line.startswith("# ") and not line.startswith("## "):
            lines[idx] = f"# {new_title}"
            return "\n".join(lines).strip()
    return body_md.strip()


def _split_freeform_markdown(body_md: str, fallback_title: str) -> Tuple[str, str, bool]:
    lines = body_md.splitlines()
    for idx, line in enumerate(lines):
        if not line.strip():
            continue
        if line.startswith("# ") and not line.startswith("## "):
            title = line[2:].strip() or fallback_title
            rest = "\n".join(lines[idx + 1:]).strip()
            return title, rest, True
        break
    return fallback_title, body_md.strip(), False


def _parse_note_structured(content: str, filename: str) -> Dict[str, Any]:
    fm, body_md = parse_markdown_with_frontmatter(content)
    has_fm = bool(fm)
    raw_type = fm.get("type") or fm.get("entry_type")
    stem = Path(filename).stem

    if raw_type == "pleasure_prediction":
        notes_val = fm.get("notes") or _extract_markdown_section(body_md, ("notes", "reflection"))
        task_fields = {
            "task_name": fm.get("task_name") or stem,
            "status": fm.get("status") or "pending",
            "predicted_difficulty": _safe_int(fm.get("predicted_difficulty"), None),
            "predicted_pleasure": _safe_int(fm.get("predicted_pleasure"), None),
            "actual_difficulty": _safe_int(fm.get("actual_difficulty"), None),
            "actual_pleasure": _safe_int(fm.get("actual_pleasure"), None),
            "difficulty_delta": _safe_int(fm.get("difficulty_delta"), None),
            "pleasure_delta": _safe_int(fm.get("pleasure_delta"), None),
            "completed_at": str(fm["completed_at"]) if fm.get("completed_at") is not None else None,
            "notes": notes_val,
        }
        return {
            "entry_type": "pleasure_prediction",
            "timestamp": str(fm.get("timestamp") or ""),
            "initial_mood": None,
            "final_mood": None,
            "mood_delta": None,
            "primary_emotion": None,
            "emotion_intensity_initial": None,
            "emotion_intensity_final": None,
            "energy_level": None,
            "situation": fm.get("task_name") or stem,
            "automatic_thought": None,
            "belief_initial": None,
            "distortions": [],
            "evidence_for": None,
            "evidence_against": None,
            "alternative_thought": None,
            "belief_final": None,
            "action_plan": None,
            "technique_used": None,
            "tags": _parse_str_list(fm.get("tags")),
            "notes": notes_val,
            "body_markdown": body_md,
            "task_fields": task_fields,
        }

    if raw_type == "behavioral_experiment":
        notes_val = fm.get("notes") or _extract_markdown_section(body_md, ("notes",))
        exp_fields = {
            "title": fm.get("title") or stem,
            "fear_prediction": fm.get("fear_prediction") or "",
            "predicted_belief": _safe_int(fm.get("predicted_belief"), None),
            "experiment_plan": fm.get("experiment_plan") or "",
            "status": fm.get("status") or "pending",
            "actual_outcome": fm.get("actual_outcome"),
            "actual_severity": _safe_int(fm.get("actual_severity"), None),
            "prediction_error": _safe_int(fm.get("prediction_error"), None),
            "fear_realized": _safe_bool(fm.get("fear_realized"), None),
            "conclusion": fm.get("conclusion") or _extract_markdown_section(body_md, ("conclusion",)),
            "completed_at": str(fm["completed_at"]) if fm.get("completed_at") is not None else None,
            "notes": notes_val,
        }
        return {
            "entry_type": "behavioral_experiment",
            "timestamp": str(fm.get("timestamp") or ""),
            "initial_mood": None,
            "final_mood": None,
            "mood_delta": None,
            "primary_emotion": None,
            "emotion_intensity_initial": None,
            "emotion_intensity_final": None,
            "energy_level": None,
            "situation": fm.get("title") or stem,
            "automatic_thought": None,
            "belief_initial": None,
            "distortions": [],
            "evidence_for": None,
            "evidence_against": None,
            "alternative_thought": None,
            "belief_final": None,
            "action_plan": None,
            "technique_used": None,
            "tags": _parse_str_list(fm.get("tags")),
            "notes": notes_val,
            "body_markdown": body_md,
            "experiment_fields": exp_fields,
        }

    if not has_fm:
        title_val, body_without_h1, _ = _split_freeform_markdown(body_md, stem)
        notes_val = body_without_h1 or body_md.strip() or None
        return {
            "entry_type": "note",
            "timestamp": "",
            "initial_mood": None,
            "final_mood": None,
            "mood_delta": None,
            "primary_emotion": None,
            "emotion_intensity_initial": None,
            "emotion_intensity_final": None,
            "energy_level": None,
            "situation": title_val,
            "automatic_thought": None,
            "belief_initial": None,
            "distortions": [],
            "evidence_for": None,
            "evidence_against": None,
            "alternative_thought": None,
            "belief_final": None,
            "action_plan": None,
            "technique_used": None,
            "tags": [],
            "notes": notes_val,
            "body_markdown": body_md,
        }

    entry = markdown_to_entry(content, filename=filename)

    return {
        "entry_type": str(raw_type or entry.entry_type or "quick"),
        "timestamp": str(fm.get("timestamp") or entry.timestamp or ""),
        "initial_mood": entry.initial_mood,
        "final_mood": entry.final_mood,
        "mood_delta": entry.mood_delta,
        "primary_emotion": entry.primary_emotion,
        "emotion_intensity_initial": entry.emotion_intensity_initial,
        "emotion_intensity_final": entry.emotion_intensity_final,
        "energy_level": entry.energy_level,
        "situation": entry.situation or fm.get("title") or stem,
        "automatic_thought": entry.automatic_thought,
        "belief_initial": entry.belief_initial,
        "distortions": list(entry.distortions or []),
        "evidence_for": entry.evidence_for,
        "evidence_against": entry.evidence_against,
        "alternative_thought": entry.alternative_thought,
        "belief_final": entry.belief_final,
        "action_plan": entry.action_plan,
        "technique_used": entry.technique_used,
        "tags": list(entry.tags or []),
        "notes": entry.notes,
        "body_markdown": body_md,
    }


def _get_ui_preferences(db: Database) -> Dict[str, str]:
    prefs = {"language": "en", "theme": "dark"}
    try:
        raw = db.get_sync_meta("ui_preferences_json") if hasattr(db, "get_sync_meta") else None
        if raw:
            loaded = json.loads(raw)
            if isinstance(loaded, dict):
                if loaded.get("language"):
                    prefs["language"] = str(loaded["language"])
                if loaded.get("theme"):
                    prefs["theme"] = str(loaded["theme"])
    except Exception:
        pass
    return prefs


def _local_settings_payload(db: Database) -> Dict[str, Any]:
    se = _load_sync_engine()
    cfg = se.get_sync_config(db)
    git_cfg = dict(cfg.get("git") or {})
    token_val = str(git_cfg.get("token") or "")
    return {
        "git": {
            "repo_dir": git_cfg.get("repo_dir") or "",
            "remote_url": git_cfg.get("remote_url") or "",
            "branch": git_cfg.get("branch") or "main",
            "username": git_cfg.get("username") or "",
            "author_name": git_cfg.get("author_name") or "",
            "author_email": git_cfg.get("author_email") or "",
            "token": token_val,
            "has_token": bool(token_val),
        },
        "ui": _get_ui_preferences(db),
    }


class LanServerManager:
    """Manages the optional LAN HTTP sync server and UDP discovery beacon."""

    def __init__(self, db: Database, lock: Optional[threading.RLock] = None):
        self.db = db
        self.lock = lock or threading.RLock()
        self._server: Optional[LeaheHttpServer] = None
        self._beacon: Any = None
        self._token: Optional[str] = None
        self._host: str = "0.0.0.0"
        self._port: int = 14201

    def start(self, port: int = 14201, token: Optional[str] = None) -> Dict[str, Any]:
        with self.lock:
            self.stop()
            clean_token = token.strip() if isinstance(token, str) and token.strip() else None
            srv = LeaheHttpServer(
                db=self.db,
                host="0.0.0.0",
                port=port,
                lan_mode=True,
                lan_token=clean_token,
                lock=self.lock,
            )
            srv.start()
            self._server = srv
            self._token = clean_token
            self._host = "0.0.0.0"
            self._port = srv.port

            try:
                se = _load_sync_engine()
                beacon_cls = getattr(se, "LanDiscoveryBeacon", None)
                if beacon_cls is not None:
                    device_id = _get_device_id(self.db)
                    device_name = _get_device_name(self.db)
                    self._beacon = beacon_cls(
                        device_id=device_id,
                        device_name=device_name,
                        lan_port=srv.port,
                    )
                    if hasattr(self._beacon, "start"):
                        self._beacon.start()
            except Exception:
                self._beacon = None

            return self.status()

    def stop(self) -> Dict[str, Any]:
        with self.lock:
            if self._beacon is not None:
                try:
                    if hasattr(self._beacon, "stop"):
                        self._beacon.stop()
                except Exception:
                    pass
                self._beacon = None
            if self._server is not None:
                try:
                    self._server.stop()
                except Exception:
                    pass
                self._server = None
            return self.status()

    def status(self) -> Dict[str, Any]:
        running = self._server is not None and self._server.running
        return {
            "running": running,
            "host": self._host,
            "port": self._server.port if running and self._server else self._port,
            "device_id": _get_device_id(self.db),
            "device_name": _get_device_name(self.db),
            "auth_required": bool(self._token),
        }

    def get_discovered_peers(self) -> List[Dict[str, Any]]:
        peers: List[Dict[str, Any]] = []
        if self._beacon is not None:
            for attr in ("get_peers", "list_peers", "peers"):
                if hasattr(self._beacon, attr):
                    val = getattr(self._beacon, attr)
                    raw = val() if callable(val) else val
                    if isinstance(raw, dict):
                        peers = list(raw.values())
                    elif isinstance(raw, list):
                        peers = list(raw)
                    break

        if not peers:
            try:
                se = _load_sync_engine()
                discover_fn = getattr(se, "discover_lan_peers", None)
                if callable(discover_fn):
                    peers = list(discover_fn(timeout=0.5))
            except Exception:
                pass

        # Include configured manual peers that may not have responded to UDP broadcast.
        seen_urls = {p.get("url") for p in peers if isinstance(p, dict) and p.get("url")}
        try:
            se = _load_sync_engine()
            cfg = se.get_sync_config(self.db)
            for url in (cfg.get("lan") or {}).get("peers") or []:
                if url and url not in seen_urls:
                    peers.append({
                        "device_id": "",
                        "device_name": "Configured Peer",
                        "url": url,
                        "last_seen": None,
                    })
                    seen_urls.add(url)
        except Exception:
            pass

        return peers


def _allowed_cors_origin(origin: Optional[str]) -> Optional[str]:
    if not origin:
        return None
    cleaned = origin.strip()
    parsed = urlparse(cleaned)
    scheme = (parsed.scheme or "").lower()
    host = (parsed.hostname or "").lower()
    if scheme in ("http", "https") and host in ("127.0.0.1", "localhost", "::1"):
        return cleaned
    if scheme == "tauri" and host == "localhost":
        return cleaned
    if scheme in ("http", "https") and host == "tauri.localhost":
        return cleaned
    return None


class _LeaheRequestHandler(BaseHTTPRequestHandler):
    server: "_ThreadingLeaheHTTPServer"

    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        # Keep stdout/stderr clean for desktop GUI and pytest runs.
        return

    @property
    def ctx(self) -> "LeaheHttpServer":
        return self.server.leahe_server

    def _send_cors_headers(self) -> None:
        allowed_origin = _allowed_cors_origin(self.headers.get("Origin"))
        if allowed_origin:
            self.send_header("Access-Control-Allow-Origin", allowed_origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Leahe-Sync-Token")

    def _send_json(self, payload: Any, status: int = 200) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._send_cors_headers()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _send_bytes(
        self,
        body: bytes,
        content_type: str,
        status: int = 200,
        cache_control: str = "no-cache",
        extra_headers: Optional[Dict[str, str]] = None,
    ) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache_control)
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        self._send_cors_headers()
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _read_json_body(self) -> Dict[str, Any]:
        length_str = self.headers.get("Content-Length")
        if not length_str:
            return {}
        try:
            length = int(length_str)
        except ValueError:
            return {}
        if length < 0:
            raise ValueError("Invalid Content-Length")
        if length > MAX_REQUEST_BODY_BYTES:
            raise _PayloadTooLargeError("Request body too large")
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        if not raw:
            return {}
        data = json.loads(raw.decode("utf-8"))
        if isinstance(data, dict):
            return data
        return {"data": data}

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Content-Length", "0")
        self._send_cors_headers()
        self.end_headers()

    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        self._dispatch("GET")

    def do_POST(self) -> None:
        self._dispatch("POST")

    def do_PUT(self) -> None:
        self._dispatch("PUT")

    def do_DELETE(self) -> None:
        self._dispatch("DELETE")

    def _dispatch(self, method: str) -> None:
        parsed = urlparse(self.path)
        path = parsed.path or "/"
        query = parse_qs(parsed.query, keep_blank_values=True)

        try:
            if path.startswith("/api/"):
                if self.ctx.lan_mode and not path.startswith("/api/sync/v1/"):
                    self._send_json({"error": "Endpoint disabled on LAN sync interface"}, 403)
                    return
                self._handle_api(method, path, query)
                return

            if self.ctx.lan_mode:
                self._send_json({"error": "Not found"}, 404)
                return

            if method in ("GET", "HEAD"):
                self._serve_static(path)
            else:
                self._send_json({"error": "Method not allowed"}, 405)
        except _PayloadTooLargeError as exc:
            self._send_json({"error": str(exc)}, 413)
        except json.JSONDecodeError as exc:
            self._send_json({"error": f"Invalid JSON body: {exc}"}, 400)
        except ValueError as exc:
            self._send_json({"error": str(exc)}, 400)
        except Exception as exc:
            self._send_json({"error": str(exc)}, 500)

    def _serve_static(self, req_path: str) -> None:
        dist_dir = self.ctx.dist_dir
        if not dist_dir.exists():
            self._send_json({"error": "Frontend build directory not found", "dist_dir": str(dist_dir)}, 404)
            return

        dist_resolved = dist_dir.resolve()
        rel = req_path.lstrip("/")
        if not rel:
            rel = "index.html"

        candidate = (dist_resolved / rel).resolve()
        if candidate != dist_resolved and dist_resolved not in candidate.parents:
            self._send_json({"error": "Forbidden"}, 403)
            return

        if candidate.is_dir():
            candidate = (candidate / "index.html").resolve()

        if not candidate.is_file():
            # SPA fallback for client routes without a file extension
            if "." not in Path(rel).name:
                index_file = dist_resolved / "index.html"
                if index_file.is_file():
                    candidate = index_file
                else:
                    self._send_json({"error": "Not found"}, 404)
                    return
            else:
                self._send_json({"error": "Not found"}, 404)
                return

        mime_type, _ = mimetypes.guess_type(str(candidate))
        if not mime_type:
            mime_type = "application/octet-stream"
        if mime_type.startswith("text/") or mime_type in ("application/javascript", "application/json"):
            content_type = f"{mime_type}; charset=utf-8"
        else:
            content_type = mime_type

        cache_control = "no-cache" if candidate.name == "index.html" else "public, max-age=3600"
        self._send_bytes(candidate.read_bytes(), content_type, 200, cache_control=cache_control)

    def _check_lan_auth(self) -> bool:
        expected = self.ctx.lan_token
        if not expected:
            return True
        provided = self.headers.get("X-Leahe-Sync-Token")
        if provided != expected:
            self._send_json({"error": "Unauthorized: invalid or missing X-Leahe-Sync-Token"}, 401)
            return False
        return True

    def _handle_api(self, method: str, path: str, query: Dict[str, List[str]]) -> None:
        db = self.ctx.db
        lock = self.ctx.lock
        parts = [p for p in path.split("/") if p]

        # --- LAN Sync v1 Protocol ---
        if path == "/api/sync/v1/info" and method == "GET":
            with lock:
                se = _load_sync_engine()
                manifest = se.export_sync_manifest(db)
                records = manifest.get("records") if isinstance(manifest, dict) else {}
                self._send_json({
                    "app": "leahe",
                    "protocol": 1,
                    "device_id": _get_device_id(db),
                    "device_name": _get_device_name(db),
                    "record_count": len(records or {}),
                    "auth_required": bool(self.ctx.lan_token),
                })
                return

        if path == "/api/sync/v1/manifest" and method == "GET":
            if not self._check_lan_auth():
                return
            with lock:
                se = _load_sync_engine()
                manifest = se.export_sync_manifest(db)
                self._send_json(manifest)
                return

        if path == "/api/sync/v1/pull" and method == "POST":
            if not self._check_lan_auth():
                return
            body = self._read_json_body()
            keys = body.get("keys")
            with lock:
                all_records = db.export_sync_records(include_deleted=True)
                if keys is not None:
                    keys_set = set(str(k) for k in keys)
                    filtered = [
                        env for env in all_records
                        if f"{env.get('entity_type')}:{env.get('uuid')}" in keys_set
                    ]
                else:
                    filtered = all_records
                self._send_json({"records": filtered})
                return

        if path == "/api/sync/v1/push" and method == "POST":
            if not self._check_lan_auth():
                return
            body = self._read_json_body()
            records = body.get("records") or []
            with lock:
                se = _load_sync_engine()
                result = se.apply_sync_envelopes(db, records)
                accepted = len(records)
                if isinstance(result, dict):
                    merged = (
                        int(result.get("imported", 0))
                        + int(result.get("updated", 0))
                        + int(result.get("tombstones_applied", 0))
                    )
                    conflicts = int(result.get("conflicts_resolved", 0))
                else:
                    merged = 0
                    conflicts = 0
                self._send_json({
                    "accepted": accepted,
                    "merged": merged,
                    "conflicts_resolved": conflicts,
                })
                return

        # --- Status ---
        if path == "/api/status" and method == "GET":
            with lock:
                notes_dir = str(db.notes_dir or get_default_notes_dir())
                self._send_json({
                    "status": "ok",
                    "app": "Leahe",
                    "version": APP_VERSION,
                    "platform": "linux",
                    "device_id": _get_device_id(db),
                    "db_path": str(db.db_path),
                    "notes_dir": notes_dir,
                    "entries_count": db.count_entries(),
                })
                return

        # --- Entries ---
        if path == "/api/entries" and method == "GET":
            limit = _safe_int(query.get("limit", ["50"])[0], 50) or 50
            offset = _safe_int(query.get("offset", ["0"])[0], 0) or 0
            entry_type = query.get("entry_type", [""])[0] or None
            distortion = query.get("distortion", [""])[0] or None
            technique = query.get("technique", [""])[0] or None
            tag = query.get("tag", [""])[0] or None
            q = query.get("q", [""])[0] or None
            min_mood = _safe_int(query.get("min_mood", [""])[0], None)
            max_mood = _safe_int(query.get("max_mood", [""])[0], None)

            with lock:
                entries = db.list_entries(
                    limit=limit,
                    offset=offset,
                    entry_type=entry_type,
                    distortion=distortion,
                    technique=technique,
                    tag=tag,
                    min_mood=min_mood,
                    max_mood=max_mood,
                    query=q,
                )
                if not any([entry_type, distortion, technique, tag, q, min_mood is not None, max_mood is not None]):
                    total = db.count_entries()
                else:
                    total = len(
                        db.list_entries(
                            limit=100000,
                            offset=0,
                            entry_type=entry_type,
                            distortion=distortion,
                            technique=technique,
                            tag=tag,
                            min_mood=min_mood,
                            max_mood=max_mood,
                            query=q,
                        )
                    )
                self._send_json({"entries": [_entry_to_dict(e) for e in entries], "total": total})
                return

        if path == "/api/entries" and method == "POST":
            body = self._read_json_body()
            tech_details = body.get("technique_details")
            if isinstance(tech_details, (dict, list)):
                tech_details = json.dumps(tech_details)
            entry = MoodEntry(
                timestamp=body.get("timestamp") or datetime.now().isoformat(),
                entry_type=body.get("entry_type") or "quick",
                initial_mood=_safe_int(body.get("initial_mood"), 5) or 5,
                primary_emotion=body.get("primary_emotion") or "Neutral",
                emotion_intensity_initial=_safe_int(body.get("emotion_intensity_initial"), 50)
                if body.get("emotion_intensity_initial") is not None else 50,
                energy_level=_safe_int(body.get("energy_level"), None),
                situation=body.get("situation"),
                automatic_thought=body.get("automatic_thought"),
                belief_initial=_safe_int(body.get("belief_initial"), None),
                distortions=_parse_str_list(body.get("distortions")),
                evidence_for=body.get("evidence_for"),
                evidence_against=body.get("evidence_against"),
                alternative_thought=body.get("alternative_thought"),
                belief_final=_safe_int(body.get("belief_final"), None),
                final_mood=_safe_int(body.get("final_mood"), None),
                emotion_intensity_final=_safe_int(body.get("emotion_intensity_final"), None),
                action_plan=body.get("action_plan"),
                technique_used=body.get("technique_used"),
                technique_details=tech_details,
                tags=_parse_str_list(body.get("tags")),
                notes=body.get("notes"),
            )
            with lock:
                entry_id = db.save_entry(entry)
                saved = db.get_entry(entry_id) or entry
                self._send_json(_entry_to_dict(saved), 201)
                return

        if len(parts) == 3 and parts[:2] == ["api", "entries"]:
            entry_id = _safe_int(parts[2], None)
            if entry_id is None:
                self._send_json({"error": "Invalid entry id"}, 400)
                return
            if method == "GET":
                with lock:
                    entry = db.get_entry(entry_id)
                    if not entry:
                        self._send_json({"error": "Entry not found"}, 404)
                        return
                    self._send_json(_entry_to_dict(entry))
                    return
            if method == "PUT":
                body = self._read_json_body()
                with lock:
                    entry = db.get_entry(entry_id)
                    if not entry:
                        self._send_json({"error": "Entry not found"}, 404)
                        return
                    for str_field in (
                        "timestamp",
                        "entry_type",
                        "primary_emotion",
                        "situation",
                        "automatic_thought",
                        "evidence_for",
                        "evidence_against",
                        "alternative_thought",
                        "action_plan",
                        "technique_used",
                        "notes",
                    ):
                        if str_field in body:
                            setattr(entry, str_field, body[str_field])
                    if "technique_details" in body:
                        td = body["technique_details"]
                        entry.technique_details = json.dumps(td) if isinstance(td, (dict, list)) else td
                    for int_field in (
                        "initial_mood",
                        "emotion_intensity_initial",
                        "energy_level",
                        "belief_initial",
                        "belief_final",
                        "final_mood",
                        "emotion_intensity_final",
                    ):
                        if int_field in body:
                            setattr(entry, int_field, _safe_int(body[int_field], None))
                    if "distortions" in body:
                        entry.distortions = _parse_str_list(body["distortions"])
                    if "tags" in body:
                        entry.tags = _parse_str_list(body["tags"])
                    db.update_entry(entry)
                    updated = db.get_entry(entry_id) or entry
                    self._send_json(_entry_to_dict(updated))
                    return
            if method == "DELETE":
                with lock:
                    ok = db.delete_entry(entry_id)
                    if not ok:
                        self._send_json({"error": "Entry not found"}, 404)
                        return
                    self._send_json({"status": "deleted", "id": entry_id})
                    return

        # --- Stats ---
        if path == "/api/stats" and method == "GET":
            with lock:
                entries = db.get_all_entries()
                experiments = db.list_experiments()
                ladders = db.list_ladders()

            summary = calculate_summary_stats(entries)
            if summary.get("total_entries", 0) == 0:
                summary = {
                    "total_entries": 0,
                    "cbt_entries_count": 0,
                    "quick_entries_count": 0,
                    "avg_mood": None,
                    "min_mood": None,
                    "max_mood": None,
                    "low_mood_count": 0,
                    "mid_mood_count": 0,
                    "high_mood_count": 0,
                    "cbt_with_outcomes": 0,
                    "avg_cbt_initial_mood": None,
                    "avg_cbt_final_mood": None,
                    "avg_mood_delta": None,
                    "improved_count": 0,
                    "unchanged_count": 0,
                    "worsened_count": 0,
                    "improvement_rate": 0.0,
                    "avg_intensity_initial": None,
                    "avg_intensity_final": None,
                    "avg_relief_percent": None,
                    "distortions": [],
                    "emotions": [],
                    "techniques": [],
                    "tags": [],
                    "avg_mood_high_energy": None,
                    "avg_mood_low_energy": None,
                    "days": [],
                    "times_of_day": [],
                    "first_date": None,
                    "last_date": None,
                    "days_span": 0,
                    "current_streak": 0,
                    "longest_streak": 0,
                }
            exp_stats = calculate_experiment_stats(experiments)
            total_steps = sum(len(l.steps) for l in ladders)
            mastered_steps = sum(1 for l in ladders for s in l.steps if s.is_mastered)
            summary["experiments_total"] = len(experiments)
            summary["experiments_completed"] = exp_stats.get("completed", 0)
            summary["disconfirmation_rate"] = exp_stats.get("disproven_rate", 0.0)
            summary["exposure_stats"] = {
                "total_ladders": len(ladders),
                "total_steps": total_steps,
                "mastered_steps": mastered_steps,
            }
            self._send_json(summary)
            return

        # --- Reference Catalogs ---
        if path == "/api/distortions" and method == "GET":
            self._send_json([
                {
                    "code": d.code,
                    "name": d.name,
                    "summary": d.summary,
                    "description": d.description,
                    "example": d.example,
                    "challenge_questions": list(d.challenge_questions),
                }
                for d in COGNITIVE_DISTORTIONS.values()
            ])
            return

        if path == "/api/emotions" and method == "GET":
            self._send_json({
                "categories": [
                    {"category": cat, "emotions": list(emos)}
                    for cat, emos in STANDARD_EMOTIONS.items()
                ],
                "map": {cat: list(emos) for cat, emos in STANDARD_EMOTIONS.items()},
            })
            return

        if path == "/api/methods" and method == "GET":
            self._send_json([
                {
                    "code": m.code,
                    "name": m.name,
                    "category": m.category,
                    "summary": m.summary,
                    "description": m.description,
                    "when_to_use": m.when_to_use,
                    "guided_prompts": list(m.guided_prompts),
                    "example": m.example,
                }
                for m in BURNS_METHODS.values()
            ])
            return

        # --- DAS ---
        if path == "/api/das/questions" and method == "GET":
            self._send_json([
                {
                    "id": q.id,
                    "text": q.text,
                    "domain": q.domain,
                    "rationale": q.rationale,
                }
                for q in DAS_QUESTIONS
            ])
            return

        if path == "/api/das" and method == "GET":
            with lock:
                items = db.list_das()
                self._send_json([_das_to_dict(item) for item in items])
                return

        if path == "/api/das" and method == "POST":
            body = self._read_json_body()
            scores = body.get("scores") or {}
            if not isinstance(scores, dict):
                scores = {}
            total_score = _safe_int(body.get("total_score"), None)
            if total_score is None:
                total_score = sum(_safe_int(v, 0) or 0 for v in scores.values())
            top_vuln = body.get("top_vulnerabilities")
            if not top_vuln:
                top_vuln = _compute_das_vulnerabilities(scores)
            assessment = DASAssessment(
                timestamp=body.get("timestamp") or datetime.now().isoformat(),
                scores_json=json.dumps(scores),
                total_score=total_score,
                top_vulnerabilities=top_vuln,
                notes=body.get("notes"),
            )
            with lock:
                das_id = db.save_das(assessment)
                self._send_json({"id": das_id, "status": "created"}, 201)
                return

        # --- Behavioral Experiments ---
        if path == "/api/experiments" and method == "GET":
            with lock:
                items = db.list_experiments()
                self._send_json([_experiment_to_dict(e) for e in items])
                return

        if path == "/api/experiments" and method == "POST":
            body = self._read_json_body()
            exp = BehavioralExperiment(
                created_at=body.get("created_at") or datetime.now().isoformat(),
                title=body.get("title") or "",
                fear_prediction=body.get("fear_prediction") or "",
                predicted_belief=_safe_int(body.get("predicted_belief"), 80)
                if body.get("predicted_belief") is not None else 80,
                experiment_plan=body.get("experiment_plan") or "",
                notes=body.get("notes"),
            )
            with lock:
                exp_id = db.save_experiment(exp)
                self._send_json({"id": exp_id, "status": "created"}, 201)
                return

        if len(parts) == 4 and parts[:2] == ["api", "experiments"] and parts[3] == "complete" and method == "POST":
            exp_id = _safe_int(parts[2], None)
            if exp_id is None:
                self._send_json({"error": "Invalid experiment id"}, 400)
                return
            body = self._read_json_body()
            with lock:
                exp = db.complete_experiment(
                    experiment_id=exp_id,
                    actual_outcome=body.get("actual_outcome") or "",
                    actual_severity=_safe_int(body.get("actual_severity"), 0) or 0,
                    fear_realized=bool(_safe_bool(body.get("fear_realized"), False)),
                    conclusion=body.get("conclusion") or "",
                )
                if not exp:
                    self._send_json({"error": "Experiment not found"}, 404)
                    return
                self._send_json({"status": "completed", "id": exp_id})
                return

        if len(parts) == 3 and parts[:2] == ["api", "experiments"] and method == "DELETE":
            exp_id = _safe_int(parts[2], None)
            if exp_id is None:
                self._send_json({"error": "Invalid experiment id"}, 400)
                return
            with lock:
                if not db.delete_experiment(exp_id):
                    self._send_json({"error": "Experiment not found"}, 404)
                    return
                self._send_json({"status": "deleted", "id": exp_id})
                return

        # --- Anti-Procrastination Tasks ---
        if path == "/api/tasks" and method == "GET":
            with lock:
                items = db.list_tasks()
                self._send_json([_task_to_dict(t) for t in items])
                return

        if path == "/api/tasks" and method == "POST":
            body = self._read_json_body()
            task = AntiProcrastinationTask(
                created_at=body.get("created_at") or datetime.now().isoformat(),
                task_name=body.get("task_name") or "",
                predicted_difficulty=_safe_int(body.get("predicted_difficulty"), 50)
                if body.get("predicted_difficulty") is not None else 50,
                predicted_pleasure=_safe_int(body.get("predicted_pleasure"), 50)
                if body.get("predicted_pleasure") is not None else 50,
                notes=body.get("notes"),
            )
            with lock:
                task_id = db.save_task(task)
                self._send_json({"id": task_id, "status": "created"}, 201)
                return

        if len(parts) == 4 and parts[:2] == ["api", "tasks"] and parts[3] == "complete" and method == "POST":
            task_id = _safe_int(parts[2], None)
            if task_id is None:
                self._send_json({"error": "Invalid task id"}, 400)
                return
            body = self._read_json_body()
            with lock:
                task = db.complete_task(
                    task_id=task_id,
                    actual_difficulty=_safe_int(body.get("actual_difficulty"), 50)
                    if body.get("actual_difficulty") is not None else 50,
                    actual_pleasure=_safe_int(body.get("actual_pleasure"), 50)
                    if body.get("actual_pleasure") is not None else 50,
                    notes=body.get("notes"),
                )
                if not task:
                    self._send_json({"error": "Task not found"}, 404)
                    return
                self._send_json({"status": "completed", "id": task_id})
                return

        if len(parts) == 3 and parts[:2] == ["api", "tasks"] and method == "DELETE":
            task_id = _safe_int(parts[2], None)
            if task_id is None:
                self._send_json({"error": "Invalid task id"}, 400)
                return
            with lock:
                if not db.delete_task(task_id):
                    self._send_json({"error": "Task not found"}, 404)
                    return
                self._send_json({"status": "deleted", "id": task_id})
                return

        # --- Exposure Ladders & Steps ---
        if path == "/api/ladders" and method == "GET":
            with lock:
                ladders = db.list_ladders()
                self._send_json([_ladder_to_dict(l) for l in ladders])
                return

        if path == "/api/ladders" and method == "POST":
            body = self._read_json_body()
            ladder = ExposureLadder(
                created_at=body.get("created_at") or datetime.now().isoformat(),
                fear_theme=body.get("fear_theme") or "",
                notes=body.get("notes"),
            )
            with lock:
                ladder_id = db.save_ladder(ladder)
                self._send_json({"id": ladder_id, "status": "created"}, 201)
                return

        if path == "/api/ladders/build" and method == "POST":
            body = self._read_json_body()
            fear_theme = body.get("fear_theme") or "Custom Exposure Hierarchy"
            steps = body.get("steps") or []
            notes = body.get("notes")
            with lock:
                ladder = build_exposure_ladder(db, fear_theme, steps, notes=notes)
                self._send_json({
                    "id": ladder.id,
                    "status": "created",
                    "steps_count": len(ladder.steps),
                }, 201)
                return

        if len(parts) == 4 and parts[:2] == ["api", "ladders"] and parts[3] == "steps" and method == "POST":
            ladder_id = _safe_int(parts[2], None)
            if ladder_id is None:
                self._send_json({"error": "Invalid ladder id"}, 400)
                return
            body = self._read_json_body()
            with lock:
                ladder = db.get_ladder(ladder_id)
                if not ladder:
                    self._send_json({"error": "Ladder not found"}, 404)
                    return
                step_order = _safe_int(body.get("step_order"), None)
                if step_order is None:
                    step_order = len(ladder.steps) + 1
                step = ExposureStep(
                    ladder_id=ladder_id,
                    step_order=step_order,
                    description=body.get("description") or "",
                    target_suds=max(0, min(100, _safe_int(body.get("target_suds"), 50) or 50)),
                    notes=body.get("notes"),
                )
                step_id = db.save_exposure_step(step)
                self._send_json({"id": step_id, "status": "created"}, 201)
                return

        if len(parts) == 3 and parts[:2] == ["api", "ladders"] and method == "DELETE":
            ladder_id = _safe_int(parts[2], None)
            if ladder_id is None:
                self._send_json({"error": "Invalid ladder id"}, 400)
                return
            with lock:
                if not db.delete_ladder(ladder_id):
                    self._send_json({"error": "Ladder not found"}, 404)
                    return
                self._send_json({"status": "deleted", "id": ladder_id})
                return

        if len(parts) == 4 and parts[:2] == ["api", "exposure-steps"] and parts[3] == "practice" and method == "POST":
            step_id = _safe_int(parts[2], None)
            if step_id is None:
                self._send_json({"error": "Invalid step id"}, 400)
                return
            body = self._read_json_body()
            pre_suds = max(0, min(100, _safe_int(body.get("pre_suds"), 50)
                                  if body.get("pre_suds") is not None else 50))
            post_suds = max(0, min(100, _safe_int(body.get("post_suds"), 25)
                                   if body.get("post_suds") is not None else 25))
            notes = body.get("notes")
            with lock:
                step = db.get_exposure_step(step_id)
                if not step:
                    self._send_json({"error": "Exposure step not found"}, 404)
                    return
                step.repetitions_done += 1
                step.last_pre_suds = pre_suds
                step.last_post_suds = post_suds
                if step.status != "mastered":
                    step.status = "in_progress"
                if notes:
                    step.notes = f"{step.notes or ''} | Rep {step.repetitions_done}: {notes}".strip(" | ")
                if _safe_bool(body.get("mastered"), False) or (post_suds <= 25 and step.repetitions_done >= 2):
                    step.status = "mastered"
                    step.completed_at = datetime.now().isoformat()
                db.update_exposure_step(step)
                self._send_json({
                    "status": "updated",
                    "id": step_id,
                    "is_mastered": step.is_mastered,
                })
                return

        if len(parts) == 3 and parts[:2] == ["api", "exposure-steps"] and method == "DELETE":
            step_id = _safe_int(parts[2], None)
            if step_id is None:
                self._send_json({"error": "Invalid step id"}, 400)
                return
            with lock:
                if not db.delete_exposure_step(step_id):
                    self._send_json({"error": "Exposure step not found"}, 404)
                    return
                self._send_json({"status": "deleted", "id": step_id})
                return

        # --- Actions ---
        if path == "/api/actions" and method == "GET":
            is_done_raw = query.get("is_done", [""])[0]
            is_done = _safe_bool(is_done_raw, None) if is_done_raw != "" else None
            with lock:
                items = db.list_actions(is_done=is_done)
                self._send_json([_action_to_dict(a) for a in items])
                return

        if path == "/api/actions" and method == "POST":
            body = self._read_json_body()
            action = ActionItem(
                entry_id=_safe_int(body.get("entry_id"), None),
                created_at=body.get("created_at") or datetime.now().isoformat(),
                action_text=body.get("action_text") or "",
                is_done=bool(_safe_bool(body.get("is_done"), False)),
            )
            with lock:
                action_id = db.save_action(action)
                self._send_json({"id": action_id, "status": "created"}, 201)
                return

        if len(parts) == 4 and parts[:2] == ["api", "actions"] and parts[3] == "toggle" and method == "POST":
            action_id = _safe_int(parts[2], None)
            if action_id is None:
                self._send_json({"error": "Invalid action id"}, 400)
                return
            body = self._read_json_body()
            done = bool(_safe_bool(body.get("done"), True))
            with lock:
                if not db.mark_action_done(action_id, done=done):
                    self._send_json({"error": "Action not found"}, 404)
                    return
                self._send_json({"status": "updated", "id": action_id, "is_done": done})
                return

        if len(parts) == 3 and parts[:2] == ["api", "actions"] and method == "DELETE":
            action_id = _safe_int(parts[2], None)
            if action_id is None:
                self._send_json({"error": "Invalid action id"}, 400)
                return
            with lock:
                if not db.delete_action(action_id):
                    self._send_json({"error": "Action not found"}, 404)
                    return
                self._send_json({"status": "deleted", "id": action_id})
                return

        # --- Clinical Verification & Thought Quality ---
        if path == "/api/verify" and method == "GET":
            with lock:
                entries = db.get_all_entries()
            cbt_entries = [e for e in entries if e.is_cbt]
            unresolved = [
                e for e in cbt_entries
                if e.final_mood is None or e.final_mood <= e.initial_mood
            ]
            severe = [e for e in entries if e.initial_mood <= 3]
            self._send_json({
                "total_entries": len(entries),
                "cbt_count": len(cbt_entries),
                "unresolved_count": len(unresolved),
                "unresolved": [_entry_to_dict(e) for e in unresolved],
                "severe_count": len(severe),
                "severe_entries": [_entry_to_dict(e) for e in severe],
            })
            return

        if path == "/api/evaluate-thought" and method == "POST":
            body = self._read_json_body()
            report = evaluate_rational_response(
                automatic_thought=body.get("automatic_thought") or "",
                alternative_thought=body.get("alternative_thought") or "",
                belief_final=_safe_int(body.get("belief_final"), 50)
                if body.get("belief_final") is not None else 50,
                belief_initial=_safe_int(body.get("belief_initial"), None),
                distortions=_parse_str_list(body.get("distortions")),
            )
            self._send_json({
                "overall_score": report.overall_score,
                "rating": report.rating,
                "checks": [
                    {
                        "passed": c.passed,
                        "criterion_name": c.criterion_name,
                        "message": c.message,
                    }
                    for c in report.checks
                ],
                "recommendations": list(report.recommendations),
            })
            return

        # --- Backup & Restore ---
        if path == "/api/backup" and method == "GET":
            with lock:
                self._send_json(db.backup_all())
                return

        if path == "/api/export/markdown" and method in ("GET", "HEAD"):
            with lock:
                entries = db.get_all_entries()
            md_bytes = render_entries_markdown(entries).encode("utf-8")
            self._send_bytes(
                md_bytes,
                "text/markdown; charset=utf-8",
                status=200,
                extra_headers={"Content-Disposition": 'attachment; filename="leahe-cbt-report.md"'},
            )
            return

        if path == "/api/restore" and method == "POST":
            body = self._read_json_body()
            with lock:
                res = db.restore_all(body)
                last_stats = getattr(db, "last_restore_stats", None)
            if isinstance(last_stats, dict):
                stats = dict(last_stats)
            elif isinstance(res, dict):
                stats = {
                    "entries": res.get("entries", 0),
                    "actions": res.get("actions", 0),
                    "tasks": res.get("tasks", 0),
                    "das": res.get("das", 0),
                    "experiments": res.get("experiments", 0),
                    "ladders": res.get("ladders", 0),
                    "exposure_steps": res.get("exposure_steps", 0),
                }
            elif isinstance(res, (tuple, list)):
                vals = list(res) + [0] * 7
                stats = {
                    "entries": vals[0],
                    "actions": vals[1],
                    "tasks": vals[2],
                    "das": vals[3],
                    "experiments": vals[4],
                    "ladders": vals[5],
                    "exposure_steps": vals[6],
                }
            else:
                stats = {}
            self._send_json({"status": "restored", "stats": stats})
            return

        # --- Demo Data ---
        if path == "/api/demo/seed" and method == "POST":
            with lock:
                counts = seed_clinical_demo_data(db)
            self._send_json({"status": "seeded", "counts": counts})
            return

        if path == "/api/demo/clear" and method == "POST":
            with lock:
                if hasattr(db, "soft_delete_all_records"):
                    res = db.soft_delete_all_records()
                    if isinstance(res, dict):
                        tombstones = sum(int(v) for v in res.values() if isinstance(v, (int, float)))
                    else:
                        tombstones = int(res or 0)
                else:
                    clear_all_clinical_data(db)
                    tombstones = 0
            self._send_json({"status": "cleared", "tombstones_created": tombstones})
            return

        # --- Notes Browser ---
        if path == "/api/notes" and method == "GET":
            with lock:
                folder = ensure_notes_dir(db.notes_dir)
                items = list_note_files(folder)
                notes_list = []
                for file_path, fm in items:
                    try:
                        content = file_path.read_text(encoding="utf-8")
                    except Exception:
                        content = ""
                    title = fm.get("situation") or fm.get("title") or fm.get("task_name") or file_path.stem
                    parsed_obj = _parse_note_structured(content, file_path.name)
                    notes_list.append({
                        "filename": file_path.name,
                        "title": title,
                        "timestamp": str(fm.get("timestamp") or ""),
                        "type": fm.get("type") or fm.get("entry_type") or "note",
                        "initial_mood": fm.get("initial_mood"),
                        "primary_emotion": fm.get("primary_emotion"),
                        "tags": fm.get("tags") or [],
                        "uuid": fm.get("uuid"),
                        "content": content,
                        "parsed": parsed_obj,
                    })
                self._send_json({"notes": notes_list, "notes_dir": str(folder)})
                return

        if path == "/api/notes" and method == "POST":
            body = self._read_json_body()
            req_uuid = body.get("uuid")
            title = body.get("title") or "Freeform Note"
            mood = _safe_int(body.get("mood"), 5)
            if mood is None:
                mood = 5
            emotion = body.get("emotion") or "Neutral"
            intensity = _safe_int(body.get("intensity"), 50)
            if intensity is None:
                intensity = 50
            energy = _safe_int(body.get("energy"), None)
            tags = _parse_str_list(body.get("tags"))
            content = body.get("content") or ""

            with lock:
                target_entry = None
                if req_uuid:
                    for existing in db.get_all_entries():
                        if getattr(existing, "uuid", None) == req_uuid:
                            target_entry = existing
                            break

                if target_entry is not None:
                    target_entry.situation = title
                    target_entry.initial_mood = mood
                    target_entry.primary_emotion = emotion
                    target_entry.emotion_intensity_initial = intensity
                    target_entry.energy_level = energy
                    target_entry.tags = tags
                    target_entry.notes = content
                    db.update_entry(target_entry)
                    saved = db.get_entry(target_entry.id) or target_entry
                else:
                    new_entry = MoodEntry(
                        entry_type="quick",
                        situation=title,
                        initial_mood=mood,
                        primary_emotion=emotion,
                        emotion_intensity_initial=intensity,
                        energy_level=energy,
                        tags=tags,
                        notes=content,
                    )
                    if req_uuid and hasattr(new_entry, "uuid"):
                        setattr(new_entry, "uuid", req_uuid)
                    entry_id = db.save_entry(new_entry)
                    saved = db.get_entry(entry_id) or new_entry

                note_path = save_note_file(saved, db.notes_dir)
                self._send_json({
                    "id": saved.id,
                    "uuid": getattr(saved, "uuid", None),
                    "filename": note_path.name if note_path else get_note_filename(saved),
                    "status": "saved",
                }, 201)
                return

        if len(parts) == 3 and parts[:2] == ["api", "notes"]:
            raw_name = unquote(parts[2])
            if "/" in raw_name or "\\" in raw_name or raw_name in ("", ".", "..") or not raw_name.endswith(".md"):
                self._send_json({"error": "Invalid note filename"}, 400)
                return
            with lock:
                folder = ensure_notes_dir(db.notes_dir)
                folder_resolved = folder.resolve()
                target = (folder_resolved / raw_name).resolve()
                if target.parent != folder_resolved:
                    self._send_json({"error": "Invalid note path"}, 403)
                    return

                if method == "GET":
                    if not target.is_file():
                        self._send_json({"error": "Note not found"}, 404)
                        return
                    content = target.read_text(encoding="utf-8")
                    fm, _ = parse_markdown_with_frontmatter(content)
                    parsed_obj = _parse_note_structured(content, target.name)
                    self._send_json({
                        "filename": target.name,
                        "title": fm.get("situation") or fm.get("title") or fm.get("task_name") or target.stem,
                        "timestamp": str(fm.get("timestamp") or ""),
                        "type": fm.get("type") or fm.get("entry_type") or "note",
                        "initial_mood": fm.get("initial_mood"),
                        "primary_emotion": fm.get("primary_emotion"),
                        "tags": fm.get("tags") or [],
                        "uuid": fm.get("uuid"),
                        "content": content,
                        "parsed": parsed_obj,
                    })
                    return

                if method == "PUT":
                    body = self._read_json_body()
                    has_structured = any(k in body for k in _STRUCTURED_NOTE_KEYS)
                    if body.get("content") is not None and not has_structured:
                        target.write_text(str(body["content"]), encoding="utf-8")
                        sync_notes_with_db(db, folder)
                        self._send_json({"filename": target.name, "status": "saved"})
                        return

                    if not has_structured:
                        self._send_json({"error": "content or structured fields required"}, 400)
                        return

                    if not target.is_file():
                        self._send_json({"error": "Note not found"}, 404)
                        return

                    existing_content = target.read_text(encoding="utf-8")
                    fm, body_md = parse_markdown_with_frontmatter(existing_content)
                    updates: Dict[str, Any] = {}
                    if isinstance(body.get("parsed"), dict):
                        updates.update(body["parsed"])
                    for k in _STRUCTURED_NOTE_KEYS:
                        if k != "parsed" and k in body:
                            updates[k] = body[k]
                    if "title" in updates and "situation" not in updates:
                        updates["situation"] = updates["title"]

                    fm_type = fm.get("type") or fm.get("entry_type")
                    if fm_type in ("pleasure_prediction", "behavioral_experiment"):
                        updated_fm = dict(fm)
                        updated_body = body_md
                        if "notes" in updates:
                            val = updates["notes"]
                            clean_notes = str(val).strip() if val is not None and str(val).strip() else None
                            if clean_notes:
                                updated_fm["notes"] = clean_notes
                            else:
                                updated_fm.pop("notes", None)
                            if fm_type == "pleasure_prediction":
                                updated_body = _replace_or_remove_markdown_section(
                                    updated_body,
                                    ("notes", "reflection"),
                                    "Notes & Reflection",
                                    clean_notes,
                                )
                            else:
                                updated_body = _replace_or_remove_markdown_section(
                                    updated_body,
                                    ("notes",),
                                    "Notes",
                                    clean_notes,
                                )
                        if fm_type == "pleasure_prediction":
                            new_name = updates.get("situation") or updates.get("task_name")
                            if new_name is not None and str(new_name).strip():
                                clean_name = str(new_name).strip()
                                updated_fm["task_name"] = clean_name
                                updated_body = _replace_h1_heading(updated_body, f"Pleasure Prediction: {clean_name}")
                        else:
                            new_title = updates.get("situation") or updates.get("title")
                            if new_title is not None and str(new_title).strip():
                                clean_title = str(new_title).strip()
                                updated_fm["title"] = clean_title
                                updated_body = _replace_h1_heading(updated_body, f"Behavioral Experiment: {clean_title}")
                        updated_fm["updated_at"] = utc_now_iso()
                        yaml_hdr = yaml.dump(updated_fm, sort_keys=False, allow_unicode=True).strip()
                        new_md = f"---\n{yaml_hdr}\n---\n\n{updated_body}\n" if updated_body else f"---\n{yaml_hdr}\n---\n"
                        write_text_atomic(target, new_md)
                        self._send_json({
                            "filename": target.name,
                            "status": "saved",
                            "uuid": updated_fm.get("uuid"),
                            "content": new_md,
                            "parsed": _parse_note_structured(new_md, target.name),
                        })
                        return

                    if not fm and updates.get("entry_type") in (None, "", "note") and updates.get("type") in (None, "", "note"):
                        old_title, old_body_rest, had_h1 = _split_freeform_markdown(body_md, target.stem)
                        has_title_edit = "situation" in updates and updates["situation"] is not None and str(updates["situation"]).strip() != ""
                        new_title = str(updates["situation"]).strip() if has_title_edit else old_title
                        if "notes" in updates:
                            raw_notes = updates["notes"]
                            new_body = str(raw_notes).strip() if raw_notes is not None else ""
                        else:
                            new_body = old_body_rest
                        if had_h1 or has_title_edit:
                            if new_body.lstrip().startswith("# ") and not new_body.lstrip().startswith("## "):
                                # Avoid duplicating H1 if caller already included an H1 line in notes
                                _, stripped_body, _ = _split_freeform_markdown(new_body, new_title)
                                new_body = stripped_body
                            new_md = f"# {new_title}\n\n{new_body}\n" if new_body else f"# {new_title}\n"
                        else:
                            new_md = f"{new_body}\n" if new_body else ""
                        write_text_atomic(target, new_md)
                        self._send_json({
                            "filename": target.name,
                            "status": "saved",
                            "uuid": None,
                            "content": new_md,
                            "parsed": _parse_note_structured(new_md, target.name),
                        })
                        return

                    entry = markdown_to_entry(existing_content, filename=target.name)
                    db_entry = None
                    if fm.get("uuid") and hasattr(db, "get_entry_by_uuid"):
                        db_entry = db.get_entry_by_uuid(str(fm["uuid"]))
                    elif fm.get("id") is not None:
                        eid = _safe_int(fm.get("id"), None)
                        if eid is not None:
                            db_entry = db.get_entry(eid)

                    if db_entry is not None:
                        entry.id = db_entry.id
                        entry.uuid = db_entry.uuid
                        entry.timestamp = db_entry.timestamp
                        if db_entry.device_id:
                            entry.device_id = db_entry.device_id
                        if entry.technique_details is None:
                            entry.technique_details = db_entry.technique_details
                        if not fm_type and "entry_type" not in updates and "type" not in updates:
                            entry.entry_type = db_entry.entry_type
                    elif not fm:
                        if "entry_type" not in updates and "type" not in updates:
                            entry.entry_type = "note"

                    for str_field in (
                        "situation",
                        "automatic_thought",
                        "evidence_for",
                        "evidence_against",
                        "alternative_thought",
                        "action_plan",
                        "technique_used",
                        "notes",
                    ):
                        if str_field in updates:
                            val = updates[str_field]
                            if val is None or str(val).strip() == "":
                                setattr(entry, str_field, None)
                            else:
                                setattr(entry, str_field, str(val))

                    if "primary_emotion" in updates:
                        val = updates["primary_emotion"]
                        if val is not None and str(val).strip():
                            entry.primary_emotion = str(val).strip()

                    if "entry_type" in updates and updates["entry_type"]:
                        entry.entry_type = str(updates["entry_type"])
                    elif "type" in updates and updates["type"]:
                        entry.entry_type = str(updates["type"])

                    if "initial_mood" in updates:
                        iv = _safe_int(updates["initial_mood"], None)
                        if iv is not None:
                            entry.initial_mood = iv
                    if "emotion_intensity_initial" in updates:
                        iv = _safe_int(updates["emotion_intensity_initial"], None)
                        if iv is not None:
                            entry.emotion_intensity_initial = iv
                    for opt_int in (
                        "final_mood",
                        "emotion_intensity_final",
                        "energy_level",
                        "belief_initial",
                        "belief_final",
                    ):
                        if opt_int in updates:
                            setattr(entry, opt_int, _safe_int(updates[opt_int], None))

                    if "distortions" in updates:
                        entry.distortions = _parse_str_list(updates["distortions"])
                    if "tags" in updates:
                        entry.tags = _parse_str_list(updates["tags"])

                    entry.updated_at = utc_now_iso()

                    orig_auto = getattr(db, "auto_sync_notes", False)
                    try:
                        db.auto_sync_notes = False
                        if db_entry is not None:
                            db.update_entry(entry)
                            saved_entry = db.get_entry(db_entry.id) or entry
                        else:
                            new_id = db.save_entry(entry)
                            saved_entry = db.get_entry(new_id) or entry
                    finally:
                        db.auto_sync_notes = orig_auto

                    new_md = entry_to_markdown(saved_entry)
                    write_text_atomic(target, new_md)
                    self._send_json({
                        "filename": target.name,
                        "status": "saved",
                        "uuid": saved_entry.uuid,
                        "content": new_md,
                        "parsed": _parse_note_structured(new_md, target.name),
                    })
                    return

                if method == "DELETE":
                    if not target.is_file():
                        self._send_json({"error": "Note not found"}, 404)
                        return
                    content = target.read_text(encoding="utf-8")
                    fm, _ = parse_markdown_with_frontmatter(content)
                    note_uuid = fm.get("uuid")
                    note_id = _safe_int(fm.get("id"), None)
                    target.unlink()
                    if note_uuid:
                        entry = db.get_entry_by_uuid(str(note_uuid)) if hasattr(db, "get_entry_by_uuid") else None
                        if entry and entry.id is not None:
                            db.delete_entry(entry.id)
                        elif not hasattr(db, "get_entry_by_uuid"):
                            for existing in db.get_all_entries():
                                if getattr(existing, "uuid", None) == note_uuid:
                                    db.delete_entry(existing.id)
                                    break
                    elif note_id is not None:
                        db.delete_entry(note_id)
                    self._send_json({"status": "deleted", "filename": target.name})
                    return

        # --- Local Settings (never exposed in LAN mode) ---
        if path == "/api/settings/local" and method == "GET":
            with lock:
                self._send_json(_local_settings_payload(db))
                return

        if path == "/api/settings/local" and method in ("POST", "PUT"):
            body = self._read_json_body()
            with lock:
                se = _load_sync_engine()
                cfg = dict(se.get_sync_config(db) or {})
                if isinstance(body.get("git"), dict):
                    git_cur = dict(cfg.get("git") or {})
                    git_in = body["git"]
                    for k in ("repo_dir", "remote_url", "branch", "username", "author_name", "author_email"):
                        if k in git_in and git_in[k] is not None:
                            git_cur[k] = str(git_in[k])
                    if "token" in git_in:
                        if git_in["token"] is not None:
                            git_cur["token"] = str(git_in["token"])
                    elif git_in.get("clear_token"):
                        git_cur["token"] = ""
                    se.save_sync_config(db, {"git": git_cur})

                if isinstance(body.get("ui"), dict):
                    ui_in = body["ui"]
                    ui_cur = _get_ui_preferences(db)
                    if "language" in ui_in and ui_in["language"]:
                        ui_cur["language"] = str(ui_in["language"])
                    if "theme" in ui_in and ui_in["theme"]:
                        ui_cur["theme"] = str(ui_in["theme"])
                    if hasattr(db, "set_sync_meta"):
                        db.set_sync_meta("ui_preferences_json", json.dumps(ui_cur, sort_keys=True))

                self._send_json(_local_settings_payload(db))
                return

        # --- Sync Config & Triggers ---
        if path == "/api/sync/status" and method == "GET":
            with lock:
                se = _load_sync_engine()
                cfg = se.get_sync_config(db)
                data = _redact_sync_config(cfg, _get_device_id(db), _get_device_name(db))
                data["lan_server"] = self.ctx.lan_manager.status()
                self._send_json(data)
                return

        if path == "/api/sync/config" and method == "GET":
            with lock:
                se = _load_sync_engine()
                cfg = se.get_sync_config(db)
                self._send_json(_redact_sync_config(cfg, _get_device_id(db), _get_device_name(db)))
                return

        if path == "/api/sync/config" and method in ("POST", "PUT"):
            body = self._read_json_body()
            with lock:
                se = _load_sync_engine()
                current = dict(se.get_sync_config(db) or {})
                if "device_name" in body and body["device_name"] is not None:
                    current["device_name"] = str(body["device_name"])
                if isinstance(body.get("git"), dict):
                    git_cur = dict(current.get("git") or {})
                    git_in = body["git"]
                    for k in ("repo_dir", "remote_url", "branch", "username", "author_name", "author_email"):
                        if k in git_in:
                            git_cur[k] = git_in[k]
                    if git_in.get("token"):
                        git_cur["token"] = git_in["token"]
                    elif git_in.get("clear_token"):
                        git_cur["token"] = ""
                    current["git"] = git_cur
                if isinstance(body.get("external"), dict):
                    ext_cur = dict(current.get("external") or {})
                    ext_in = body["external"]
                    for k in ("sync_dir", "saf_uri"):
                        if k in ext_in:
                            ext_cur[k] = ext_in[k]
                    current["external"] = ext_cur
                if isinstance(body.get("lan"), dict):
                    lan_cur = dict(current.get("lan") or {})
                    lan_in = body["lan"]
                    if "enabled" in lan_in:
                        lan_cur["enabled"] = bool(lan_in["enabled"])
                    if "port" in lan_in:
                        lan_cur["port"] = _safe_int(lan_in["port"], 14201) or 14201
                    if "peers" in lan_in and isinstance(lan_in["peers"], list):
                        lan_cur["peers"] = [str(p).strip() for p in lan_in["peers"] if str(p).strip()]
                    if lan_in.get("token"):
                        lan_cur["token"] = lan_in["token"]
                    elif lan_in.get("clear_token"):
                        lan_cur["token"] = ""
                    current["lan"] = lan_cur

                se.save_sync_config(db, current)
                saved = se.get_sync_config(db)
                self._send_json(_redact_sync_config(saved, _get_device_id(db), _get_device_name(db)))
                return

        if path == "/api/sync" and method == "POST":
            with lock:
                stats = sync_notes_with_db(db, db.notes_dir)
                if "removed" not in stats:
                    stats["removed"] = 0
                self._send_json({"status": "synced", "stats": stats})
                return

        if path == "/api/sync/git" and method == "POST":
            body = self._read_json_body()
            with lock:
                se = _load_sync_engine()
                cfg = se.get_sync_config(db)
                git_cfg = dict(cfg.get("git") or {})
                repo_dir = body.get("repo_dir") or git_cfg.get("repo_dir")
                if not repo_dir:
                    self._send_json({"error": "repo_dir is required for Git sync"}, 400)
                    return
                remote_url = body.get("remote_url") if "remote_url" in body else git_cfg.get("remote_url")
                branch = body.get("branch") or git_cfg.get("branch") or "main"
                username = body.get("username") if "username" in body else git_cfg.get("username")
                token = body.get("token") or git_cfg.get("token")
                author_name = body.get("author_name") if "author_name" in body else git_cfg.get("author_name")
                author_email = body.get("author_email") if "author_email" in body else git_cfg.get("author_email")

                res = _call_with_supported_kwargs(
                    se.sync_git,
                    db,
                    Path(repo_dir),
                    remote_url=remote_url or None,
                    branch=branch,
                    notes_dir=db.notes_dir,
                    username=username or None,
                    token=token or None,
                    author_name=author_name or None,
                    author_email=author_email or None,
                )
                last_sync = dict(cfg.get("last_sync") or {})
                last_sync["git"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
                cfg["last_sync"] = last_sync
                se.save_sync_config(db, cfg)

                out = {
                    "status": "synced",
                    "exported": res.get("exported", 0) if isinstance(res, dict) else 0,
                    "imported": res.get("imported", 0) if isinstance(res, dict) else 0,
                    "conflicts_resolved": res.get("conflicts_resolved", 0) if isinstance(res, dict) else 0,
                    "pushed": bool(res.get("pushed", False)) if isinstance(res, dict) else False,
                    "commit": res.get("commit") if isinstance(res, dict) else None,
                }
                self._send_json(out)
                return

        if path == "/api/sync/external" and method == "POST":
            body = self._read_json_body()
            with lock:
                se = _load_sync_engine()
                cfg = se.get_sync_config(db)
                ext_cfg = dict(cfg.get("external") or {})
                sync_dir = body.get("sync_dir") or ext_cfg.get("sync_dir")
                if not sync_dir:
                    self._send_json({"error": "sync_dir is required for external folder sync"}, 400)
                    return

                res = _call_with_supported_kwargs(
                    se.sync_external_folder,
                    db,
                    Path(sync_dir),
                    notes_dir=db.notes_dir,
                )
                last_sync = dict(cfg.get("last_sync") or {})
                last_sync["external"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
                cfg["last_sync"] = last_sync
                se.save_sync_config(db, cfg)

                out = {
                    "status": "synced",
                    "exported": res.get("exported", 0) if isinstance(res, dict) else 0,
                    "imported": res.get("imported", 0) if isinstance(res, dict) else 0,
                    "updated": res.get("updated", 0) if isinstance(res, dict) else 0,
                    "conflicts_resolved": res.get("conflicts_resolved", 0) if isinstance(res, dict) else 0,
                    "tombstones_applied": res.get("tombstones_applied", 0) if isinstance(res, dict) else 0,
                }
                self._send_json(out)
                return

        if path == "/api/sync/lan/status" and method == "GET":
            self._send_json(self.ctx.lan_manager.status())
            return

        if path in ("/api/sync/lan/server", "/api/sync/lan/toggle") and method == "POST":
            body = self._read_json_body()
            enabled = bool(_safe_bool(body.get("enabled"), True))
            with lock:
                se = _load_sync_engine()
                cfg = se.get_sync_config(db)
                lan_cfg = dict(cfg.get("lan") or {})
                port = _safe_int(body.get("port"), _safe_int(lan_cfg.get("port"), 14201))
                if port is None:
                    port = 14201
                token = body.get("token") if "token" in body else lan_cfg.get("token")
                if enabled:
                    status = self.ctx.lan_manager.start(port=port, token=token)
                    lan_cfg["port"] = status["port"]
                else:
                    status = self.ctx.lan_manager.stop()
                lan_cfg["enabled"] = enabled
                if "token" in body:
                    lan_cfg["token"] = body.get("token") or ""
                cfg["lan"] = lan_cfg
                se.save_sync_config(db, cfg)
                self._send_json(status)
                return

        if path == "/api/sync/lan/peers" and method == "GET":
            self._send_json({"peers": self.ctx.lan_manager.get_discovered_peers()})
            return

        if path == "/api/sync/lan/sync" and method == "POST":
            body = self._read_json_body()
            peer_url = body.get("peer_url")
            if not peer_url:
                self._send_json({"error": "peer_url is required"}, 400)
                return
            token = body.get("token")
            with lock:
                se = _load_sync_engine()
                cfg = se.get_sync_config(db)
                if not token:
                    token = (cfg.get("lan") or {}).get("token") or None
                res = _call_with_supported_kwargs(
                    se.sync_with_lan_peer,
                    db,
                    peer_url,
                    token=token,
                )
                last_sync = dict(cfg.get("last_sync") or {})
                last_sync["lan"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
                cfg["last_sync"] = last_sync
                se.save_sync_config(db, cfg)

                out = {
                    "status": "synced",
                    "pulled": res.get("pulled", 0) if isinstance(res, dict) else 0,
                    "pushed": res.get("pushed", 0) if isinstance(res, dict) else 0,
                    "conflicts_resolved": res.get("conflicts_resolved", 0) if isinstance(res, dict) else 0,
                }
                self._send_json(out)
                return

        self._send_json({"error": f"Unknown API endpoint: {method} {path}"}, 404)


class _ThreadingLeaheHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, server_address: Tuple[str, int], leahe_server: "LeaheHttpServer"):
        self.leahe_server = leahe_server
        super().__init__(server_address, _LeaheRequestHandler)


class LeaheHttpServer:
    """Embedded HTTP server providing the local REST API, LAN sync v1, and static GUI."""

    def __init__(
        self,
        db_path: Optional[Path] = None,
        notes_dir: Optional[Path] = None,
        host: str = "127.0.0.1",
        port: int = 14200,
        lan_mode: bool = False,
        lan_token: Optional[str] = None,
        dist_dir: Optional[Path] = None,
        db: Optional[Database] = None,
        lock: Optional[threading.RLock] = None,
    ):
        self.host = host
        self.requested_port = port
        self.port = port
        self.lan_mode = lan_mode
        self.lan_token = lan_token.strip() if isinstance(lan_token, str) and lan_token.strip() else None
        self.dist_dir = Path(dist_dir) if dist_dir is not None else DEFAULT_DIST_DIR
        self.lock = lock or threading.RLock()

        if db is not None:
            self.db = db
        else:
            self.db = Database(db_path=db_path, notes_dir=notes_dir)

        self.lan_manager = LanServerManager(self.db, lock=self.lock)
        self._httpd: Optional[_ThreadingLeaheHTTPServer] = None
        self._thread: Optional[threading.Thread] = None
        self.running = False

    @property
    def url(self) -> str:
        connect_host = "127.0.0.1" if self.host == "0.0.0.0" else self.host
        return f"http://{connect_host}:{self.port}"

    def start(self) -> "LeaheHttpServer":
        if self.running:
            return self
        self._httpd = _ThreadingLeaheHTTPServer((self.host, self.requested_port), self)
        self.port = int(self._httpd.server_port)
        self.running = True
        self._thread = threading.Thread(
            target=self._httpd.serve_forever,
            name=f"leahe-http-{self.port}",
            daemon=True,
        )
        self._thread.start()
        return self

    def stop(self) -> None:
        self.running = False
        if not self.lan_mode:
            try:
                self.lan_manager.stop()
            except Exception:
                pass
        if self._httpd is not None:
            try:
                self._httpd.shutdown()
            except Exception:
                pass
            try:
                self._httpd.server_close()
            except Exception:
                pass
            self._httpd = None
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=2.0)
        self._thread = None

    def serve_forever(self) -> None:
        if not self.running:
            self.start()
        if self._thread is not None:
            self._thread.join()

    def __enter__(self) -> "LeaheHttpServer":
        return self.start()

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        self.stop()

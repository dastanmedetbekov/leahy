"""Multi-method synchronization engine for Leahe (External Folder, Git, LAN Peer).

Implements deterministic Last-Write-Wins (LWW) reconciliation over canonical
JSON envelopes (`records/<entity>/<uuid>.json`) and Markdown notes.
Strictly NO emojis.
"""

import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .burns_methods import BURNS_METHODS
from .cbt_data import COGNITIVE_DISTORTIONS, STANDARD_EMOTIONS
from .das import DAS_QUESTIONS, DOMAIN_ANTIDOTES
from .database import Database, ENTITY_TO_TABLE
from .models import MoodEntry, generate_uuid, normalize_utc_timestamp, utc_now_iso
from .notes import (
    delete_note_by_uuid,
    entry_to_markdown,
    markdown_to_entry,
    parse_markdown_with_frontmatter,
    save_note_file,
    save_sync_note_file,
    sync_notes_with_db,
    write_text_atomic,
)

TOPOLOGICAL_ORDER: List[str] = [
    "entry",
    "task",
    "das",
    "experiment",
    "ladder",
    "action",
    "exposure_step",
]

DEFAULT_LAN_PORT = 14201
DEFAULT_DISCOVERY_PORT = 14202


def lww_key(updated_at: Optional[str], device_id: Optional[str]) -> Tuple[str, str]:
    """Return lexicographical LWW comparison key (normalized_utc_ts, device_id)."""
    return (normalize_utc_timestamp(updated_at), str(device_id or ""))


def is_newer_lww(
    cand_updated_at: Optional[str],
    cand_device_id: Optional[str],
    curr_updated_at: Optional[str],
    curr_device_id: Optional[str],
) -> bool:
    """Return True if candidate is strictly newer than current under LWW."""
    return lww_key(cand_updated_at, cand_device_id) > lww_key(curr_updated_at, curr_device_id)


def write_json_atomic(file_path: Path, data: Any) -> None:
    """Write canonical sorted JSON (2-space indent, trailing newline) atomically."""
    file_path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, sort_keys=True, indent=2, ensure_ascii=False) + "\n"
    tmp_name = f".tmp.{file_path.stem}.{os.getpid()}.{generate_uuid()[:8]}"
    tmp_path = file_path.parent / tmp_name
    try:
        with open(tmp_path, "w", encoding="utf-8") as fh:
            fh.write(text)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_path, file_path)
    finally:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def get_or_create_device_id(db: Database) -> str:
    """Return the stable device_id for this database store."""
    return db.get_device_id()


def _default_sync_config(db: Database) -> Dict[str, Any]:
    return {
        "device_id": db.get_device_id(),
        "device_name": socket.gethostname() or "linux-desktop",
        "git": {
            "repo_dir": "",
            "remote_url": "",
            "branch": "main",
            "username": "",
            "author_name": "",
            "author_email": "",
            "token": "",
            "has_token": False,
        },
        "external": {
            "sync_dir": "",
            "saf_uri": "",
        },
        "lan": {
            "enabled": False,
            "port": DEFAULT_LAN_PORT,
            "token": "",
            "has_token": False,
            "peers": [],
        },
        "last_sync": {
            "git": None,
            "external": None,
            "lan": None,
        },
    }


def get_sync_config(db: Database) -> Dict[str, Any]:
    """Load persisted sync configuration merged with defaults."""
    cfg = _default_sync_config(db)
    raw = db.get_sync_meta("sync_config_json")
    if raw:
        try:
            saved = json.loads(raw)
            if isinstance(saved, dict):
                if saved.get("device_name"):
                    cfg["device_name"] = str(saved["device_name"])
                for section in ("git", "external", "lan", "last_sync"):
                    if isinstance(saved.get(section), dict):
                        cfg[section].update(saved[section])
        except Exception:
            pass
    cfg["device_id"] = db.get_device_id()
    cfg["git"]["has_token"] = bool(cfg["git"].get("token"))
    cfg["lan"]["has_token"] = bool(cfg["lan"].get("token"))
    return cfg


def save_sync_config(db: Database, updates: Dict[str, Any]) -> Dict[str, Any]:
    """Merge and persist sync configuration updates in sync_meta."""
    cfg = get_sync_config(db)
    if "device_name" in updates and updates["device_name"] is not None:
        cfg["device_name"] = str(updates["device_name"])
    for section in ("git", "external", "lan", "last_sync"):
        if isinstance(updates.get(section), dict):
            sec_updates = dict(updates[section])
            sec_updates.pop("has_token", None)
            cfg[section].update(sec_updates)
    cfg["git"]["has_token"] = bool(cfg["git"].get("token"))
    cfg["lan"]["has_token"] = bool(cfg["lan"].get("token"))
    db.set_sync_meta("sync_config_json", json.dumps(cfg, sort_keys=True))
    return cfg


def _record_last_sync(db: Database, channel: str, ts: Optional[str] = None) -> None:
    cfg = get_sync_config(db)
    cfg["last_sync"][channel] = ts or utc_now_iso()
    db.set_sync_meta("sync_config_json", json.dumps(cfg, sort_keys=True))


def export_sync_manifest(db: Database) -> Dict[str, Any]:
    """Return sync manifest payload suitable for LAN / manifest export."""
    return {
        "device_id": db.get_device_id(),
        "records": db.get_sync_manifest(),
    }


def apply_sync_envelopes(
    db: Database,
    envelopes: List[Dict[str, Any]],
    sync_local_notes: bool = True,
) -> Dict[str, int]:
    """Merge incoming canonical envelopes into local DB using deterministic LWW."""
    stats = {
        "accepted": len(envelopes),
        "imported": 0,
        "updated": 0,
        "tombstones_applied": 0,
        "conflicts_resolved": 0,
    }
    if not envelopes:
        return stats

    # Deduplicate incoming batch by LWW
    best_by_key: Dict[Tuple[str, str], Dict[str, Any]] = {}
    for env in envelopes:
        et = env.get("entity_type")
        uid = env.get("uuid")
        if et not in ENTITY_TO_TABLE or not uid:
            continue
        k = (et, uid)
        if k not in best_by_key:
            best_by_key[k] = env
        else:
            prev = best_by_key[k]
            if is_newer_lww(
                env.get("updated_at"),
                env.get("device_id"),
                prev.get("updated_at"),
                prev.get("device_id"),
            ):
                best_by_key[k] = env
                stats["conflicts_resolved"] += 1

    local_manifest = db.get_sync_manifest()
    order_idx = {et: i for i, et in enumerate(TOPOLOGICAL_ORDER)}
    ordered_envs = sorted(
        best_by_key.values(),
        key=lambda e: (order_idx.get(e["entity_type"], 99), e["uuid"]),
    )

    changed_entry_uuids: List[str] = []
    deleted_entry_uuids: List[str] = []

    for env in ordered_envs:
        et = env["entity_type"]
        uid = env["uuid"]
        m_key = f"{et}:{uid}"
        local_meta = local_manifest.get(m_key)

        should_apply = False
        if local_meta is None:
            should_apply = True
        elif is_newer_lww(
            env.get("updated_at"),
            env.get("device_id"),
            local_meta.get("updated_at"),
            local_meta.get("device_id"),
        ):
            should_apply = True
            if local_meta.get("device_id") != env.get("device_id") or local_meta.get("updated_at") != env.get("updated_at"):
                stats["conflicts_resolved"] += 1

        if not should_apply:
            continue

        outcome = db.upsert_sync_record(env)
        if outcome == "inserted":
            stats["imported"] += 1
        elif outcome == "updated":
            stats["updated"] += 1
        elif outcome == "deleted":
            stats["tombstones_applied"] += 1

        if et == "entry":
            if env.get("deleted"):
                deleted_entry_uuids.append(uid)
            else:
                changed_entry_uuids.append(uid)

    if sync_local_notes and db.auto_sync_notes and db.notes_dir:
        notes_path = Path(db.notes_dir)
        for uid in deleted_entry_uuids:
            try:
                delete_note_by_uuid(uid, notes_path)
            except Exception:
                pass
        for uid in changed_entry_uuids:
            try:
                entry = db.get_entry_by_uuid(uid)
                if entry:
                    save_note_file(entry, notes_path)
            except Exception:
                pass

    return stats


def _ensure_sync_dir_layout(sync_dir: Path) -> None:
    for et in ENTITY_TO_TABLE:
        (sync_dir / "records" / et).mkdir(parents=True, exist_ok=True)
    (sync_dir / "notes").mkdir(parents=True, exist_ok=True)


def _scan_record_files(sync_dir: Path) -> Tuple[Dict[Tuple[str, str], Dict[str, Any]], Dict[Tuple[str, str], List[Path]]]:
    """Scan records/<entity>/*.json including Syncthing conflict files, picking LWW winner per (entity, uuid)."""
    winners: Dict[Tuple[str, str], Dict[str, Any]] = {}
    conflict_files: Dict[Tuple[str, str], List[Path]] = {}
    records_root = sync_dir / "records"
    if not records_root.exists():
        return winners, conflict_files

    for et in ENTITY_TO_TABLE:
        et_dir = records_root / et
        if not et_dir.exists():
            continue
        for p in sorted(et_dir.glob("*.json")):
            if p.name.startswith(".tmp."):
                continue
            try:
                data = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                continue
            if not isinstance(data, dict):
                continue
            rec_et = data.get("entity_type") or et
            uid = data.get("uuid")
            if not uid:
                stem = p.stem.split(".sync-conflict-")[0]
                uid = stem
                data["uuid"] = uid
            data["entity_type"] = rec_et
            key = (rec_et, uid)
            is_conflict = ".sync-conflict-" in p.name
            if is_conflict:
                conflict_files.setdefault(key, []).append(p)
            if key not in winners:
                winners[key] = data
            else:
                curr = winners[key]
                if is_newer_lww(
                    data.get("updated_at"),
                    data.get("device_id"),
                    curr.get("updated_at"),
                    curr.get("device_id"),
                ):
                    winners[key] = data

    return winners, conflict_files


def _reconcile_folder_records_and_notes(
    db: Database,
    sync_dir: Path,
    notes_dir: Optional[Path] = None,
) -> Dict[str, int]:
    """Reconcile canonical records/<entity>/<uuid>.json and notes/ with DB via LWW."""
    _ensure_sync_dir_layout(sync_dir)
    stats = {
        "exported": 0,
        "imported": 0,
        "updated": 0,
        "conflicts_resolved": 0,
        "tombstones_applied": 0,
    }

    local_notes_dir = Path(notes_dir) if notes_dir else (Path(db.notes_dir) if db.notes_dir else None)
    if local_notes_dir and local_notes_dir.exists():
        sync_notes_with_db(db, local_notes_dir)

    disk_winners, conflict_files = _scan_record_files(sync_dir)
    db_envelopes = db.export_sync_records(include_deleted=True)
    db_by_key: Dict[Tuple[str, str], Dict[str, Any]] = {
        (env["entity_type"], env["uuid"]): env for env in db_envelopes
    }

    to_apply: List[Dict[str, Any]] = []
    to_write_disk: List[Dict[str, Any]] = []

    all_keys = set(disk_winners.keys()) | set(db_by_key.keys())
    for key in sorted(all_keys):
        disk_env = disk_winners.get(key)
        db_env = db_by_key.get(key)
        has_conflicts = bool(conflict_files.get(key))

        if disk_env and not db_env:
            to_apply.append(disk_env)
            if has_conflicts:
                to_write_disk.append(disk_env)
        elif db_env and not disk_env:
            to_write_disk.append(db_env)
        elif disk_env and db_env:
            if is_newer_lww(
                disk_env.get("updated_at"),
                disk_env.get("device_id"),
                db_env.get("updated_at"),
                db_env.get("device_id"),
            ):
                to_apply.append(disk_env)
                if has_conflicts:
                    to_write_disk.append(disk_env)
            elif is_newer_lww(
                db_env.get("updated_at"),
                db_env.get("device_id"),
                disk_env.get("updated_at"),
                disk_env.get("device_id"),
            ):
                to_write_disk.append(db_env)
            elif has_conflicts:
                to_write_disk.append(disk_env)

        if has_conflicts:
            stats["conflicts_resolved"] += len(conflict_files[key])

    if to_apply:
        apply_stats = apply_sync_envelopes(db, to_apply, sync_local_notes=False)
        stats["imported"] += apply_stats["imported"]
        stats["updated"] += apply_stats["updated"]
        stats["tombstones_applied"] += apply_stats["tombstones_applied"]

    for env in to_write_disk:
        target = sync_dir / "records" / env["entity_type"] / f"{env['uuid']}.json"
        write_json_atomic(target, env)
        stats["exported"] += 1

    # Remove resolved Syncthing conflict JSON files
    for key, paths in conflict_files.items():
        canonical = sync_dir / "records" / key[0] / f"{key[1]}.json"
        if not canonical.exists() and key in disk_winners:
            write_json_atomic(canonical, disk_winners[key])
        for cp in paths:
            try:
                if cp.exists():
                    cp.unlink()
            except OSError:
                pass

    # Reconcile <sync_dir>/notes/ (YYYY-MM-DD-<slug>-<uuid8>.md)
    sync_notes_dir = sync_dir / "notes"
    # Handle any Syncthing conflict .md files in <sync_dir>/notes/
    for cp in sorted(sync_notes_dir.glob("*.sync-conflict-*.md")):
        try:
            content = cp.read_text(encoding="utf-8")
            fm, _ = parse_markdown_with_frontmatter(content)
            fm_uuid = fm.get("uuid")
            if fm_uuid:
                existing = db.get_entry_by_uuid(str(fm_uuid), include_deleted=True)
                if existing and not existing.deleted:
                    fm_upd = fm.get("updated_at")
                    if fm_upd and is_newer_lww(fm_upd, fm.get("device_id"), existing.updated_at, existing.device_id):
                        parsed = markdown_to_entry(content, filename=cp.name)
                        parsed.id = existing.id
                        parsed.uuid = existing.uuid
                        db.update_entry(parsed)
                        env = db.export_sync_records(entity_type="entry", include_deleted=True)
                        for item in env:
                            if item["uuid"] == parsed.uuid:
                                write_json_atomic(sync_dir / "records" / "entry" / f"{parsed.uuid}.json", item)
                                break
                        stats["updated"] += 1
            cp.unlink()
            stats["conflicts_resolved"] += 1
        except Exception:
            continue

    # Import brand-new .md notes added directly to <sync_dir>/notes/
    all_entry_envs = {env["uuid"]: env for env in db.export_sync_records(entity_type="entry", include_deleted=True)}
    for md_path in sorted(sync_notes_dir.glob("*.md")):
        if ".sync-conflict-" in md_path.name or md_path.name.startswith(".tmp."):
            continue
        try:
            content = md_path.read_text(encoding="utf-8")
            fm, _ = parse_markdown_with_frontmatter(content)
            fm_uuid = fm.get("uuid")
            if fm_uuid and str(fm_uuid) in all_entry_envs:
                env = all_entry_envs[str(fm_uuid)]
                if env["deleted"]:
                    md_path.unlink()
                    continue
                fm_upd = fm.get("updated_at")
                if fm_upd and is_newer_lww(fm_upd, fm.get("device_id"), env["updated_at"], env["device_id"]):
                    db_entry = db.get_entry_by_uuid(str(fm_uuid))
                    if db_entry:
                        parsed = markdown_to_entry(content, filename=md_path.name)
                        parsed.id = db_entry.id
                        parsed.uuid = db_entry.uuid
                        db.update_entry(parsed)
                        for item in db.export_sync_records(entity_type="entry", include_deleted=True):
                            if item["uuid"] == parsed.uuid:
                                write_json_atomic(sync_dir / "records" / "entry" / f"{parsed.uuid}.json", item)
                                break
                        stats["updated"] += 1
            elif not fm_uuid or str(fm_uuid) not in all_entry_envs:
                parsed = markdown_to_entry(content, filename=md_path.name)
                if fm_uuid:
                    parsed.uuid = str(fm_uuid)
                parsed.id = None
                db.save_entry(parsed)
                for item in db.export_sync_records(entity_type="entry", include_deleted=True):
                    if item["uuid"] == parsed.uuid:
                        write_json_atomic(sync_dir / "records" / "entry" / f"{parsed.uuid}.json", item)
                        break
                save_sync_note_file(parsed, sync_notes_dir)
                if md_path.exists() and md_path.name != save_sync_note_file(parsed, sync_notes_dir).name:
                    try:
                        md_path.unlink()
                    except OSError:
                        pass
                stats["imported"] += 1
        except Exception:
            continue

    # Sync active entries to <sync_dir>/notes/ and unlink tombstones
    active_entries = db.get_all_entries()
    for entry in active_entries:
        try:
            target = sync_notes_dir / f"{entry.parsed_datetime.strftime('%Y-%m-%d')}-{entry.uuid[:8]}.md"
            save_sync_note_file(entry, sync_notes_dir)
        except Exception:
            pass
    for env in db.export_sync_records(entity_type="entry", include_deleted=True):
        if env.get("deleted"):
            delete_note_by_uuid(env["uuid"], sync_notes_dir)

    # Sync local ~/Notes if configured
    if local_notes_dir:
        sync_notes_with_db(db, local_notes_dir)

    # Update manifest.json
    manifest_data = {
        "schema_version": 1,
        "record_count": len(db.get_sync_manifest()),
    }
    write_json_atomic(sync_dir / "manifest.json", manifest_data)
    return stats


def sync_external_folder(
    db: Database,
    sync_dir: Path,
    notes_dir: Optional[Path] = None,
) -> Dict[str, int]:
    """Synchronize local DB with a portable external folder (Syncthing/Nextcloud/Dropbox)."""
    target_dir = Path(sync_dir)
    stats = _reconcile_folder_records_and_notes(db, target_dir, notes_dir=notes_dir)
    _record_last_sync(db, "external")
    return stats


# --- Git Synchronization ---

def _sanitize_git_error(text: str, secrets: Optional[List[str]] = None) -> str:
    """Redact credentials and tokens from git command error text."""
    out = str(text or "")
    for secret in secrets or []:
        if secret:
            out = out.replace(secret, "***")
    out = re.sub(r"(https?://)([^/\s:@]+:[^/\s@]+@)", r"\1***@", out)
    return out


def _run_git(
    repo_dir: Path,
    args: List[str],
    env_extra: Optional[Dict[str, str]] = None,
    check: bool = True,
    redact_secrets: Optional[List[str]] = None,
) -> subprocess.CompletedProcess:
    git_bin = shutil.which("git") or "/usr/bin/git"
    env = os.environ.copy()
    env.setdefault("GIT_TERMINAL_PROMPT", "0")
    if env_extra:
        env.update(env_extra)
    proc = subprocess.run(
        [git_bin] + args,
        cwd=str(repo_dir),
        env=env,
        capture_output=True,
        text=True,
    )
    if check and proc.returncode != 0:
        detail = _sanitize_git_error(proc.stderr.strip() or proc.stdout.strip(), redact_secrets)
        cmd_str = _sanitize_git_error(" ".join(args), redact_secrets)
        raise RuntimeError(f"git {cmd_str} failed: {detail}")
    return proc


def _resolve_git_conflicts(repo_dir: Path) -> int:
    """Resolve conflicted files in a git merge deterministically via LWW."""
    diff_proc = _run_git(repo_dir, ["diff", "--name-only", "--diff-filter=U"], check=False)
    conflicted_files = [line.strip() for line in diff_proc.stdout.splitlines() if line.strip()]
    resolved = 0

    for rel_path in conflicted_files:
        full_path = repo_dir / rel_path
        ours_proc = _run_git(repo_dir, ["show", f":2:{rel_path}"], check=False)
        theirs_proc = _run_git(repo_dir, ["show", f":3:{rel_path}"], check=False)

        if rel_path.startswith("records/") and rel_path.endswith(".json"):
            winner_data = None
            candidates = []
            for p in (ours_proc, theirs_proc):
                if p.returncode == 0 and p.stdout.strip():
                    try:
                        candidates.append(json.loads(p.stdout))
                    except Exception:
                        pass
            for cand in candidates:
                if winner_data is None:
                    winner_data = cand
                elif is_newer_lww(
                    cand.get("updated_at"),
                    cand.get("device_id"),
                    winner_data.get("updated_at"),
                    winner_data.get("device_id"),
                ):
                    winner_data = cand
            if winner_data is not None:
                write_json_atomic(full_path, winner_data)
                _run_git(repo_dir, ["add", rel_path])
                resolved += 1
                continue

        if rel_path.startswith("notes/") and rel_path.endswith(".md"):
            winner_text = None
            winner_key: Optional[Tuple[str, str]] = None
            for p in (ours_proc, theirs_proc):
                if p.returncode == 0 and p.stdout.strip():
                    fm, _ = parse_markdown_with_frontmatter(p.stdout)
                    key = lww_key(fm.get("updated_at"), fm.get("device_id"))
                    if winner_key is None or key > winner_key:
                        winner_key = key
                        winner_text = p.stdout
            if winner_text is not None:
                write_text_atomic(full_path, winner_text)
                _run_git(repo_dir, ["add", rel_path])
                resolved += 1
                continue

        if rel_path == "manifest.json":
            if ours_proc.returncode == 0 and ours_proc.stdout.strip():
                full_path.write_text(ours_proc.stdout, encoding="utf-8")
                _run_git(repo_dir, ["add", rel_path])
                resolved += 1
                continue

        # Generic fallback: prefer ours if available else theirs
        if ours_proc.returncode == 0:
            full_path.write_text(ours_proc.stdout, encoding="utf-8")
        elif theirs_proc.returncode == 0:
            full_path.write_text(theirs_proc.stdout, encoding="utf-8")
        _run_git(repo_dir, ["add", rel_path])
        resolved += 1

    return resolved


def _sync_git_dulwich_fallback(
    db: Database,
    repo_dir: Path,
    branch: str = "main",
    notes_dir: Optional[Path] = None,
    author_name: Optional[str] = None,
    author_email: Optional[str] = None,
) -> Dict[str, Any]:
    """Local repository commit fallback using dulwich when /usr/bin/git is absent."""
    from dulwich.repo import Repo
    from dulwich import porcelain

    if not (repo_dir / ".git").exists():
        repo = Repo.init(str(repo_dir))
    else:
        repo = Repo(str(repo_dir))

    stats = _reconcile_folder_records_and_notes(db, repo_dir, notes_dir=notes_dir)
    porcelain.add(repo, paths=[str(repo_dir)])
    clean_name = (author_name or "").strip() or "Leahe Sync"
    clean_email = (author_email or "").strip() or "sync@leahe.local"
    identity_bytes = f"{clean_name} <{clean_email}>".encode("utf-8")
    commit_sha = porcelain.commit(
        repo,
        message=f"leahe sync: {db.get_device_id()} {utc_now_iso()}".encode("utf-8"),
        author=identity_bytes,
        committer=identity_bytes,
    )
    _record_last_sync(db, "git")
    return {
        "status": "synced",
        **stats,
        "pushed": False,
        "commit": commit_sha.decode("ascii") if isinstance(commit_sha, bytes) else str(commit_sha),
    }


def sync_git(
    db: Database,
    repo_dir: Path,
    remote_url: Optional[str] = None,
    branch: str = "main",
    notes_dir: Optional[Path] = None,
    username: Optional[str] = None,
    token: Optional[str] = None,
    author_name: Optional[str] = None,
    author_email: Optional[str] = None,
) -> Dict[str, Any]:
    """Synchronize local DB with a Git repository (and optional remote)."""
    repo_dir = Path(repo_dir)
    repo_dir.mkdir(parents=True, exist_ok=True)

    git_bin = shutil.which("git") or ("/usr/bin/git" if Path("/usr/bin/git").exists() else None)
    if not git_bin:
        return _sync_git_dulwich_fallback(
            db,
            repo_dir,
            branch=branch,
            notes_dir=notes_dir,
            author_name=author_name,
            author_email=author_email,
        )

    askpass_script: Optional[Path] = None
    git_env: Dict[str, str] = {"GIT_TERMINAL_PROMPT": "0"}
    if token:
        fd, script_path = tempfile.mkstemp(prefix="leahe_askpass_", suffix=".sh")
        os.close(fd)
        askpass_script = Path(script_path)
        uname = username or "git"
        git_env["LEAHE_GIT_USERNAME"] = uname
        git_env["LEAHE_GIT_TOKEN"] = token
        askpass_script.write_text(
            "#!/bin/sh\n"
            "case \"$1\" in\n"
            "  *Username*) printf '%s\\n' \"$LEAHE_GIT_USERNAME\" ;;\n"
            "  *) printf '%s\\n' \"$LEAHE_GIT_TOKEN\" ;;\n"
            "esac\n",
            encoding="utf-8",
        )
        os.chmod(askpass_script, 0o700)
        git_env["GIT_ASKPASS"] = str(askpass_script)

    try:
        if not (repo_dir / ".git").exists():
            init_proc = _run_git(repo_dir, ["init", "-b", branch], check=False)
            if init_proc.returncode != 0:
                _run_git(repo_dir, ["init"])
                _run_git(repo_dir, ["checkout", "-B", branch])

        # Ensure git identity exists locally (unconditionally apply configured author_name / author_email when non-blank)
        clean_author_name = (author_name or "").strip()
        if clean_author_name:
            _run_git(repo_dir, ["config", "user.name", clean_author_name])
        else:
            name_proc = _run_git(repo_dir, ["config", "user.name"], check=False)
            if name_proc.returncode != 0 or not name_proc.stdout.strip():
                _run_git(repo_dir, ["config", "user.name", "Leahe Sync"])

        clean_author_email = (author_email or "").strip()
        if clean_author_email:
            _run_git(repo_dir, ["config", "user.email", clean_author_email])
        else:
            email_proc = _run_git(repo_dir, ["config", "user.email"], check=False)
            if email_proc.returncode != 0 or not email_proc.stdout.strip():
                _run_git(repo_dir, ["config", "user.email", "sync@leahe.local"])

        # Configure remote if specified
        if remote_url:
            rem_proc = _run_git(repo_dir, ["remote", "get-url", "origin"], check=False)
            if rem_proc.returncode != 0:
                _run_git(repo_dir, ["remote", "add", "origin", remote_url])
            elif rem_proc.stdout.strip() != remote_url:
                _run_git(repo_dir, ["remote", "set-url", "origin", remote_url])

        has_remote = _run_git(repo_dir, ["remote", "get-url", "origin"], check=False).returncode == 0

        # Step 1: Reconcile working tree and local DB, export canonical files
        stats = _reconcile_folder_records_and_notes(db, repo_dir, notes_dir=notes_dir)

        # Stage and commit local changes if dirty (or if repo has no HEAD yet)
        has_head = _run_git(repo_dir, ["rev-parse", "--verify", "HEAD"], check=False).returncode == 0
        status_proc = _run_git(repo_dir, ["status", "--porcelain"])
        if status_proc.stdout.strip() or not has_head:
            _run_git(repo_dir, ["add", "-A"])
            _run_git(
                repo_dir,
                [
                    "commit",
                    "--allow-empty",
                    "-m",
                    f"leahe sync: {db.get_device_id()} {utc_now_iso()}",
                ],
            )

        pushed = False
        redact_list = [token] if token else None
        if has_remote:
            # Fetch remote branch (gracefully handle empty remote)
            fetch_proc = _run_git(repo_dir, ["fetch", "origin", branch], env_extra=git_env, check=False, redact_secrets=redact_list)
            remote_ref_exists = (
                fetch_proc.returncode == 0
                and _run_git(repo_dir, ["rev-parse", "--verify", f"origin/{branch}"], check=False).returncode == 0
            )
            if remote_ref_exists:
                merge_proc = _run_git(
                    repo_dir,
                    ["merge", "--no-edit", "--allow-unrelated-histories", f"origin/{branch}"],
                    check=False,
                )
                if merge_proc.returncode != 0:
                    resolved_count = _resolve_git_conflicts(repo_dir)
                    stats["conflicts_resolved"] += resolved_count
                    _run_git(repo_dir, ["commit", "--no-edit"])

                # Reconcile merged repo state into local DB
                post_stats = _reconcile_folder_records_and_notes(db, repo_dir, notes_dir=notes_dir)
                stats["exported"] += post_stats["exported"]
                stats["imported"] += post_stats["imported"]
                stats["updated"] += post_stats["updated"]
                stats["conflicts_resolved"] += post_stats["conflicts_resolved"]
                stats["tombstones_applied"] += post_stats["tombstones_applied"]

                if _run_git(repo_dir, ["status", "--porcelain"]).stdout.strip():
                    _run_git(repo_dir, ["add", "-A"])
                    _run_git(repo_dir, ["commit", "-m", f"leahe sync post-merge: {db.get_device_id()}"])

            # Push to remote (with single non-fast-forward retry)
            push_proc = _run_git(repo_dir, ["push", "-u", "origin", branch], env_extra=git_env, check=False, redact_secrets=redact_list)
            if push_proc.returncode != 0:
                _run_git(repo_dir, ["fetch", "origin", branch], env_extra=git_env, check=False, redact_secrets=redact_list)
                if _run_git(repo_dir, ["rev-parse", "--verify", f"origin/{branch}"], check=False).returncode == 0:
                    m2 = _run_git(
                        repo_dir,
                        ["merge", "--no-edit", "--allow-unrelated-histories", f"origin/{branch}"],
                        check=False,
                    )
                    if m2.returncode != 0:
                        stats["conflicts_resolved"] += _resolve_git_conflicts(repo_dir)
                        _run_git(repo_dir, ["commit", "--no-edit"])
                    post2 = _reconcile_folder_records_and_notes(db, repo_dir, notes_dir=notes_dir)
                    stats["imported"] += post2["imported"]
                    stats["updated"] += post2["updated"]
                    stats["tombstones_applied"] += post2["tombstones_applied"]
                    if _run_git(repo_dir, ["status", "--porcelain"]).stdout.strip():
                        _run_git(repo_dir, ["add", "-A"])
                        _run_git(repo_dir, ["commit", "-m", f"leahe sync retry: {db.get_device_id()}"])
                _run_git(repo_dir, ["push", "-u", "origin", branch], env_extra=git_env, check=True, redact_secrets=redact_list)
            pushed = True

        rev_proc = _run_git(repo_dir, ["rev-parse", "HEAD"], check=False)
        commit_sha = rev_proc.stdout.strip() if rev_proc.returncode == 0 else None
        _record_last_sync(db, "git")
        return {
            "status": "synced",
            **stats,
            "pushed": pushed,
            "commit": commit_sha,
        }
    finally:
        if askpass_script and askpass_script.exists():
            try:
                askpass_script.unlink()
            except OSError:
                pass


# --- LAN Peer-to-Peer Sync ---

def _http_json_request(
    url: str,
    method: str = "GET",
    body: Optional[Dict[str, Any]] = None,
    token: Optional[str] = None,
    timeout: float = 10.0,
) -> Dict[str, Any]:
    headers = {"Accept": "application/json"}
    data_bytes = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data_bytes = json.dumps(body).encode("utf-8")
    if token:
        headers["X-Leahe-Sync-Token"] = token

    req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"LAN peer HTTP {err.code}: {detail}") from err
    except urllib.error.URLError as err:
        raise RuntimeError(f"Failed to reach LAN peer {url}: {err.reason}") from err


def sync_with_lan_peer(
    db: Database,
    peer_url: str,
    token: Optional[str] = None,
    timeout: float = 10.0,
) -> Dict[str, Any]:
    """Perform bidirectional sync/v1 HTTP synchronization with a LAN peer."""
    base_url = peer_url.strip().rstrip("/")
    if not base_url.startswith("http://") and not base_url.startswith("https://"):
        base_url = f"http://{base_url}"

    peer_manifest_resp = _http_json_request(
        f"{base_url}/api/sync/v1/manifest",
        method="GET",
        token=token,
        timeout=timeout,
    )
    peer_manifest: Dict[str, Dict[str, Any]] = peer_manifest_resp.get("records") or {}
    local_manifest = db.get_sync_manifest()

    keys_to_pull: List[str] = []
    keys_to_push: List[str] = []

    all_keys = set(peer_manifest.keys()) | set(local_manifest.keys())
    for k in sorted(all_keys):
        p_meta = peer_manifest.get(k)
        l_meta = local_manifest.get(k)
        if p_meta and not l_meta:
            keys_to_pull.append(k)
        elif l_meta and not p_meta:
            keys_to_push.append(k)
        elif p_meta and l_meta:
            if is_newer_lww(
                p_meta.get("updated_at"),
                p_meta.get("device_id"),
                l_meta.get("updated_at"),
                l_meta.get("device_id"),
            ):
                keys_to_pull.append(k)
            elif is_newer_lww(
                l_meta.get("updated_at"),
                l_meta.get("device_id"),
                p_meta.get("updated_at"),
                p_meta.get("device_id"),
            ):
                keys_to_push.append(k)

    pulled_count = 0
    imported_count = 0
    updated_count = 0
    tombstones_count = 0
    conflicts_resolved = 0

    if keys_to_pull:
        pull_resp = _http_json_request(
            f"{base_url}/api/sync/v1/pull",
            method="POST",
            body={"keys": keys_to_pull},
            token=token,
            timeout=timeout,
        )
        pulled_records = pull_resp.get("records") or []
        pulled_count = len(pulled_records)
        apply_stats = apply_sync_envelopes(db, pulled_records)
        imported_count += apply_stats["imported"]
        updated_count += apply_stats["updated"]
        tombstones_count += apply_stats["tombstones_applied"]
        conflicts_resolved += apply_stats["conflicts_resolved"]

    pushed_count = 0
    if keys_to_push:
        push_key_set = set(keys_to_push)
        all_local_envelopes = db.export_sync_records(include_deleted=True)
        push_envelopes = [
            env for env in all_local_envelopes
            if f"{env['entity_type']}:{env['uuid']}" in push_key_set
        ]
        if push_envelopes:
            push_resp = _http_json_request(
                f"{base_url}/api/sync/v1/push",
                method="POST",
                body={
                    "device_id": db.get_device_id(),
                    "records": push_envelopes,
                },
                token=token,
                timeout=timeout,
            )
            pushed_count = len(push_envelopes)
            conflicts_resolved += int(push_resp.get("conflicts_resolved", 0))

    _record_last_sync(db, "lan")
    return {
        "status": "synced",
        "pulled": pulled_count,
        "pushed": pushed_count,
        "imported": imported_count,
        "updated": updated_count,
        "tombstones_applied": tombstones_count,
        "conflicts_resolved": conflicts_resolved,
    }


class LanDiscoveryBeacon:
    """UDP broadcast LAN peer discovery announcer & listener on port 14202."""

    def __init__(
        self,
        device_id: str,
        device_name: Optional[str] = None,
        lan_port: int = DEFAULT_LAN_PORT,
        discovery_port: int = DEFAULT_DISCOVERY_PORT,
        interval: float = 2.0,
    ):
        self.device_id = device_id
        self.device_name = device_name or socket.gethostname() or "leahe-device"
        self.lan_port = lan_port
        self.discovery_port = discovery_port
        self.interval = interval
        self._running = False
        self._lock = threading.Lock()
        self._peers: Dict[str, Dict[str, Any]] = {}
        self._threads: List[threading.Thread] = []
        self._recv_sock: Optional[socket.socket] = None

    def announce_once(self) -> bool:
        payload = json.dumps(
            {
                "app": "leahe",
                "protocol": 1,
                "device_id": self.device_id,
                "device_name": self.device_name,
                "port": self.lan_port,
            }
        ).encode("utf-8")
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
            sock.settimeout(1.0)
            sock.sendto(payload, ("255.255.255.255", self.discovery_port))
            sock.close()
            return True
        except OSError:
            return False

    def _announce_loop(self) -> None:
        while self._running:
            self.announce_once()
            for _ in range(max(1, int(self.interval * 5))):
                if not self._running:
                    break
                time.sleep(0.2)

    def _listen_loop(self) -> None:
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            if hasattr(socket, "SO_REUSEPORT"):
                try:
                    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
                except OSError:
                    pass
            sock.bind(("0.0.0.0", self.discovery_port))
            sock.settimeout(0.5)
            self._recv_sock = sock
        except OSError:
            return

        while self._running:
            try:
                data, addr = sock.recvfrom(4096)
            except socket.timeout:
                continue
            except OSError:
                break
            try:
                msg = json.loads(data.decode("utf-8"))
            except Exception:
                continue
            if not isinstance(msg, dict) or msg.get("app") != "leahe":
                continue
            peer_id = msg.get("device_id")
            if not peer_id or peer_id == self.device_id:
                continue
            port = int(msg.get("port", DEFAULT_LAN_PORT))
            sender_ip = addr[0]
            with self._lock:
                self._peers[peer_id] = {
                    "device_id": peer_id,
                    "device_name": msg.get("device_name") or sender_ip,
                    "url": f"http://{sender_ip}:{port}",
                    "last_seen": utc_now_iso(),
                    "_last_seen_epoch": time.time(),
                }

    def start(self) -> None:
        if self._running:
            return
        self._running = True
        t_listen = threading.Thread(target=self._listen_loop, daemon=True)
        t_announce = threading.Thread(target=self._announce_loop, daemon=True)
        self._threads = [t_listen, t_announce]
        t_listen.start()
        t_announce.start()

    def stop(self) -> None:
        self._running = False
        if self._recv_sock is not None:
            try:
                self._recv_sock.close()
            except OSError:
                pass
            self._recv_sock = None
        for t in self._threads:
            t.join(timeout=1.0)
        self._threads = []

    def get_peers(self, max_age_seconds: float = 30.0) -> List[Dict[str, Any]]:
        now = time.time()
        with self._lock:
            stale = [
                pid for pid, info in self._peers.items()
                if now - info.get("_last_seen_epoch", now) > max_age_seconds
            ]
            for pid in stale:
                self._peers.pop(pid, None)
            return [
                {
                    "device_id": info["device_id"],
                    "device_name": info["device_name"],
                    "url": info["url"],
                    "last_seen": info["last_seen"],
                }
                for info in self._peers.values()
            ]


# --- Static Clinical Catalog Exporter (for Android asset parity) ---

def export_static_catalogs(out_dir: Path) -> Dict[str, Path]:
    """Export clinical catalogs (distortions, emotions, methods, DAS questions) to JSON files."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    distortions_data = [
        {
            "code": d.code,
            "name": d.name,
            "summary": d.summary,
            "description": d.description,
            "example": d.example,
            "challenge_questions": list(d.challenge_questions),
        }
        for d in COGNITIVE_DISTORTIONS.values()
    ]

    emotions_data = {
        "categories": [
            {"category": cat, "emotions": list(emos)}
            for cat, emos in STANDARD_EMOTIONS.items()
        ],
        "map": {cat: list(emos) for cat, emos in STANDARD_EMOTIONS.items()},
    }

    methods_data = [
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
    ]

    das_data = {
        "questions": [
            {
                "id": q.id,
                "text": q.text,
                "domain": q.domain,
                "rationale": q.rationale,
            }
            for q in DAS_QUESTIONS
        ],
        "domain_antidotes": dict(DOMAIN_ANTIDOTES),
    }

    files = {
        "distortions": out_dir / "distortions.json",
        "emotions": out_dir / "emotions.json",
        "methods": out_dir / "methods.json",
        "das_questions": out_dir / "das_questions.json",
    }
    write_json_atomic(files["distortions"], distortions_data)
    write_json_atomic(files["emotions"], emotions_data)
    write_json_atomic(files["methods"], methods_data)
    write_json_atomic(files["das_questions"], das_data)
    return files

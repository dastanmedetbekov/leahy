"""Real-Chromium (PySide6 QWebEngineView) E2E and API persistence acceptance tests for Leahe.

Covers SPEC.md Section 5 (R1-R5):
1. R1: 2-pastel palette (Light & Dark), zero purple/violet/indigo hues, active CSS tokens.
2. R2: Mobile navigation & layout at 375x812 (zero overflow, no clipped/overlapping controls).
3. R2: Step-gated 5-Step Check-in flow and Quick Check-in validation (EN & RU).
4. R3: Structured User Data Viewer (zero raw YAML in UI) with unchanged .md disk format & lossless edit.
5. R4: Consolidated Settings, zero sample-data triggers, and full Russian localization.
6. R5: Git settings persistence across reload and server restart on new port + commit author propagation.

Strictly emoji-free.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import pytest
import yaml

from leahe.demo_data import seed_clinical_demo_data
from leahe.server import LeaheHttpServer

PROJECT_ROOT = Path(__file__).resolve().parent.parent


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


class _ChromiumHarness:
    """Offscreen QWebEngineView harness modeled on src/leahe/desktop_app.py."""

    def __init__(self, width: int = 1280, height: int = 860, timeout_seconds: float = 20.0) -> None:
        self.width = width
        self.height = height
        self.timeout_seconds = timeout_seconds
        self.console_errors: List[str] = []
        self._app = None
        self._profile = None
        self._page = None
        self._view = None

    def __enter__(self) -> "_ChromiumHarness":
        os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
        os.environ.setdefault("QTWEBENGINE_CHROMIUM_FLAGS", "--no-sandbox")

        from PySide6 import QtCore, QtWidgets, QtWebEngineCore, QtWebEngineWidgets

        self._QtCore = QtCore
        self._app = QtWidgets.QApplication.instance() or QtWidgets.QApplication(["pytest-leahe"])
        self._view = QtWebEngineWidgets.QWebEngineView()
        # Off-the-record profile isolates localStorage/cache per test run.
        self._profile = QtWebEngineCore.QWebEngineProfile(self._view)

        errors = self.console_errors

        class _TestPage(QtWebEngineCore.QWebEnginePage):
            def javaScriptConsoleMessage(self, level, message: str, line_number: int, source_id: str) -> None:
                if level == QtWebEngineCore.QWebEnginePage.JavaScriptConsoleMessageLevel.ErrorMessageLevel:
                    errors.append(f"{source_id}:{line_number}: {message}")

        self._page = _TestPage(self._profile, self._view)
        self._view.setPage(self._page)
        self.resize(self.width, self.height)
        self._view.show()
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        if self._view is not None:
            try:
                self._view.close()
            except Exception:
                pass
        self._pump_events(0.05)

    def resize(self, width: int, height: int) -> None:
        self.width = width
        self.height = height
        self._view.setFixedSize(width, height)
        self._view.resize(width, height)
        self._pump_events(0.05)

    def _pump_events(self, delay_s: float = 0.02) -> None:
        QtCore = self._QtCore
        loop = QtCore.QEventLoop()
        QtCore.QTimer.singleShot(max(1, int(delay_s * 1000)), loop.quit)
        loop.exec()

    def eval_js(self, script: str, wait_timeout: float = 6.0) -> Any:
        QtCore = self._QtCore
        box: Dict[str, Any] = {"done": False, "value": None}
        loop = QtCore.QEventLoop()
        wrapped = f"JSON.stringify({script})"

        def _cb(val: Any) -> None:
            box["value"] = val
            box["done"] = True
            if loop.isRunning():
                loop.quit()

        self._page.runJavaScript(wrapped, _cb)
        timer = QtCore.QTimer()
        timer.setSingleShot(True)
        timer.timeout.connect(loop.quit)
        timer.start(int(wait_timeout * 1000))
        if not box["done"]:
            loop.exec()
        timer.stop()

        raw = box["value"]
        if isinstance(raw, str):
            try:
                return json.loads(raw)
            except Exception:
                return raw
        return raw

    def load(self, url: str, expected_view: Optional[str] = None) -> None:
        QtCore = self._QtCore
        state = {"done": False, "ok": False}
        loop = QtCore.QEventLoop()

        def _on_load(ok: bool) -> None:
            state["done"] = True
            state["ok"] = ok
            if loop.isRunning():
                loop.quit()

        self._view.loadFinished.connect(_on_load)
        timer = QtCore.QTimer()
        timer.setSingleShot(True)
        timer.timeout.connect(loop.quit)
        timer.start(int(self.timeout_seconds * 1000))
        try:
            self._view.load(QtCore.QUrl(url))
            if not state["done"]:
                loop.exec()
        finally:
            timer.stop()
            try:
                self._view.loadFinished.disconnect(_on_load)
            except Exception:
                pass
        if not state["done"] or not state["ok"]:
            raise RuntimeError(f"Failed to load {url} (done={state['done']}, ok={state['ok']})")
        self.wait_ready(expected_view=expected_view)

    def reload(self, expected_view: Optional[str] = None) -> None:
        QtCore = self._QtCore
        state = {"done": False, "ok": False}
        loop = QtCore.QEventLoop()

        def _on_load(ok: bool) -> None:
            state["done"] = True
            state["ok"] = ok
            if loop.isRunning():
                loop.quit()

        self._view.loadFinished.connect(_on_load)
        timer = QtCore.QTimer()
        timer.setSingleShot(True)
        timer.timeout.connect(loop.quit)
        timer.start(int(self.timeout_seconds * 1000))
        try:
            self._view.reload()
            if not state["done"]:
                loop.exec()
        finally:
            timer.stop()
            try:
                self._view.loadFinished.disconnect(_on_load)
            except Exception:
                pass
        if not state["done"] or not state["ok"]:
            raise RuntimeError(f"Reload failed (done={state['done']}, ok={state['ok']})")
        self.wait_ready(expected_view=expected_view)

    def wait_ready(self, expected_view: Optional[str] = None, timeout: Optional[float] = None) -> None:
        deadline = time.monotonic() + (timeout or self.timeout_seconds)
        last_state: Any = None
        while time.monotonic() < deadline:
            res = self.eval_js(
                f"""
                (() => {{
                    const target = {json.dumps(expected_view)};
                    const ready = window.__LEAHE_READY__ === true;
                    const active = window.__LEAHE_ACTIVE_VIEW__ || null;
                    const fontsDone = document.fonts ? document.fonts.status === 'loaded' : true;
                    const canonicalMap = {{
                        mobile_journal: 'journal',
                        mobile_5step: 'studios_5step',
                        mobile_stats: 'stats',
                        mobile_sync: 'sync_center',
                    }};
                    const match = !target || active === target || (canonicalMap[target] && active === canonicalMap[target]);
                    return {{ ready: ready && fontsDone && match, rawReady: ready, active, fontsDone }};
                }})()
                """
            )
            if isinstance(res, dict) and res.get("ready"):
                self.wait_raf()
                return
            last_state = res
            self._pump_events(0.05)
        raise RuntimeError(f"Timed out waiting for __LEAHE_READY__ (expected={expected_view}): {last_state}")

    def wait_raf(self) -> None:
        self.eval_js(
            """
            (() => {
                window.__LEAHE_RAF_DONE__ = false;
                requestAnimationFrame(() => requestAnimationFrame(() => {
                    window.__LEAHE_RAF_DONE__ = true;
                }));
                return true;
            })()
            """
        )
        deadline = time.monotonic() + 3.0
        while time.monotonic() < deadline:
            if self.eval_js("window.__LEAHE_RAF_DONE__ === true") is True:
                self._pump_events(0.05)
                return
            self._pump_events(0.02)

    def wait_until(self, predicate: Callable[[], Any], timeout: float = 8.0, msg: str = "condition") -> Any:
        deadline = time.monotonic() + timeout
        last_err: Optional[Exception] = None
        while time.monotonic() < deadline:
            try:
                val = predicate()
                if val:
                    return val
            except Exception as exc:
                last_err = exc
            self._pump_events(0.05)
        raise AssertionError(f"Timed out waiting for {msg}" + (f": {last_err}" if last_err else ""))

    def set_view(self, view_id: str, sub: str = "", open_more: Optional[bool] = None) -> None:
        arg_more = "undefined" if open_more is None else json.dumps(bool(open_more))
        ok = self.eval_js(
            f"""
            (() => {{
                if (typeof window.__LEAHE_SET_VIEW__ === 'function') {{
                    window.__LEAHE_SET_VIEW__({json.dumps(view_id)}, {json.dumps(sub)}, {arg_more});
                    return true;
                }}
                return false;
            }})()
            """
        )
        assert ok is True, "__LEAHE_SET_VIEW__ hook missing"
        self.wait_ready(expected_view=view_id if not open_more else "mobile_more_sheet")
        self.wait_raf()

    def click(self, selector: str) -> None:
        ok = self.eval_js(
            f"""
            (() => {{
                const el = document.querySelector({json.dumps(selector)});
                if (!el) return false;
                el.click();
                return true;
            }})()
            """
        )
        assert ok is True, f"Element not found for click: {selector}"
        self._pump_events(0.08)

    def click_button_matching(self, substrings: List[str]) -> str:
        res = self.eval_js(
            f"""
            (() => {{
                const targets = {json.dumps([s.lower() for s in substrings])};
                const btns = Array.from(document.querySelectorAll('button, [role="button"]'));
                const isVisible = (el) => {{
                    const st = getComputedStyle(el);
                    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
                    const r = el.getBoundingClientRect();
                    return r.width > 0 && r.height > 0;
                }};
                for (const btn of btns) {{
                    if (!isVisible(btn)) continue;
                    const txt = (btn.innerText || btn.textContent || btn.getAttribute('aria-label') || '').trim().toLowerCase();
                    if (targets.some(t => txt.includes(t))) {{
                        btn.click();
                        return txt;
                    }}
                }}
                return null;
            }})()
            """
        )
        assert res is not None, f"Visible button matching {substrings} not found"
        self._pump_events(0.08)
        return str(res)

    def set_value(self, selector: str, value: str) -> None:
        ok = self.eval_js(
            f"""
            (() => {{
                const el = document.querySelector({json.dumps(selector)});
                if (!el) return false;
                const tag = el.tagName.toUpperCase();
                const proto = tag === 'TEXTAREA'
                    ? window.HTMLTextAreaElement.prototype
                    : tag === 'SELECT'
                    ? window.HTMLSelectElement.prototype
                    : window.HTMLInputElement.prototype;
                const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
                if (setter) setter.call(el, {json.dumps(value)});
                else el.value = {json.dumps(value)};
                el.dispatchEvent(new Event('input', {{ bubbles: true }}));
                el.dispatchEvent(new Event('change', {{ bubbles: true }}));
                return true;
            }})()
            """
        )
        assert ok is True, f"Input not found for set_value: {selector}"
        self._pump_events(0.08)

    def get_value(self, selector: str) -> Optional[str]:
        return self.eval_js(
            f"""
            (() => {{
                const el = document.querySelector({json.dumps(selector)});
                return el ? el.value : null;
            }})()
            """
        )

    def body_text(self) -> str:
        val = self.eval_js("document.body ? (document.body.innerText || '') : ''")
        return str(val or "")

    def alerts_text(self) -> List[str]:
        res = self.eval_js(
            """
            (() => {
                return Array.from(document.querySelectorAll('[role="alert"]'))
                    .filter(el => {
                        const r = el.getBoundingClientRect();
                        return r.width > 0 && r.height > 0;
                    })
                    .map(el => (el.innerText || el.textContent || '').trim())
                    .filter(Boolean);
            })()
            """
        )
        return list(res or [])


def _parse_rgb(color_str: str) -> Optional[Tuple[int, int, int, float]]:
    if not color_str:
        return None
    s = color_str.strip().lower()
    if s in ("none", "transparent", "inherit", "initial", "currentcolor"):
        return None
    m = re.match(r"rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)", s)
    if m:
        r, g, b = int(m.group(1)), int(m.group(2)), int(m.group(3))
        a = float(m.group(4)) if m.group(4) is not None else 1.0
        if a <= 0.02:
            return None
        return (r, g, b, a)
    m_hex = re.match(r"^#([0-9a-f]{6})$", s)
    if m_hex:
        hx = m_hex.group(1)
        return (int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16), 1.0)
    return None


def _is_forbidden_purple_or_indigo(r: int, g: int, b: int) -> bool:
    # Reject indigo / violet / purple / fuchsia / lavender hues where Blue dominates Red and Green
    # or classic Tailwind indigo/violet/purple RGB bands.
    if b > g + 20 and b > r + 15:
        return True
    if r > g + 20 and b > g + 20:
        return True
    forbidden_exact = {
        (99, 102, 241),   # #6366F1
        (79, 70, 229),    # #4F46E5
        (139, 92, 246),   # #8B5CF6
        (168, 85, 247),   # #A855F7
        (124, 58, 237),   # #7C3AED
        (167, 139, 250),  # #A78BFA
    }
    if (r, g, b) in forbidden_exact:
        return True
    return False


# ---------------------------------------------------------------------------
# 1. R1: Visual Design & 2-Pastel Palette (Light & Dark)
# ---------------------------------------------------------------------------

def test_r1_visual_design_and_two_pastel_palette_light_and_dark(tmp_path: Path) -> None:
    # Static source check: zero forbidden purple/indigo/rainbow utility classes in gui/src & gui/index.html
    forbidden_tokens = (
        "indigo-",
        "violet-",
        "purple-",
        "fuchsia-",
        "#6366f1",
        "#4f46e5",
        "#8b5cf6",
        "#a855f7",
        "amber-",
        "rose-",
        "emerald-",
        "sky-",
        "cyan-",
        "orange-",
        "pink-",
    )
    gui_files = [PROJECT_ROOT / "gui" / "index.html", PROJECT_ROOT / "gui" / "src" / "index.css"]
    gui_files.extend(sorted((PROJECT_ROOT / "gui" / "src").rglob("*.jsx")))
    for gfile in gui_files:
        content_lower = gfile.read_text(encoding="utf-8").lower()
        for tok in forbidden_tokens:
            assert tok not in content_lower, f"Forbidden non-2-pastel color token '{tok}' found in {gfile}"

    srv = LeaheHttpServer(db_path=tmp_path / "r1.db", notes_dir=tmp_path / "notes", host="127.0.0.1", port=0)
    with srv:
        seed_clinical_demo_data(srv.db)
        with _ChromiumHarness(width=1280, height=860) as browser:
            browser.load(srv.url, expected_view="journal")

            for theme_name in ("dark", "light"):
                browser.set_view("settings", "general")
                browser.click(f'[data-testid="theme-option-{theme_name}"]')
                browser.wait_until(
                    lambda tn=theme_name: browser.eval_js(
                        f"document.documentElement.classList.contains({json.dumps(tn)})"
                    )
                    is True,
                    msg=f"html.{theme_name} class applied",
                )

                tokens = browser.eval_js(
                    """
                    (() => {
                        const cs = getComputedStyle(document.documentElement);
                        return {
                            accent: cs.getPropertyValue('--leahe-accent').trim().toLowerCase(),
                            warm: cs.getPropertyValue('--leahe-warm').trim().toLowerCase(),
                            canvas: cs.getPropertyValue('--leahe-canvas').trim().toLowerCase(),
                        };
                    })()
                    """
                )
                assert tokens["accent"], f"Missing --leahe-accent in {theme_name}"
                assert tokens["warm"], f"Missing --leahe-warm in {theme_name}"
                assert tokens["canvas"], f"Missing --leahe-canvas in {theme_name}"

                for view_id, sub in [
                    ("journal", ""),
                    ("studios_5step", "5col"),
                    ("behavioral_ladders", "ladders"),
                    ("stats", ""),
                    ("notes", ""),
                    ("settings", "general"),
                ]:
                    browser.set_view(view_id, sub)
                    sampled = browser.eval_js(
                        """
                        (() => {
                            const out = [];
                            const els = Array.from(document.querySelectorAll('body, header, nav, aside, main, section, article, button, input, select, textarea, span, p, h1, h2, h3, svg, path, circle, rect, line'));
                            for (const el of els) {
                                const r = el.getBoundingClientRect();
                                if (r.width <= 0 || r.height <= 0) continue;
                                const st = getComputedStyle(el);
                                if (st.display === 'none' || st.visibility === 'hidden') continue;
                                out.push({
                                    tag: el.tagName.toLowerCase(),
                                    color: st.color,
                                    bg: st.backgroundColor,
                                    border: st.borderTopColor,
                                    stroke: st.stroke,
                                    fill: st.fill,
                                });
                            }
                            return out;
                        })()
                        """
                    )
                    assert isinstance(sampled, list) and len(sampled) > 10
                    for item in sampled:
                        for prop in ("color", "bg", "border", "stroke", "fill"):
                            parsed = _parse_rgb(item.get(prop) or "")
                            if parsed is None:
                                continue
                            r, g, b, _a = parsed
                            assert not _is_forbidden_purple_or_indigo(r, g, b), (
                                f"Forbidden purple/violet/indigo color {item.get(prop)} on <{item.get('tag')}> "
                                f"prop={prop} in theme={theme_name}, view={view_id}"
                            )

            assert browser.console_errors == []


# ---------------------------------------------------------------------------
# 2. R2: Mobile Navigation & Layout at 375x812
# ---------------------------------------------------------------------------

def test_r2_mobile_navigation_and_layout_375x812(tmp_path: Path) -> None:
    srv = LeaheHttpServer(db_path=tmp_path / "r2_mobile.db", notes_dir=tmp_path / "notes", host="127.0.0.1", port=0)
    with srv:
        seed_clinical_demo_data(srv.db)
        with _ChromiumHarness(width=375, height=812) as browser:
            browser.load(srv.url, expected_view="journal")

            # Verify MobileBottomNav has 5 tabs within [0, 375] with >=44px touch targets
            nav_check = browser.eval_js(
                """
                (() => {
                    const nav = document.querySelector('nav[aria-label]');
                    if (!nav) return { found: false };
                    const btns = Array.from(nav.querySelectorAll('button')).map(b => {
                        const r = b.getBoundingClientRect();
                        return {
                            text: (b.innerText || '').trim(),
                            left: r.left,
                            right: r.right,
                            top: r.top,
                            bottom: r.bottom,
                            height: r.height,
                            width: r.width,
                        };
                    });
                    return { found: true, buttons: btns };
                })()
                """
            )
            assert nav_check["found"] is True
            assert len(nav_check["buttons"]) == 5
            for idx, btn in enumerate(nav_check["buttons"]):
                assert btn["left"] >= -1 and btn["right"] <= 376, f"Bottom nav button clipped: {btn}"
                assert btn["height"] >= 43.5, f"Bottom nav touch target < 44px: {btn}"
                if idx > 0:
                    prev = nav_check["buttons"][idx - 1]
                    assert btn["left"] >= prev["right"] - 1, f"Bottom nav overlap: {prev} vs {btn}"

            views_to_check = [
                ("journal", ""),
                ("history", ""),
                ("studios_5step", "5col"),
                ("notes", ""),
                ("behavioral", "experiments"),
                ("behavioral_ladders", "ladders"),
                ("stats", ""),
                ("settings", "general"),
                ("settings", "sync"),
                ("settings", "audit"),
            ]
            for view_id, sub in views_to_check:
                browser.set_view(view_id, sub)
                report = browser.eval_js(
                    """
                    (() => {
                        const doc = document.documentElement;
                        const vw = window.innerWidth;
                        const clipped = [];
                        const overlaps = [];
                        const controls = [];
                        const isVis = (el) => {
                            const st = getComputedStyle(el);
                            if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
                            const r = el.getBoundingClientRect();
                            return r.width > 0 && r.height > 0;
                        };
                        for (const el of document.querySelectorAll('button, a, [role="button"], select, input[type="text"], input[type="email"], input[type="password"], textarea')) {
                            if (!isVis(el)) continue;
                            const r = el.getBoundingClientRect();
                            if (r.bottom < 0 || r.top > window.innerHeight) continue;
                            const label = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.tagName).trim().slice(0, 40);
                            if (r.left < -1 || r.right > vw + 1) {
                                clipped.push({ label, left: r.left, right: r.right, vw });
                            }
                            if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') {
                                controls.push({ el, r, label, fixed: getComputedStyle(el.closest('nav, header') || el).position === 'fixed' });
                            }
                        }
                        for (let i = 0; i < controls.length; i++) {
                            for (let j = i + 1; j < controls.length; j++) {
                                const a = controls[i], b = controls[j];
                                if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
                                // Skip fixed bottom nav vs scrollable content behind it
                                if (a.fixed !== b.fixed) continue;
                                const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
                                const oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
                                if (ox > 3 && oy > 3) {
                                    overlaps.push({ a: a.label, b: b.label, ox, oy });
                                }
                            }
                        }
                        return {
                            scrollWidth: doc.scrollWidth,
                            innerWidth: vw,
                            overflow: doc.scrollWidth > vw,
                            clipped,
                            overlaps,
                        };
                    })()
                    """
                )
                assert report["overflow"] is False, (
                    f"Horizontal overflow at 375x812 on {view_id}/{sub}: "
                    f"scrollWidth={report['scrollWidth']} > innerWidth={report['innerWidth']}"
                )
                assert report["clipped"] == [], f"Clipped controls on {view_id}/{sub}: {report['clipped']}"
                assert report["overlaps"] == [], f"Overlapping controls on {view_id}/{sub}: {report['overlaps']}"

            # Also open Notes structured viewer on mobile by clicking the first note card button
            browser.set_view("notes")
            browser.wait_until(
                lambda: browser.eval_js(
                    "Array.from(document.querySelectorAll('button')).some(b => (b.className || '').includes('min-h-[56px]'))"
                )
                is True,
                msg="notes list buttons rendered",
            )
            clicked_note = browser.eval_js(
                """
                (() => {
                    const btn = Array.from(document.querySelectorAll('button')).find(b => (b.className || '').includes('min-h-[56px]'));
                    if (!btn) return false;
                    btn.click();
                    return true;
                })()
                """
            )
            assert clicked_note is True, "Expected note card button in Notes list"
            browser.wait_until(
                lambda: browser.eval_js("Boolean(document.querySelector('button[aria-label=\"Back to list\"]'))") is True,
                msg="mobile Notes detail pane opened",
            )
            detail_report = browser.eval_js(
                """
                (() => {
                    const doc = document.documentElement;
                    const vw = window.innerWidth;
                    const clipped = [];
                    const overlaps = [];
                    const controls = [];
                    const isVis = (el) => {
                        const st = getComputedStyle(el);
                        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
                        const r = el.getBoundingClientRect();
                        return r.width > 0 && r.height > 0;
                    };
                    for (const el of document.querySelectorAll('button, a, [role="button"], select, input[type="text"], textarea')) {
                        if (!isVis(el)) continue;
                        const r = el.getBoundingClientRect();
                        if (r.bottom < 0 || r.top > window.innerHeight) continue;
                        const label = (el.innerText || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 40);
                        if (r.left < -1 || r.right > vw + 1) {
                            clipped.push({ label, left: r.left, right: r.right, vw });
                        }
                        if (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') {
                            controls.push({ el, r, label, fixed: getComputedStyle(el.closest('nav, header') || el).position === 'fixed' });
                        }
                    }
                    for (let i = 0; i < controls.length; i++) {
                        for (let j = i + 1; j < controls.length; j++) {
                            const a = controls[i], b = controls[j];
                            if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
                            if (a.fixed !== b.fixed) continue;
                            const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
                            const oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
                            if (ox > 3 && oy > 3) {
                                overlaps.push({ a: a.label, b: b.label, ox, oy });
                            }
                        }
                    }
                    return {
                        scrollWidth: doc.scrollWidth,
                        innerWidth: vw,
                        overflow: doc.scrollWidth > vw,
                        clipped,
                        overlaps,
                    };
                })()
                """
            )
            assert detail_report["overflow"] is False, "Horizontal overflow in mobile Notes detail view"
            assert detail_report["clipped"] == [], f"Clipped controls in mobile Notes detail view: {detail_report['clipped']}"
            assert detail_report["overlaps"] == [], f"Overlapping controls in mobile Notes detail view: {detail_report['overlaps']}"

            # Open Mobile MoreSheet
            browser.set_view("mobile_more_sheet", "", True)
            more_text = browser.body_text()
            assert "Behavioral Lab" in more_text and "Analytics" in more_text
            more_overflow = browser.eval_js("document.documentElement.scrollWidth > window.innerWidth")
            assert more_overflow is False
            assert browser.console_errors == []


# ---------------------------------------------------------------------------
# 3. R2: Step-Gated 5-Step Check-in & Quick Check-in Validation (EN & RU)
# ---------------------------------------------------------------------------

def test_r2_step_gated_checkin_and_quick_checkin_validation(tmp_path: Path) -> None:
    srv = LeaheHttpServer(db_path=tmp_path / "r2_flow.db", notes_dir=tmp_path / "notes", host="127.0.0.1", port=0)
    with srv:
        with _ChromiumHarness(width=1280, height=860) as browser:
            browser.load(srv.url, expected_view="journal")
            browser.set_view("studios_5step", "5col")

            # Step 1: Only Step 1 fields visible (1 textarea, 1 single distress slider, no Step 2-5 textareas)
            step1_state = browser.eval_js(
                """
                (() => {
                    const textareas = Array.from(document.querySelectorAll('textarea'));
                    const ranges = Array.from(document.querySelectorAll('input[type="range"]'));
                    const txt = document.body.innerText;
                    return {
                        textareaCount: textareas.length,
                        rangeCount: ranges.length,
                        hasAutoThought: txt.includes('What thought went through your head?'),
                        hasRealityCheck: txt.includes('Check it against reality'),
                        hasBalancedView: txt.includes('A more balanced view'),
                    };
                })()
                """
            )
            assert step1_state["textareaCount"] == 1
            assert step1_state["rangeCount"] == 1
            assert step1_state["hasAutoThought"] is False
            assert step1_state["hasRealityCheck"] is False
            assert step1_state["hasBalancedView"] is False

            # Attempt Next Step & clicking Step 2 and Step 3 pills while Situation is empty -> blocked on Step 1
            browser.click_button_matching(["next step"])
            alerts = browser.alerts_text()
            assert len(alerts) >= 1, "Expected validation alert when Situation is empty"
            assert browser.eval_js("document.querySelectorAll('textarea').length") == 1

            browser.click('[data-testid="checkin-step-2"]')
            assert len(browser.alerts_text()) >= 1
            assert "What thought went through your head?" not in browser.body_text()

            browser.click('[data-testid="checkin-step-3"]')
            assert len(browser.alerts_text()) >= 1
            assert "Any thinking traps here?" not in browser.body_text()

            # Fill Step 1 Situation -> advance to Step 2
            browser.set_value("#checkin-situation", "Client presentation prep")
            browser.click('[data-testid="checkin-next-btn"]')
            browser.wait_until(
                lambda: "What thought went through your head?" in browser.body_text(),
                msg="advance to Step 2",
            )

            # Step 2: 0 range sliders, Empty Thought blocked via Next Step and Step 3 pill
            assert browser.eval_js("document.querySelectorAll('input[type=\"range\"]').length") == 0
            browser.click('[data-testid="checkin-next-btn"]')
            assert len(browser.alerts_text()) >= 1
            assert "Any thinking traps here?" not in browser.body_text()

            browser.click('[data-testid="checkin-step-3"]')
            assert len(browser.alerts_text()) >= 1
            assert "Any thinking traps here?" not in browser.body_text()

            # Dynamic Downward Arrow: starts with 1 input only, adds 2nd on Dig deeper
            browser.click('[data-testid="toggle-downward-arrow"]')
            browser.wait_until(
                lambda: browser.eval_js("Boolean(document.querySelector('[data-testid=\"downward-arrow-input-0\"]'))") is True,
                msg="downward arrow 1st input shown",
            )
            assert browser.eval_js("Boolean(document.querySelector('[data-testid=\"downward-arrow-input-1\"]'))") is False
            browser.set_value('[data-testid="downward-arrow-input-0"]', "It would mean I am not good enough")
            browser.click('[data-testid="downward-arrow-next"]')
            browser.wait_until(
                lambda: browser.eval_js("Boolean(document.querySelector('[data-testid=\"downward-arrow-input-1\"]'))") is True,
                msg="downward arrow 2nd input revealed after filling 1st",
            )
            browser.set_value('[data-testid="downward-arrow-input-1"]', "People would reject me")
            browser.click('[data-testid="downward-arrow-core-1"]')

            # Fill Step 2 Automatic Thought -> advance to Step 3
            browser.set_value("#checkin-thought", "I will freeze and ruin everything")
            browser.click('[data-testid="checkin-next-btn"]')
            browser.wait_until(
                lambda: "Any thinking traps here?" in browser.body_text(),
                msg="advance to Step 3",
            )

            # Step 3: 0 distortions blocked via Next Step and Step 4 pill
            browser.click('[data-testid="checkin-next-btn"]')
            assert len(browser.alerts_text()) >= 1
            assert "Check it against reality" not in browser.body_text()

            browser.click('[data-testid="checkin-step-4"]')
            assert len(browser.alerts_text()) >= 1
            assert "Check it against reality" not in browser.body_text()

            # Select 1 distortion -> advance to Step 4
            browser.click('[data-testid="distortion-option-all_or_nothing"]')
            browser.click('[data-testid="checkin-next-btn"]')
            browser.wait_until(
                lambda: "Check it against reality" in browser.body_text(),
                msg="advance to Step 4",
            )

            # Step 4: Empty Evidence Against blocked via Next Step and Step 5 pill
            browser.click('[data-testid="checkin-next-btn"]')
            assert len(browser.alerts_text()) >= 1
            assert "A more balanced view" not in browser.body_text()

            browser.click('[data-testid="checkin-step-5"]')
            assert len(browser.alerts_text()) >= 1
            assert "A more balanced view" not in browser.body_text()

            # Fill Evidence Against -> advance to Step 5
            browser.set_value("#checkin-evidence-against", "I rehearsed twice and have clear speaker notes.")
            browser.click('[data-testid="checkin-next-btn"]')
            browser.wait_until(
                lambda: "A more balanced view" in browser.body_text(),
                msg="advance to Step 5",
            )

            # Step 5: Honest self-check present, zero fake 0-100 quality button, 1 range slider, empty save blocked
            step5_text = browser.body_text()
            assert "Run Burns Quality Check" not in step5_text
            assert "80/100" not in step5_text
            assert browser.eval_js("Boolean(document.querySelector('[data-testid=\"burns-self-check\"]'))") is True
            assert browser.eval_js("document.querySelectorAll('input[type=\"range\"]').length") == 1

            browser.click('[data-testid="checkin-save-btn"]')
            assert len(browser.alerts_text()) >= 1
            _, pre_entries = _api(srv.url, "/api/entries")
            assert pre_entries["total"] == 0

            # Fill Alternative Thought -> Save Record -> verify entry persisted
            browser.set_value("#checkin-reframe", "I know the slides well and can pause to check notes calmly.")
            browser.click('[data-testid="checkin-save-btn"]')
            browser.wait_until(
                lambda: _api(srv.url, "/api/entries")[1]["total"] == 1,
                msg="5-step entry created via /api/entries",
            )
            _, entries_res = _api(srv.url, "/api/entries")
            saved = entries_res["entries"][0]
            assert saved["entry_type"] == "cbt_record"
            assert saved["situation"] == "Client presentation prep"
            assert saved["automatic_thought"] == "I will freeze and ruin everything"
            assert len(saved["distortions"]) >= 1
            assert "rehearsed twice" in (saved["evidence_against"] or "")
            assert "pause to check notes" in (saved["alternative_thought"] or "")

            # Inline Home composer validation & save in English
            browser.set_view("journal")
            browser.wait_until(
                lambda: browser.eval_js("Boolean(document.querySelector('[data-testid=\"home-composer-input\"]'))") is True,
                msg="home composer visible EN",
            )
            browser.click('[data-testid="home-quick-save"]')
            en_alerts = browser.alerts_text()
            assert len(en_alerts) >= 1, "Home blank composer must show inline alert in EN"
            assert _api(srv.url, "/api/entries")[1]["total"] == 1

            browser.set_value('[data-testid="home-composer-input"]', "Walk after meeting")
            browser.click('[data-testid="home-quick-save"]')
            browser.wait_until(
                lambda: _api(srv.url, "/api/entries")[1]["total"] == 2,
                msg="Home quick note EN saved",
            )

            # Inline Home composer validation & save in Russian
            browser.set_view("settings", "general")
            browser.click('[data-testid="lang-option-ru"]')
            browser.wait_until(lambda: browser.eval_js("document.documentElement.lang") == "ru", msg="lang=ru")

            browser.set_view("journal")
            browser.wait_until(lambda: "Что сейчас на уме?" in browser.body_text(), msg="home composer visible RU")
            browser.click('[data-testid="home-quick-save"]')
            ru_alerts = browser.alerts_text()
            assert len(ru_alerts) >= 1, "Home blank composer must show inline alert in RU"
            assert any(re.search(r"[\u0400-\u04FF]", a) for a in ru_alerts), f"Expected Cyrillic alert, got {ru_alerts}"

            browser.set_value('[data-testid="home-composer-input"]', "Прогулка в парке")
            browser.click('[data-testid="home-quick-save"]')
            browser.wait_until(
                lambda: _api(srv.url, "/api/entries")[1]["total"] == 3,
                msg="Home quick note RU saved",
            )
            assert browser.console_errors == []


# ---------------------------------------------------------------------------
# 4. R3: Structured User Data Viewer & Unchanged Disk Format
# ---------------------------------------------------------------------------

def test_r3_structured_user_data_viewer_and_disk_format(tmp_path: Path) -> None:
    notes_dir = tmp_path / "notes"
    srv = LeaheHttpServer(db_path=tmp_path / "r3.db", notes_dir=notes_dir, host="127.0.0.1", port=0)
    with srv:
        st, created = _api(
            srv.url,
            "/api/entries",
            method="POST",
            body={
                "entry_type": "cbt_record",
                "initial_mood": 4,
                "final_mood": 8,
                "primary_emotion": "Anxious",
                "emotion_intensity_initial": 75,
                "emotion_intensity_final": 25,
                "situation": "Structured Viewer Check",
                "automatic_thought": "One mistake ruins the project",
                "belief_initial": 85,
                "distortions": ["Overgeneralization"],
                "evidence_for": "One failed lint check",
                "evidence_against": "Ten clean integration runs",
                "alternative_thought": "One lint error is easy to fix and does not erase solid work.",
                "belief_final": 80,
                "action_plan": "Fix lint warning",
                "notes": "Initial reflection note",
                "tags": ["qa", "viewer"],
            },
        )
        assert st == 201
        orig_uuid = created["uuid"]

        md_files = sorted(notes_dir.glob("*.md"))
        assert len(md_files) == 1
        md_file = md_files[0]
        raw_disk = md_file.read_text(encoding="utf-8")
        assert raw_disk.startswith("---\n")
        fm_parts = raw_disk.split("---", 2)
        assert len(fm_parts) >= 3
        fm_data = yaml.safe_load(fm_parts[1])
        for req_key in ("id", "uuid", "timestamp", "type", "initial_mood", "primary_emotion", "distortions"):
            assert req_key in fm_data, f"Missing YAML key {req_key} on disk"
        assert fm_data["uuid"] == orig_uuid

        with _ChromiumHarness(width=1280, height=860) as browser:
            browser.load(f"{srv.url}/?view=notes", expected_view="notes")

            # Click the entry in Notes list
            browser.eval_js(
                """
                (() => {
                    const btn = Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').includes('Structured Viewer Check'));
                    if (btn) btn.click();
                    return Boolean(btn);
                })()
                """
            )
            browser.wait_until(
                lambda: "One mistake ruins the project" in browser.body_text(),
                msg="structured CBT note displayed",
            )

            viewer_text = browser.body_text()
            # Structured sections rendered cleanly
            assert "Structured Viewer Check" in viewer_text
            assert "One mistake ruins the project" in viewer_text
            assert "Overgeneralization" in viewer_text
            assert "Ten clean integration runs" in viewer_text
            assert "One lint error is easy to fix" in viewer_text
            assert "Initial reflection note" in viewer_text

            # Raw YAML delimiters & machine keys must NOT appear in visible viewer text
            for raw_yaml_leak in ("---", "updated_at:", "emotion_intensity_initial:", "device_id:"):
                assert raw_yaml_leak not in viewer_text, f"Raw YAML '{raw_yaml_leak}' leaked in viewer UI"

            # Open structured edit mode (NOT raw YAML textarea)
            browser.click_button_matching(["edit"])
            browser.wait_until(
                lambda: browser.eval_js("document.querySelectorAll('input, textarea').length") >= 3,
                msg="structured edit form opened",
            )
            # Ensure no textarea holds raw YAML frontmatter
            has_raw_yaml_ta = browser.eval_js(
                """
                (() => Array.from(document.querySelectorAll('textarea')).some(t => (t.value || '').trim().startsWith('---')))()
                """
            )
            assert has_raw_yaml_ta is False, "Edit mode must use structured fields, not raw YAML textarea"

            # Update title/situation and notes via structured edit inputs
            edited = browser.eval_js(
                """
                (() => {
                    const inputs = Array.from(document.querySelectorAll('input[type="text"], input:not([type])'));
                    const titleInput = inputs.find(i => (i.value || '').includes('Structured Viewer Check'));
                    const tas = Array.from(document.querySelectorAll('textarea'));
                    const notesTa = tas.find(t => (t.value || '').includes('Initial reflection note'));
                    if (!titleInput || !notesTa) return false;
                    const setIn = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
                    setIn.call(titleInput, 'Structured Viewer Updated');
                    titleInput.dispatchEvent(new Event('input', { bubbles: true }));
                    titleInput.dispatchEvent(new Event('change', { bubbles: true }));
                    const setTa = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
                    setTa.call(notesTa, 'Updated reflection via structured form');
                    notesTa.dispatchEvent(new Event('input', { bubbles: true }));
                    notesTa.dispatchEvent(new Event('change', { bubbles: true }));
                    return true;
                })()
                """
            )
            assert edited is True, "Could not locate structured edit inputs"
            browser.click_button_matching(["save changes", "save"])

            browser.wait_until(
                lambda: "Updated reflection via structured form" in md_file.read_text(encoding="utf-8"),
                msg="same .md file updated in place",
            )

            # Verify zero orphan .md files created and unedited CBT fields remain intact on disk
            after_files = sorted(notes_dir.glob("*.md"))
            assert [p.name for p in after_files] == [md_file.name], f"Orphan files created: {after_files}"

            updated_disk = md_file.read_text(encoding="utf-8")
            assert updated_disk.startswith("---\n")
            updated_fm = yaml.safe_load(updated_disk.split("---", 2)[1])
            assert updated_fm["uuid"] == orig_uuid
            assert updated_fm["type"] == "cbt_record"
            assert updated_fm["distortions"] == ["Overgeneralization"]
            assert updated_fm["situation"] == "Structured Viewer Updated"
            assert "One mistake ruins the project" in updated_disk
            assert "Ten clean integration runs" in updated_disk
            assert "One lint error is easy to fix" in updated_disk
            assert "Fix lint warning" in updated_disk
            assert "Updated reflection via structured form" in updated_disk
            assert browser.console_errors == []

        # Edge case (a): Clearing notes ("") on a pleasure_prediction note clears ## Notes on disk & parsed.notes
        task_note = notes_dir / "task_edge.md"
        task_note.write_text(
            "---\n"
            "uuid: 11111111-2222-3333-4444-555555555555\n"
            "type: pleasure_prediction\n"
            "task_name: Sort inbox\n"
            "status: pending\n"
            "predicted_difficulty: 70\n"
            "predicted_pleasure: 30\n"
            "notes: Initial task note\n"
            "---\n\n"
            "# Sort inbox\n\n"
            "## Notes\n\n"
            "Initial task note\n",
            encoding="utf-8",
        )
        st_clear, clear_res = _api(
            srv.url,
            "/api/notes/task_edge.md",
            method="PUT",
            body={"title": "Sort inbox", "notes": ""},
        )
        assert st_clear == 200
        assert not (clear_res.get("parsed") or {}).get("notes")
        task_disk = task_note.read_text(encoding="utf-8")
        assert "Initial task note" not in task_disk
        assert "## Notes" not in task_disk

        # Edge case (b): Structured PUT on a freeform .md file without YAML frontmatter preserves ## subsections
        freeform_note = notes_dir / "freeform_sections.md"
        freeform_note.write_text(
            "# Freeform Header\n\n"
            "Intro paragraph.\n\n"
            "## Subsection Alpha\n\n"
            "Keep alpha detail.\n\n"
            "## Subsection Beta\n\n"
            "Keep beta detail.\n",
            encoding="utf-8",
        )
        st_ff, _ = _api(
            srv.url,
            "/api/notes/freeform_sections.md",
            method="PUT",
            body={"title": "Updated Freeform Header"},
        )
        assert st_ff == 200
        ff_disk = freeform_note.read_text(encoding="utf-8")
        assert "Updated Freeform Header" in ff_disk
        assert "## Subsection Alpha" in ff_disk
        assert "Keep alpha detail." in ff_disk
        assert "## Subsection Beta" in ff_disk
        assert "Keep beta detail." in ff_disk


# ---------------------------------------------------------------------------
# 5. R4: Settings Consolidation, Zero Sample Data & Full Russian Localization
# ---------------------------------------------------------------------------

def test_r4_settings_consolidation_no_sample_data_and_russian_localization(tmp_path: Path) -> None:
    # Verify zero sample-data triggers in gui/src/
    for src_file in sorted((PROJECT_ROOT / "gui" / "src").rglob("*.js*")):
        txt = src_file.read_text(encoding="utf-8")
        assert "seedDemoData" not in txt, f"seedDemoData still present in {src_file}"
        assert "Load Sample" not in txt and "Load Clinical Sample" not in txt, f"Sample CTA in {src_file}"

    db_path = tmp_path / "r4.db"
    notes_dir = tmp_path / "notes"
    srv = LeaheHttpServer(db_path=db_path, notes_dir=notes_dir, host="127.0.0.1", port=0)
    srv.start()
    try:
        port1 = srv.port
        with _ChromiumHarness(width=1280, height=860) as browser:
            browser.load(srv.url, expected_view="journal")

            # TopBar must not contain theme switcher or sample data button
            topbar_text = browser.eval_js("document.querySelector('header')?.innerText || ''")
            assert "sample" not in topbar_text.lower()
            assert "warm oat" not in topbar_text.lower()
            assert "deep sage" not in topbar_text.lower()

            # Scan all screens for zero sample-data buttons/text
            for view_id, sub in [
                ("journal", ""),
                ("studios_5step", "5col"),
                ("notes", ""),
                ("behavioral", "experiments"),
                ("behavioral_ladders", "ladders"),
                ("stats", ""),
                ("settings", "general"),
                ("settings", "sync"),
                ("settings", "audit"),
            ]:
                browser.set_view(view_id, sub)
                txt_lower = browser.body_text().lower()
                for forbidden in ("load sample", "sample data", "clinical sample", "семпл"):
                    assert forbidden not in txt_lower, f"Found '{forbidden}' on view={view_id}/{sub}"

            # Switch to Russian AND Light theme in Settings
            browser.set_view("settings", "general")
            browser.click('[data-testid="lang-option-ru"]')
            browser.wait_until(
                lambda: browser.eval_js("document.documentElement.lang") == "ru",
                msg="Russian language activated",
            )
            browser.click('[data-testid="theme-option-light"]')
            browser.wait_until(
                lambda: browser.eval_js("document.documentElement.className") == "light",
                msg="Light theme activated",
            )
            browser.wait_until(
                lambda: (
                    _api(srv.url, "/api/settings/local")[1]["ui"]["language"] == "ru"
                    and _api(srv.url, "/api/settings/local")[1]["ui"]["theme"] == "light"
                ),
                msg="UI preferences saved to SQLite",
            )
            ru_settings = browser.body_text()
            assert "Настройки" in ru_settings
            assert "Язык интерфейса" in ru_settings
            assert "Оформление и тема" in ru_settings
            assert "Git и синхронизация" in ru_settings
            assert "Аудит и копии" in ru_settings

            # Reload preserves Russian & Light theme
            browser.reload(expected_view="journal")
            assert browser.eval_js("document.documentElement.lang") == "ru"
            assert browser.eval_js("document.documentElement.className") == "light"
            assert "Журнал" in browser.body_text()
            browser.set_view("settings", "general")
            assert "Настройки" in browser.body_text()

            # Russian navigation, Thought Reflection + Russian validation alert
            browser.set_view("studios_5step", "5col")
            ru_step = browser.body_text()
            assert "Разбор мысли" in ru_step
            assert "Что произошло?" in ru_step
            browser.click('[data-testid="checkin-next-btn"]')
            ru_alerts = browser.alerts_text()
            assert len(ru_alerts) >= 1
            assert any("ситуац" in a.lower() for a in ru_alerts), f"Expected Russian validation alert, got {ru_alerts}"

            # Russian Notes & Audit dialog
            browser.set_view("notes")
            assert "Пользовательские данные" in browser.body_text() or "Заметки" in browser.body_text()

            browser.set_view("settings", "audit")
            browser.click_button_matching(["сбросить все данные"])
            browser.wait_until(
                lambda: "Сбросить все данные" in browser.body_text() and "Отмена" in browser.body_text(),
                msg="Russian ConfirmDialog opened",
            )
            browser.click_button_matching(["отмена"])
            assert browser.console_errors == []
    finally:
        srv.stop()

    # Restart server on a DIFFERENT port (brand-new origin -> empty localStorage) -> verify lang=ru & theme=light hydrate from SQLite
    srv2 = LeaheHttpServer(db_path=db_path, notes_dir=notes_dir, host="127.0.0.1", port=0)
    srv2.start()
    try:
        assert srv2.port != port1
        with _ChromiumHarness(width=1280, height=860) as browser:
            browser.load(srv2.url, expected_view="journal")
            browser.wait_until(
                lambda: (
                    browser.eval_js("document.documentElement.lang") == "ru"
                    and browser.eval_js("document.documentElement.className") == "light"
                ),
                msg="UI language=ru and theme=light hydrated from SQLite on restart/new port",
            )
            assert "Журнал" in browser.body_text()

            # Switch back to English -> restores English
            browser.set_view("settings", "general")
            browser.click('[data-testid="lang-option-en"]')
            browser.wait_until(
                lambda: browser.eval_js("document.documentElement.lang") == "en",
                msg="English language restored",
            )
            assert "Interface Language" in browser.body_text()
            assert browser.console_errors == []
    finally:
        srv2.stop()


# ---------------------------------------------------------------------------
# 6. R5: Git Settings Persistence Across Reload & Restart + Author Propagation
# ---------------------------------------------------------------------------

def test_r5_git_settings_persistence_reload_restart_and_author(tmp_path: Path) -> None:
    db_path = tmp_path / "r5_persist.db"
    notes_dir = tmp_path / "notes"
    git_repo_dir = tmp_path / "git_repo"
    git_remote_dir = tmp_path / "git_remote.git"
    subprocess.run(["git", "init", "--bare", str(git_remote_dir)], check=True, capture_output=True)

    repo_val = str(git_repo_dir)
    remote_val = str(git_remote_dir)
    branch_val = "main"
    author_name_val = "Alice Tester"
    author_email_val = "alice@example.com"
    token_val = "ghp_persist_secret_999"

    srv1 = LeaheHttpServer(db_path=db_path, notes_dir=notes_dir, host="127.0.0.1", port=0)
    srv1.start()
    try:
        port1 = srv1.port
        # Create one entry so Git sync has data to commit
        st, _ = _api(
            srv1.url,
            "/api/entries",
            method="POST",
            body={
                "entry_type": "quick",
                "initial_mood": 7,
                "primary_emotion": "Calm",
                "situation": "Git sync persistence test entry",
            },
        )
        assert st == 201

        with _ChromiumHarness(width=1280, height=860) as browser:
            browser.load(f"{srv1.url}/?view=sync_center", expected_view="sync_center")
            browser.wait_until(
                lambda: browser.get_value("#git-remote-url") is not None,
                msg="Git settings inputs rendered",
            )

            browser.set_value("#git-repo-dir", repo_val)
            browser.set_value("#git-remote-url", remote_val)
            browser.set_value("#git-branch", branch_val)
            browser.set_value("#git-author-name", author_name_val)
            browser.set_value("#git-author-email", author_email_val)
            browser.set_value("#git-token", token_val)

            # Wait for debounced auto-save to persist to SQLite (/api/settings/local)
            browser.wait_until(
                lambda: (
                    _api(srv1.url, "/api/settings/local")[1]["git"]["author_name"] == author_name_val
                    and _api(srv1.url, "/api/settings/local")[1]["git"]["has_token"] is True
                ),
                msg="debounced Git settings auto-saved to SQLite",
            )

            # Verify /api/sync/config still redacts token while exposing author_name/author_email
            st_cfg, sync_cfg = _api(srv1.url, "/api/sync/config")
            assert st_cfg == 200
            assert "token" not in sync_cfg["git"]
            assert sync_cfg["git"]["has_token"] is True
            assert sync_cfg["git"]["author_name"] == author_name_val
            assert sync_cfg["git"]["author_email"] == author_email_val

            # Reload page -> verify all fields auto-populated
            browser.reload(expected_view="sync_center")
            browser.wait_until(
                lambda: browser.get_value("#git-token") == token_val,
                msg="Git token repopulated after page reload",
            )
            assert browser.get_value("#git-repo-dir") == repo_val
            assert browser.get_value("#git-remote-url") == remote_val
            assert browser.get_value("#git-branch") == branch_val
            assert browser.get_value("#git-author-name") == author_name_val
            assert browser.get_value("#git-author-email") == author_email_val
            assert browser.console_errors == []
    finally:
        srv1.stop()

    # Restart server on a DIFFERENT port pointing to the same SQLite DB (new origin -> fresh localStorage)
    srv2 = LeaheHttpServer(db_path=db_path, notes_dir=notes_dir, host="127.0.0.1", port=0)
    srv2.start()
    try:
        assert srv2.port != port1
        with _ChromiumHarness(width=1280, height=860) as browser:
            browser.load(f"{srv2.url}/?view=sync_center", expected_view="sync_center")
            browser.wait_until(
                lambda: browser.get_value("#git-token") == token_val,
                msg="Git settings & token repopulated across server restart on new port",
            )
            assert browser.get_value("#git-repo-dir") == repo_val
            assert browser.get_value("#git-remote-url") == remote_val
            assert browser.get_value("#git-branch") == branch_val
            assert browser.get_value("#git-author-name") == author_name_val
            assert browser.get_value("#git-author-email") == author_email_val

            # Run Git Sync via API / UI using saved author_name & author_email -> verify git commit author
            st_sync, sync_res = _api(srv2.url, "/api/sync/git", method="POST", body={})
            assert st_sync == 200 and sync_res["status"] == "synced"
            log_out = subprocess.run(
                ["git", "-C", str(git_repo_dir), "log", "-1", "--format=%an <%ae>"],
                check=True,
                capture_output=True,
                text=True,
            ).stdout.strip()
            assert log_out == f"{author_name_val} <{author_email_val}>"

            # Explicitly clear token -> persists across restart as cleared
            browser.set_value("#git-token", "")
            browser.wait_until(
                lambda: _api(srv2.url, "/api/settings/local")[1]["git"]["has_token"] is False,
                msg="explicit token clear saved",
            )
            _, red_cfg = _api(srv2.url, "/api/sync/config")
            assert red_cfg["git"]["has_token"] is False and "token" not in red_cfg["git"]
            assert browser.console_errors == []
    finally:
        srv2.stop()

    # Restart once more on a third port to verify cleared token stays cleared while other fields stay populated
    srv3 = LeaheHttpServer(db_path=db_path, notes_dir=notes_dir, host="127.0.0.1", port=0)
    srv3.start()
    try:
        with _ChromiumHarness(width=1280, height=860) as browser:
            browser.load(f"{srv3.url}/?view=sync_center", expected_view="sync_center")
            browser.wait_until(
                lambda: browser.get_value("#git-remote-url") == remote_val,
                msg="Git remote_url hydrated on third restart",
            )
            assert browser.get_value("#git-branch") == branch_val
            assert browser.get_value("#git-author-name") == author_name_val
            assert browser.get_value("#git-author-email") == author_email_val
            assert browser.get_value("#git-token") == ""
            assert browser.console_errors == []
    finally:
        srv3.stop()

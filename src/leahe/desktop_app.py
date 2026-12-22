"""Standalone Linux Desktop GUI Window and Offscreen Screenshot Verifier for Leahe.

Primary shell: PySide6 QMainWindow + QWebEngineView.
Automatic fallback: GTK3 + WebKit2 4.1.
Never opens an external web browser.
Strictly ASCII/Unicode text without emojis.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from .demo_data import seed_clinical_demo_data
from .server import DEFAULT_DIST_DIR, LeaheHttpServer

WINDOW_TITLE = "Leahe \u2014 CBT & Self-Help"
MIN_WIDTH = 420
MIN_HEIGHT = 640

DESKTOP_CAPTURE_VIEWS: List[str] = [
    "journal",
    "studios_5step",
    "behavioral_ladders",
    "stats",
    "sos_breathing",
    "sync_center",
]

MOBILE_CAPTURE_VIEWS: List[str] = [
    "mobile_journal",
    "mobile_more_sheet",
    "mobile_5step",
    "mobile_stats",
    "mobile_sync",
]


def _is_sandboxed_or_offscreen() -> bool:
    if os.environ.get("QT_QPA_PLATFORM") == "offscreen":
        return True
    if not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
        return True
    if Path("/.dockerenv").exists() or Path("/run/.containerenv").exists():
        return True
    if os.environ.get("container"):
        return True
    return False


def _prepare_qt_environment(force_offscreen: bool = False) -> None:
    if force_offscreen or (not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY")):
        os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    if force_offscreen or _is_sandboxed_or_offscreen():
        os.environ.setdefault("QTWEBENGINE_CHROMIUM_FLAGS", "--no-sandbox")


def _start_local_server(
    db_path: Optional[Path] = None,
    notes_dir: Optional[Path] = None,
    port: int = 14200,
    dist_dir: Optional[Path] = None,
) -> LeaheHttpServer:
    try:
        server = LeaheHttpServer(
            db_path=db_path,
            notes_dir=notes_dir,
            host="127.0.0.1",
            port=port,
            dist_dir=dist_dir,
        )
        server.start()
        return server
    except OSError:
        if port == 0:
            raise
        server = LeaheHttpServer(
            db_path=db_path,
            notes_dir=notes_dir,
            host="127.0.0.1",
            port=0,
            dist_dir=dist_dir,
        )
        server.start()
        return server


def _launch_qt_window(
    server: LeaheHttpServer,
    width: int = 1280,
    height: int = 820,
    auto_close_ms: Optional[int] = None,
) -> int:
    _prepare_qt_environment(force_offscreen=False)

    from PySide6 import QtCore, QtWidgets, QtWebEngineCore, QtWebEngineWidgets

    class _LeaheWebPage(QtWebEngineCore.QWebEnginePage):
        def acceptNavigationRequest(self, url: QtCore.QUrl, nav_type, is_main_frame: bool) -> bool:
            scheme = url.scheme().lower()
            host = url.host().lower()
            if scheme in ("data", "about"):
                return True
            if scheme in ("http", "https") and host in ("127.0.0.1", "localhost", "::1"):
                return True
            return False

        def createWindow(self, win_type):
            return None

    class _LeaheMainWindow(QtWidgets.QMainWindow):
        def __init__(self) -> None:
            super().__init__()
            self.setWindowTitle(WINDOW_TITLE)
            self.setMinimumSize(MIN_WIDTH, MIN_HEIGHT)
            self.resize(width, height)

            self.web_view = QtWebEngineWidgets.QWebEngineView(self)
            self.web_page = _LeaheWebPage(self.web_view)
            self.web_view.setPage(self.web_page)
            self.setCentralWidget(self.web_view)
            self.web_view.load(QtCore.QUrl(server.url))

        def closeEvent(self, event) -> None:
            try:
                server.stop()
            finally:
                event.accept()

    app = QtWidgets.QApplication.instance() or QtWidgets.QApplication(sys.argv[:1])
    app.setApplicationName("Leahe")
    window = _LeaheMainWindow()
    window.show()

    if auto_close_ms is None:
        env_ms = os.environ.get("LEAHE_GUI_AUTOCLOSE_MS")
        if env_ms:
            try:
                auto_close_ms = int(env_ms)
            except ValueError:
                auto_close_ms = None

    if auto_close_ms is not None and auto_close_ms > 0:
        QtCore.QTimer.singleShot(auto_close_ms, window.close)

    try:
        return int(app.exec())
    finally:
        server.stop()


def _launch_gtk_window(
    server: LeaheHttpServer,
    width: int = 1280,
    height: int = 820,
    auto_close_ms: Optional[int] = None,
) -> int:
    import gi

    # Gtk 3.0 must be required strictly before WebKit2 4.1.
    gi.require_version("Gtk", "3.0")
    gi.require_version("WebKit2", "4.1")
    from gi.repository import GLib, Gtk, WebKit2

    window = Gtk.Window(title=WINDOW_TITLE)
    window.set_default_size(width, height)
    window.set_size_request(MIN_WIDTH, MIN_HEIGHT)

    webview = WebKit2.WebView()
    webview.load_uri(server.url)
    window.add(webview)

    def _on_destroy(*_args) -> None:
        try:
            server.stop()
        finally:
            Gtk.main_quit()

    window.connect("destroy", _on_destroy)
    window.show_all()

    if auto_close_ms is None:
        env_ms = os.environ.get("LEAHE_GUI_AUTOCLOSE_MS")
        if env_ms:
            try:
                auto_close_ms = int(env_ms)
            except ValueError:
                auto_close_ms = None

    if auto_close_ms is not None and auto_close_ms > 0:
        GLib.timeout_add(auto_close_ms, lambda: (window.destroy(), False)[1])

    try:
        Gtk.main()
        return 0
    finally:
        server.stop()


def launch_desktop_gui(
    db_path: Optional[Path] = None,
    notes_dir: Optional[Path] = None,
    port: int = 14200,
    width: int = 1280,
    height: int = 820,
    auto_close_ms: Optional[int] = None,
) -> int:
    """Start the embedded HTTP server and launch the standalone Linux desktop GUI window."""
    server = _start_local_server(db_path=db_path, notes_dir=notes_dir, port=port)
    preferred_backend = os.environ.get("LEAHE_GUI_BACKEND", "").strip().lower()

    if preferred_backend == "gtk":
        return _launch_gtk_window(server, width=width, height=height, auto_close_ms=auto_close_ms)

    try:
        return _launch_qt_window(server, width=width, height=height, auto_close_ms=auto_close_ms)
    except ImportError:
        return _launch_gtk_window(server, width=width, height=height, auto_close_ms=auto_close_ms)


def capture_gui_screenshots(
    output_dir: Path | str,
    dist_dir: Optional[Path] = None,
    views: Optional[List[str]] = None,
    timeout_seconds: float = 20.0,
) -> Dict[str, Any]:
    """Render Desktop (1440x900) and Mobile (390x844 + 360x800 check) views offscreen via QWebEngineView.

    Waits for `window.__LEAHE_READY__ === true` and `document.fonts.ready`, asserts zero
    horizontal overflow (`scrollWidth <= innerWidth`), and saves PNG screenshots.
    """
    _prepare_qt_environment(force_offscreen=True)

    from PySide6 import QtCore, QtWidgets, QtWebEngineCore, QtWebEngineWidgets

    out_path = Path(output_dir)
    out_path.mkdir(parents=True, exist_ok=True)
    target_dist = Path(dist_dir) if dist_dir is not None else DEFAULT_DIST_DIR

    capture_plan: List[Tuple[str, int, int, bool]] = []
    if views is not None:
        for v in views:
            is_mobile = v.startswith("mobile_")
            w, h = (390, 844) if is_mobile else (1440, 900)
            capture_plan.append((v, w, h, is_mobile))
    else:
        for v in DESKTOP_CAPTURE_VIEWS:
            capture_plan.append((v, 1440, 900, False))
        for v in MOBILE_CAPTURE_VIEWS:
            capture_plan.append((v, 390, 844, True))
        # Narrow mobile smoke check at 360x800
        capture_plan.append(("mobile_journal", 360, 800, True))

    with tempfile.TemporaryDirectory(prefix="leahe_screens_") as tmp_dir:
        tmp_path = Path(tmp_dir)
        db_file = tmp_path / "leahe.db"
        notes_folder = tmp_path / "notes"
        notes_folder.mkdir(parents=True, exist_ok=True)

        server = _start_local_server(
            db_path=db_file,
            notes_dir=notes_folder,
            port=0,
            dist_dir=target_dist,
        )
        seed_clinical_demo_data(server.db)

        console_errors: List[str] = []

        class _CapturePage(QtWebEngineCore.QWebEnginePage):
            def javaScriptConsoleMessage(self, level, message: str, line_number: int, source_id: str) -> None:
                if level == QtWebEngineCore.QWebEnginePage.JavaScriptConsoleMessageLevel.ErrorMessageLevel:
                    console_errors.append(f"{source_id}:{line_number}: {message}")

        app = QtWidgets.QApplication.instance() or QtWidgets.QApplication(sys.argv[:1])
        web_view = QtWebEngineWidgets.QWebEngineView()
        page = _CapturePage(web_view)
        web_view.setPage(page)

        def _pump_events(delay_s: float = 0.02) -> None:
            loop = QtCore.QEventLoop()
            QtCore.QTimer.singleShot(max(1, int(delay_s * 1000)), loop.quit)
            loop.exec()

        def _eval_js(script: str, wait_timeout: float = 5.0) -> Any:
            box: Dict[str, Any] = {"done": False, "value": None}
            loop = QtCore.QEventLoop()
            wrapped = f"JSON.stringify({script})"

            def _cb(val: Any) -> None:
                box["value"] = val
                box["done"] = True
                if loop.isRunning():
                    loop.quit()

            page.runJavaScript(wrapped, _cb)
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

        def _load_url(url: str) -> None:
            state = {"done": False, "ok": False}
            loop = QtCore.QEventLoop()

            def _on_load(ok: bool) -> None:
                state["done"] = True
                state["ok"] = ok
                if loop.isRunning():
                    loop.quit()

            web_view.loadFinished.connect(_on_load)
            timer = QtCore.QTimer()
            timer.setSingleShot(True)
            timer.timeout.connect(loop.quit)
            timer.start(int(timeout_seconds * 1000))
            try:
                web_view.load(QtCore.QUrl(url))
                if not state["done"]:
                    loop.exec()
            finally:
                timer.stop()
                try:
                    web_view.loadFinished.disconnect(_on_load)
                except Exception:
                    pass
            if not state["done"] or not state["ok"]:
                raise RuntimeError(f"Failed to load {url} (done={state['done']}, ok={state['ok']})")

        results: List[Dict[str, Any]] = []
        try:
            current_size: Optional[Tuple[int, int]] = None
            loaded_once = False

            for idx, (view_id, width, height, is_mobile) in enumerate(capture_plan):
                if current_size != (width, height):
                    web_view.setFixedSize(width, height)
                    web_view.resize(width, height)
                    web_view.show()
                    current_size = (width, height)
                    _load_url(f"{server.url}/?view={view_id}")
                    loaded_once = True
                elif not loaded_once:
                    _load_url(f"{server.url}/?view={view_id}")
                    loaded_once = True
                else:
                    switched = _eval_js(
                        f"""
                        (() => {{
                            if (typeof window.__LEAHE_SET_VIEW__ === 'function') {{
                                window.__LEAHE_SET_VIEW__({json.dumps(view_id)});
                                return true;
                            }}
                            if (typeof window.__leaheNavigate === 'function') {{
                                window.__leaheNavigate({json.dumps(view_id)});
                                return true;
                            }}
                            return false;
                        }})()
                        """
                    )
                    if not switched:
                        _load_url(f"{server.url}/?view={view_id}")

                if is_mobile:
                    _eval_js(
                        """
                        (() => {
                            const r = document.documentElement;
                            r.style.setProperty('--leahe-inset-top', '24px');
                            r.style.setProperty('--leahe-inset-bottom', '16px');
                            return true;
                        })()
                        """
                    )

                # Wait for deterministic render-ready hook and fonts.ready.
                deadline = time.monotonic() + timeout_seconds
                ready_state: Dict[str, Any] = {}
                while time.monotonic() < deadline:
                    res = _eval_js(
                        f"""
                        (() => {{
                            const target = {json.dumps(view_id)};
                            const ready = window.__LEAHE_READY__ === true;
                            const active = window.__LEAHE_ACTIVE_VIEW__ || null;
                            const fontsDone = document.fonts ? document.fonts.status === 'loaded' : true;
                            const canonicalMap = {{
                                mobile_journal: 'journal',
                                mobile_5step: 'studios_5step',
                                mobile_stats: 'stats',
                                mobile_sync: 'sync_center',
                            }};
                            const match = active === null || active === target || (canonicalMap[target] && active === canonicalMap[target]);
                            return {{
                                ready: ready && fontsDone && match,
                                rawReady: ready,
                                activeView: active,
                                fontsStatus: document.fonts ? document.fonts.status : 'unknown',
                            }};
                        }})()
                        """
                    )
                    if isinstance(res, dict) and res.get("ready"):
                        ready_state = res
                        break
                    ready_state = res if isinstance(res, dict) else {}
                    _pump_events(0.05)

                if not ready_state.get("ready"):
                    raise RuntimeError(
                        f"Timed out waiting for view '{view_id}' ready state: {ready_state}"
                    )

                # Allow two animation frames + brief settle for layout/SVG polish.
                _eval_js(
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
                raf_deadline = time.monotonic() + 3.0
                while time.monotonic() < raf_deadline:
                    if _eval_js("window.__LEAHE_RAF_DONE__ === true"):
                        break
                    _pump_events(0.02)
                _pump_events(0.15)

                metrics = _eval_js(
                    """
                    (() => {
                        const doc = document.documentElement;
                        return {
                            scrollWidth: doc.scrollWidth,
                            innerWidth: window.innerWidth,
                            scrollHeight: doc.scrollHeight,
                            innerHeight: window.innerHeight,
                            overflow: doc.scrollWidth > window.innerWidth,
                            activeView: window.__LEAHE_ACTIVE_VIEW__ || null
                        };
                    })()
                    """
                )
                if not isinstance(metrics, dict):
                    raise RuntimeError(f"Failed to read layout metrics for view '{view_id}'")
                if metrics.get("overflow"):
                    raise AssertionError(
                        f"Horizontal overflow detected on '{view_id}' at {width}x{height}: "
                        f"scrollWidth={metrics.get('scrollWidth')} > innerWidth={metrics.get('innerWidth')}"
                    )

                filename = (
                    f"mobile_360_{view_id.removeprefix('mobile_')}.png"
                    if (width, height) == (360, 800)
                    else f"{view_id}.png"
                )
                target_png = out_path / filename
                pixmap = web_view.grab()
                if pixmap.isNull() or not pixmap.save(str(target_png), "PNG"):
                    raise RuntimeError(f"Failed to save screenshot for '{view_id}' to {target_png}")

                results.append({
                    "view": view_id,
                    "viewport": f"{width}x{height}",
                    "file": str(target_png),
                    "scrollWidth": metrics.get("scrollWidth"),
                    "innerWidth": metrics.get("innerWidth"),
                    "overflow": bool(metrics.get("overflow")),
                    "activeView": metrics.get("activeView"),
                })

            if console_errors:
                raise AssertionError(f"Browser console errors detected: {console_errors}")

            return {
                "status": "ok",
                "output_dir": str(out_path),
                "screenshots": results,
                "console_errors": console_errors,
            }
        finally:
            try:
                web_view.close()
            except Exception:
                pass
            server.stop()


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        prog="leahe-desktop",
        description="Leahe standalone CBT desktop GUI and screenshot capture utility.",
    )
    parser.add_argument("--db", type=Path, default=None, help="Path to SQLite database file.")
    parser.add_argument("--notes-dir", type=Path, default=None, help="Path to Markdown notes directory.")
    parser.add_argument("--port", type=int, default=14200, help="Local HTTP server port (default: 14200).")
    parser.add_argument("--width", type=int, default=1280, help="Initial window width (default: 1280).")
    parser.add_argument("--height", type=int, default=820, help="Initial window height (default: 820).")
    parser.add_argument(
        "--capture-screenshots",
        type=Path,
        default=None,
        metavar="DIR",
        help="Render Desktop and Mobile views offscreen into DIR and exit.",
    )

    args = parser.parse_args(argv)
    if args.capture_screenshots is not None:
        report = capture_gui_screenshots(args.capture_screenshots)
        print(json.dumps(report, indent=2))
        return 0

    return launch_desktop_gui(
        db_path=args.db,
        notes_dir=args.notes_dir,
        port=args.port,
        width=args.width,
        height=args.height,
    )


if __name__ == "__main__":
    raise SystemExit(main())

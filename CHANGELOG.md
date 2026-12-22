# Changelog

All notable changes to Leahe are documented in this file.

## [1.0.5] - 2026-12-22

### Fixed
- **Checkboxes visibility (UI P0)**: Replaced `.leahe-range-*` classes on `<input type="checkbox">` controls in Thought Reflection, Behavioral Experiments, and Sync Center QR options with dedicated `.leahe-checkbox-sage` and `.leahe-checkbox-warm` classes so checkboxes render reliably.
- **Android LAN Sync token & error handling**: Preserved saved LAN tokens in `LocalApiServer.kt` when `"token"` is omitted during server toggle, returned HTTP `400` on peer sync errors, and surfaced errors cleanly in `SyncCenterView.jsx` with pulled/pushed counts.
- **Android soft keyboard & safe-area layout**: Separated `--leahe-ime-bottom` from `--leahe-inset-bottom` in `MainActivity.kt` so opening the keyboard no longer inflates `MobileBottomNav` over active inputs; fixed `ToastBanner` status bar offset and drawer/sheet bottom padding via `.leahe-safe-sheet-bottom` and `.leahe-main-scroll`.
- **Android backup & file restore**: Added `WebChromeClient.onShowFileChooser` (for JSON restore file picking) and `LeaheAndroid.exportFile` (for native JSON backup and Markdown report exports).
- **Distortion normalization & filtering**: Normalized cognitive distortion codes and display names across Python (`cbt_data.py`, `stats.py`, `database.py`, `notes.py`, `export.py`) and Android (`ClinicalLogic.kt`, `LocalApiServer.kt`) so CLI and GUI records merge cleanly in statistics and filtering. Also fixed legacy `"Personalization and Blame"` alias handling.
- **DAS vulnerability scoring denominator**: Fixed backend `compute_das_vulnerabilities` denominator from 5 to 7 per question to match the 1-7 Likert scale used in CLI and GUI.
- **Git sync askpass security & error redaction**: Switched Python `GIT_ASKPASS` script in `sync_engine.py` to read `LEAHE_GIT_USERNAME` and `LEAHE_GIT_TOKEN` from environment variables (fixing single-quote shell issues) and added credential redaction for Git error messages.
- **SQLite concurrency & request size limits**: Enabled WAL mode and 15s `busy_timeout` in `database.py`; enforced a 25 MB request body limit returning HTTP `413` in both Python and Android API servers.
- **Data integrity in editing & studios**: Preserved `null` outcome fields on quick check-ins in `EntryDetailDrawer.jsx`, replaced hardcoded `3 -> 7` mood gains in `DecatastrophizingStudio` with real before/after distress sliders, only saved Downward Arrow notes when toggled open, fixed the `"Equally scary"` tie comparison in `FearComparatorBuilder`, passed proper `step_order` when adding exposure steps, and wrapped async mutations across Journal, Studios, Notes, and Behavioral Lab in error handling.
- **Grounding breathing timer**: Eliminated nested state updates inside `setCountdown` (fixing StrictMode double cycle increments) and kept remaining seconds visible when paused.
- **Light & dark theme contrast & Tailwind v4 utilities**: Improved WCAG contrast for `--leahe-text-subtle` (dark/light) and `--leahe-warm` (light), converted `.leahe-text` and `.leahe-muted` to `@utility` rules so `hover:` variants compile, and prevented accidental destructive confirmation via `Enter` in `ConfirmDialog`.
- **i18n polish**: Added English display names for all Burns techniques (`EN_METHOD_NAMES`), fixed negative delta sign formatting in `StatsDashboardView`, and fixed stale `activeViewTag` closing in `MoreSheet`.
- **Mixed timestamp & locale-safe statistics**: Normalized timezone-aware timestamps to naive local time in `MoodEntry.parsed_datetime`, replaced locale-dependent `strftime("%A")` with `days_order[dt.weekday()]`, and normalized tag distortion lookups in `stats.py`.
- **Local API CORS hardening**: Restricted `Access-Control-Allow-Origin` on the local Python server to loopback, Vite dev, and Tauri origins (with `Vary: Origin`) instead of wildcard `*`.
- **Android sync timestamp parity**: Returned `"1970-01-01T00:00:00.000000Z"` for blank timestamps in `TimeUtils.normalizeUtcTimestamp` to match Python LWW conflict resolution.

### Added
- **Markdown report export**: Added `GET /api/export/markdown` in both Python and Android servers and an **Export Markdown Report** button in Audit & Backup settings.
- **Pending action commitments on Today**: Added a compact pending action steps section on the Today screen (up to 3 items) with one-tap completion.
- **5-Step Thought Reflection draft auto-save**: Automatically persists unfinished drafts to `localStorage` (`leahe_5step_draft_v1`) with an inline Clear Draft action.
- **Decoupled debounced History search & pagination**: Separated History filtering (200ms debounce, `limit`/`offset` Load More) from global reload so sidebar counts, Home counts, and Mood Timeline stay accurate.
- **Expanded entry editing & restore confirmation**: Added editing for primary emotion, initial mood, evidence for, and tags in `EntryDetailDrawer`, plus confirmation before restoring JSON backups.
- **Grounding to Reflection transition**: Added a calm action after grounding/breathing to move straight into Thought Reflection.
- **About Leahe & CLI `--version`**: Added an About card in General settings displaying version, platform, and entry count, and added `--version` to the CLI.
- **Release hygiene**: Updated `.gitignore` for Android build/cache outputs, untracked `gui/node_modules`, and aligned version to `1.0.5` across Python, GUI, Tauri, and Android packages.

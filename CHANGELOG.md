# Changelog

All notable changes to this project will be documented in this file.

## [0.1.0] - 2026-12-01

### Added
- Core `DevPulseClient` with WebSocket transport, exponential backoff reconnect, offline ring buffer queue, and Metro LAN host auto-detection.
- Network inspector plugin for `fetch` and `XMLHttpRequest` with header redaction, GraphQL operation detection, cURL generation, and request replay.
- Pure-JS React Fiber element & layout inspector (`<DevPulseInspectorRoot>`) with Touch-to-Inspect overlay and live style overrides.
- Console log & `ErrorUtils` global error capture plugin.
- Storage inspector plugin with `AsyncStorage` and `MMKV` adapters.
- JS thread FPS performance monitor, benchmark helper, Zustand/Redux state tracking, and custom command registry.
- Node CLI (`devpulse` / `rn-devpulse`) serving the dark-mode Web Dashboard UI.

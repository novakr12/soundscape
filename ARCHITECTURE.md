# Soundscape Architecture

## Layout
- `app/` — Next.js App Router pages, route handlers, and Server Actions:
  - `app/admin/` — Admin maintenance (`actions.ts`, `maintenance.tsx`: duplicate plays/songs, Navidrome cover refresh, unmatched Navidrome diagnostic & retry).
  - `app/viewpoint/` — Yearly and monthly recaps (`/viewpoint`, `/viewpoint/[month]`), share cards, streaks, discoveries.
  - `app/stats/`, `app/music/`, `app/charts/`, `app/feed/`, `app/party/`, `app/api/` — Analytics, playback, social feed, listening parties, and API routes.
- `components/` — Client player, waveform seekbar, visualizer, charts, theme/ambient accent controls, and UI primitives.
- `lib/` — Domain logic and PostgreSQL access (`postgres.ts`, `navidrome.ts`, `covers.ts`, `stats.ts`, `viewpoint.ts`, `dedupe*.ts`, `replaygain*`, `waveform*`).
- `tests/` — `node --import tsx --test` suite covering core logic, bridges, and utilities.

## Invariants
- Preserve `AGENTS.md` Next.js agent-rules blocks and check `node_modules/next/dist/docs/` before modifying Next.js APIs.
- Keep JS↔native bridge payloads backwards-compatible with `soundscape-android` and `soundscape-desktop`.
- Always run `make check` (`npm run format && npm run typecheck && npm run lint && npm test`) before committing.
- Deploy production updates with `docker compose up -d --build`.

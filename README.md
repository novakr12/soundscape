<p align="center">
  <img src="app/icon.svg" width="96" alt="Soundscape logo">
</p>

<h1 align="center">Soundscape</h1>

A self-hosted music tracker and player for Navidrome, OpenSubsonic servers (such as Gonic), Jellyfin, and any ListenBrainz-compatible player. Built with Next.js and PostgreSQL.

Companion apps: [Desktop (Linux & Windows)](https://github.com/novakr12/soundscape-desktop) · [Android](https://github.com/novakr12/soundscape-android) (0.10 or newer)

## Features

- **Tracking & stats**: live plays, charts, leaderboards, friends, new-release radar, yearly recaps, and Last.fm import/scrobbling.
- **Player**: Navidrome / OpenSubsonic full-song streaming (with Deezer/Apple Music previews as fallback), waveform seekbar, ReplayGain, crossfade, 10-band equalizer, visualizer, and sleep timer. The Android app can ask for smaller Opus copies on mobile data or for downloads (needs `ffmpeg` on the Navidrome server, which its Docker image includes); the now playing view then shows what is transcoded.
- **Now Playing & lyrics**: full-screen theater view with ambient cover tint, accent-tinted themes (optionally matched to the album cover and app icon), synced lyrics (Navidrome or [LRCLIB](https://lrclib.net)), quick finder, and light/dark themes.
- **Queue & radio**: drag-and-drop queue reordering, save queue as a Navidrome playlist, and song/artist radio.
- **Devices & listening parties**: remote playback and queue handoff across browsers, Desktop, and Android, plus synced listening parties.
- **Notifications & admin**: browser and mobile push notifications for followers, releases, milestones, and weekly recaps (requires HTTPS), plus Admin tools to merge/rename artists and songs or retry unmatched Navidrome tracks.

## Run it

Development:

```bash
docker compose up
```

Production (listens on `127.0.0.1:3000`):

```bash
echo "AUTH_SECRET=$(openssl rand -base64 32)" > .env
docker compose -f docker-compose.yml -f compose.prod.yml up -d --build
```

Open the app, sign up, and follow **Connect** to link your player or Navidrome / OpenSubsonic server (use a Docker-reachable URL such as `http://host.docker.internal:4533`). Local production overrides belong in `compose.local.yml`, which `scripts/update.sh` applies if present. `/health` returns `200` when PostgreSQL is reachable and `503` otherwise.

### Optional bundled Navidrome

If you don't already run a Navidrome or OpenSubsonic server, enable the optional `navidrome` Compose profile alongside Soundscape:

```bash
MUSIC_DIR=/path/to/music docker compose --profile navidrome up
```

In production, set `COMPOSE_PROFILES=navidrome` and `MUSIC_DIR=/path/to/music` in `.env` (so `scripts/update.sh` keeps Navidrome running across updates), then enter `http://navidrome:4533` on the **Connect** page.

## Configuration (`.env`)

| Variable | Description |
|---|---|
| `AUTH_SECRET` | Encrypts the saved Navidrome, Jellyfin, ListenBrainz and Last.fm logins (required in production). Backups don't include it, so keep a copy and use the same value when you restore on another machine |
| `SIGNUPS` | Account registration: `open` (default), `invite`, or `closed` |
| `ADMIN_USERS` | Comma-separated admin usernames (enables Admin page and artist/song merge & rename) |
| `LASTFM_API_KEY` | Last.fm API key for history import and scrobbling |
| `LASTFM_SHARED_SECRET` | Last.fm shared secret for live scrobbling |
| `PUSH_CONTACT` | `mailto:` contact address for web push services |
| `APPLE_MUSIC_COUNTRY` | Two-letter Apple Music store code for previews (default `us`) |
| `TIME_ZONE` | Time zone for days, streaks and months, such as `America/New_York` (default `Europe/Belgrade`) |
| `COMPOSE_PROFILES` | Set to `navidrome` to run the optional bundled Navidrome container |
| `MUSIC_DIR` | Host music folder mounted read-only into bundled Navidrome (default `./music`) |
| `NAVIDROME_PORT` | Host port for bundled Navidrome (default `4533`) |
| `ND_TRANSCODINGCACHESIZE` | Disk space bundled Navidrome uses to keep converted Opus songs (default `2GB`) |
| `BACKUP_DIR` | Folder `scripts/backup.sh` and `scripts/update.sh` write backups to, such as `~/soundscape-backups` (default `~/soundscape-backups`). The nightly timer reads it on every run, and a `[dir]` argument to `scripts/backup.sh` or `scripts/install-backup-timer.sh` overrides it |
| `BACKUP_KEEP` | How many backups to keep before the oldest are deleted (default `14`) |

## Commands

| Command                                                                          | Description                                            |
| -------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `npm test` / `npm run test:api` / `npm run test:e2e`                             | Unit / API / Playwright smoke tests (`BASE_URL`)       |
| `npm run lint` / `npm run format` / `npm run typecheck`                          | Biome lint/format and TypeScript check                 |
| `npm run db:covers` / `db:albums` / `db:genres` / `db:photos` / `db:artist-info` | Backfill covers, albums, genres, photos, and bios      |
| `npm run db:dedupe`                                                              | Find or remove duplicate plays (`--apply` to delete)   |
| `scripts/update.sh`                                                              | Back up, pull, rebuild, and restart production         |
| `scripts/backup.sh [dir]` / `scripts/restore.sh <file>`                          | Back up or restore data                                |

In production, run `npm` commands inside the `tools` container:

```bash
docker compose -f docker-compose.yml -f compose.prod.yml run --rm --build tools <command>
```

## License

[AGPL-3.0-or-later](LICENSE). Copies and modified versions must preserve the "Soundscape by novakr12" credit; see [NOTICE](NOTICE).

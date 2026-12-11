# SoundOff!

A social music game for friends. Each week a league gets a theme (like "Best
Driving Song" or "Guilty Pleasures"). Everyone anonymously submits a YouTube
track, the app builds a shuffled shared playlist, you listen and spend points
on your favorites, and then it reveals who picked what and who voted for what.

> **Status:** early development (Milestone 0). The monorepo skeleton exists; game features are not built yet.

## Planned stack

- TypeScript throughout
- React + Vite mobile-first PWA (`web/`)
- Node.js + Fastify API on Google Cloud Run (`server/`)
- Firestore (accessed only through the server)
- Shared types and scoring logic (`shared/`)
- YouTube IFrame Player API for playback; YouTube Data API for metadata

Designed to run on free-tier hosting for small private leagues (10 to 20 players).

## Documentation

- [Requirements and development plan](docs/requirements.md)
- [Contributor and AI-assistant guide](CLAUDE.md)
- [Security policy](SECURITY.md)

## Local development

Requires Node 22 (see `.nvmrc`).

```sh
npm ci
npm run dev      # server: http://localhost:8080/api/health, web: http://localhost:5173
npm run lint && npm run typecheck && npm test
```

Copy `.env.example` to `.env` (it is git-ignored; never commit it). In development the server loads it
automatically. `PORT` defaults to 8080. The example sets `DATABASE=memory`, so everything runs with nothing
installed and all data is forgotten when the server stops. Use `DATABASE=firestore` with the emulator (below) to keep data. See `CLAUDE.md` for all commands and conventions.

### Firestore emulator

Plain `npm test` needs no emulator: the database tests run against an in-memory model. To also run them
against the real Firestore emulator, install **Java 21 or newer** (Windows: `winget install EclipseAdoptium.Temurin.21.JDK`),
then:

```sh
npm run test:emulator   # starts the emulator, runs the server tests (including the emulator-only ones), stops it
npm run emulator        # or start it yourself on 127.0.0.1:8081 and leave it running
```

The first run downloads the emulator. It uses a `demo-` project, so no real Google project is touched. CI
runs `npm run test:emulator` on every pull request.

### Trying the scheduled tick locally

With the emulator running (`npm run emulator`) and these in your `.env`:

```
NODE_ENV=development
ALLOW_UNAUTHENTICATED_TICK=true
FIRESTORE_EMULATOR_HOST=127.0.0.1:8081
GOOGLE_CLOUD_PROJECT=demo-soundoff
```

start `npm run dev` and call the endpoint:

```sh
curl.exe -s -X POST http://localhost:8080/internal/tick
# first call:   {"ok":true,"changed":true,"count":1,"slot":...}
# repeat call:  {"ok":true,"changed":false,"count":1,"slot":...}   (same 5-minute window)
```

The server refuses to start with `ALLOW_UNAUTHENTICATED_TICK=true` unless `NODE_ENV=development`. Setting up
the real scheduler is covered in `docs/scheduler.md`.

## Secret scanning

This is a public repository, so secrets must never be committed. Install the
pre-commit hook once per clone:

```sh
pip install pre-commit    # or: brew install pre-commit
pre-commit install
```

CI also scans the full history of every pull request with gitleaks. If a secret
is ever committed, rotate it immediately. See `CLAUDE.md` and `SECURITY.md`.

## License

[GNU General Public License v3.0](LICENSE)

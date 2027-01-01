# Wasel — Ride-Hailing Prototype for MENA

[![CI](https://github.com/radalzubi/wasel-prototype/actions/workflows/ci.yml/badge.svg)](https://github.com/radalzubi/wasel-prototype/actions/workflows/ci.yml)

I built the first Wasel rider and driver apps in React and Capacitor to test a dispatch question. **Can a driver farther away get the first offer?**

Yes. Give two available drivers the same activity score of 0.8 and no idle bonus. A Silver driver at the pickup scores **0.680**. A Platinum driver 1 km away scores **0.780**. The extra tier weight offsets the distance penalty. Beyond 5 km, neither driver qualifies.

[Read the ranking code](backend/src/dispatch_engine/scoring.ts) · [Check the example](backend/tests/scoring.test.js) · [Architecture](ARCHITECTURE.md) · [Rad AlZubi](https://github.com/radalzubi)

This is the historical prototype. [Wasel-MVP](https://github.com/radalzubi/Wasel-MVP) is the later Expo and React Native implementation with tier-specific radii, ratings and database-backed dispatch. [Wasel Simulation](https://github.com/radalzubi/wasel-sim) models the business assumptions separately.

## Reproduce a decision

```sh
cd backend
npm ci --ignore-scripts
npm test
```

These tests need no account. They exercise eligibility, scoring and tie breaks with a fixed clock. The audit rows and trip record use the same component values as the ranking, before rounding distances for display. Equal scores favor the shorter displayed distance, then the lower driver ID.

The test covers the ranking step. The prototype still writes assignments and offers separately. See the [mobile version’s transaction](https://github.com/radalzubi/Wasel-MVP/blob/main/backend/supabase/migrations/016_dispatch.sql) for the concurrency work.

## What's in here

| Component | Path | Stack |
|-----------|------|-------|
| Rider app | `RIDER/Ride-hailing app for MENA/` | React 18, Vite, Tailwind, MUI/Radix, Google Maps, Capacitor (iOS/Android) |
| Driver app | `driver_app/` | React 18, Vite, Supabase Realtime, Capacitor |
| Backend API | `backend/` | Node.js, Express, TypeScript, Zod, Helmet, rate limiting |
| Database | `backend/supabase/` | Supabase Postgres, RLS policies, pg_cron, 9 migrations + seeds |
| Shared types | `shared/` | TypeScript types for drivers, riders and trips |
| Dispatch research | `RIDER/wasel_bmp/` | Python matching model + simulation notebook |
| Docs | `ARCHITECTURE.md`, `SETUP.md`, `docs/` | Architecture, dispatch flow, env vars, testing playbook |

## Architecture

```mermaid
flowchart LR
    R[Rider app] -- REST --> API[Express API]
    D[Driver app] -- REST --> API
    API -- service role --> DB[(Supabase Postgres)]
    API --> BMP[BMP dispatch engine]
    BMP -- insert trip_offers --> DB
    DB -- Realtime --> D
    R & D -- Phone OTP --> AUTH[Supabase Auth]
```

### Trip lifecycle

1. The rider requests a trip (`POST /api/trips`) and the backend stores it as `requested`.
2. The dispatch engine scores every online, available driver within 5 km.
3. The best match gets a `trip_offers` row with a 15-second expiry, delivered to
   the driver app over Supabase Realtime. Expired offers are swept by `pg_cron`.
4. The driver accepts or declines (`POST /api/trips/:id/accept|decline`). A decline moves
   the offer to the next candidate.
5. The trip advances `accepted → en_route → arrived → in_progress → completed`,
   with every transition written to an append-only `trip_status_history` table.

## Dispatch: Best Match Priority (BMP)

`backend/src/dispatch_engine/scoring.ts` ranks candidates with a weighted score:

```
score = 0.40 × proximity      (linear falloff to 0 at the 5 km radius)
      + 0.30 × subscription   (tier weight: Silver 0.40, Gold 0.70, Platinum 1.00)
      + 0.20 × activity       (acceptance rate − cancellation rate)
      + 0.10 × idle bonus     (ramps to full after 10 minutes waiting)
```

The idle bonus grows for the first ten minutes. The backend sends each eligible candidate’s score and its four components to `dispatch_log`.

`RIDER/wasel_bmp/` holds the research behind a later version of the protocol
(v3.0, `matching.py`): hard eligibility filters (ratings, vehicle condition,
capacity, shift-hour fatigue limits, ETA SLAs per ride product), ETA-first soft
scoring, and daily ride caps per subscription tier, evaluated in
`simulate.ipynb`.

![BMP dispatch analysis](RIDER/wasel_bmp/bmp_dispatch_analysis.png)

## Features

**Rider app.** Phone-OTP login, map-based pickup and destination, ride
products (economy and comfort), fare summary in JD, trip history, saved
places, an "Explore Amman" screen, and a live Jordan news feed. Full **Arabic
and English** support and light/dark themes.

**Driver app.** Onboarding, online/offline toggle, real-time ride offers with
countdown, GPS-tracked navigation through each trip stage, earnings, trip
history and subscription management.

**Backend.** JWT auth middleware (`requireAuth`, `requireDriver`), Zod request
validation, Helmet and rate limiting, an admin API (metrics, dispatch log,
manual dispatch override), and an in-memory store fallback for development.

## Running locally

Prerequisites: Node.js 18+ and a Supabase project. `SETUP.md` covers this in
full; the short version:

```bash
# 1. Database: run backend/supabase/schema.sql, then the migrations in order
# 2. Configure each app from its .env.example
cp backend/.env.example backend/.env
cp "RIDER/Ride-hailing app for MENA/.env.example" "RIDER/Ride-hailing app for MENA/.env"

# 3. Install and start each service
npm --prefix backend install && npm run backend     # API on :3001
npm --prefix driver_app install && npm run driver   # driver app on :5174
npm --prefix "RIDER/Ride-hailing app for MENA" install && npm run rider   # rider app on :5173
```

Health check: `curl http://localhost:3001/health`

[CI](.github/workflows/ci.yml) runs matching tests and builds the
backend (tsc), the driver app (tsc + Vite) and the rider app (tsc + Vite) on every
push to `main` and every pull request.

### End-to-end flow test

`backend/tests/flow.js` drives the full ride (request → offer → accept → every
status transition → rider history) against a running backend:

```bash
cd backend && npm run test:flow:stack
```

### Native builds

Both apps are wrapped with Capacitor:

```bash
npm --prefix driver_app run build:ios && npm --prefix driver_app run open:ios
```

## Status

This was the v1 prototype and is no longer under active development. Work
continued in [Wasel-MVP](https://github.com/radalzubi/Wasel-MVP), and the
market and demand modelling lives in
[wasel-sim](https://github.com/radalzubi/wasel-sim).

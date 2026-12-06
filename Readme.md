# StateSync — Websites That Resume Themselves

Hackathon problem statement **SNH-WD-01**. A web app that reconstructs a user's exact *working state* (not just saved data) across devices, connectivity loss, crashes and long gaps.

**Live demo:** `https://state-sync-seven.vercel.app`  
**API:** `https://statesync-zrym.onrender.com/api/health`
 **Demo video:** `https://www.loom.com/share/1cf8e86df46e41a69a80c97daf383ea6`

## The problem

Web apps lose context when users change devices, lose connectivity, close the browser, crash, or come back days later. StateSync captures the whole working state and rebuilds it anywhere.

## Demo app: DashBuilder

A dashboard editor with a 3-step workflow: **Choose template → Configure widgets → Review & Publish**. Widgets are bar charts, line charts, stat cards and tables, plus a Temp Calc panel whose result stays unsaved. This gives the state layer real things to capture: workflow step, selected widget, unsaved edits, scroll position, open panels and a temporary calculation.

## What "state" means here

One JSON snapshot per user and document:

| Field | Contents |
|---|---|
| `workflow` | current step, completed steps |
| `ui` | selected widget, route, scroll position, open panels |
| `document` | template and widgets, each with `widgetVersion` and `updatedAt` |
| `unsaved` | dirty widget ids, pending (partially completed) actions |
| `tempCalc` | temporary calculation inputs and result |
| `permissions` | `editor` or `viewer` |
| meta | `userId`, `docId`, `deviceId`, `deviceName`, `version`, `updatedAt` |

## Architecture

```mermaid
flowchart LR
  subgraph Device A
    UA[React UI + Zustand store] --> IDA[(IndexedDB snapshot + outbox)]
    IDA --> SEA[Sync engine]
  end
  subgraph Device B
    UB[React UI + Zustand store] --> IDB[(IndexedDB snapshot + outbox)]
    IDB --> SEB[Sync engine]
  end
  SEA <-->|push / pull, JWT| API[Express API]
  SEB <-->|push / pull, JWT| API
  API --> DB[(MongoDB Atlas: StateHead + StateHistory)]
```

## How it works

**State capture.** All app state lives in one Zustand store. Every change is written to IndexedDB after a 500 ms debounce, and flushed immediately when the page is closing (`pagehide`), so a crash or closed tab loses nothing.

**Synchronization.** The client pushes snapshots to `POST /api/state` with the `baseVersion` it was based on. The server accepts a push only if `baseVersion` equals the current version, then increments the version and stores the snapshot (the last 20 versions are kept). The client pulls the latest state on login, on tab focus, on reconnect, and every few seconds while online.

**Offline / online transitions.** The app watches the browser `online` / `offline` events and pings `/api/health`. While offline, edits keep working and snapshots are queued in an IndexedDB outbox. On reconnect the queue is flushed in order. A status badge shows Online, Offline (N queued), Syncing, Synced or Conflict. Demo Controls include a *Simulate offline* switch.

**Conflict resolution.** If the server returns `409` (someone else changed the document), the client runs a per-widget three-way merge between the last common base, the local snapshot and the server snapshot:

- changed on one side only: take that side
- added or removed on one side: apply it
- changed on both sides, or deleted on one side and edited on the other: show the **Resolve Conflicts** dialog with *Keep mine*, *Keep theirs* and *Keep both*

The resolved result is pushed with the latest server version as the new base, and both devices converge.

**Cross-device recovery.** On login from any device the app compares the local and server snapshots and shows: *"You were editing '<doc>' on <device> at step <n> with <k> unsaved changes, <time ago>."* **Resume** restores the step, selected widget, widgets, unsaved edits, open panels, temp calculation, scroll position and route. Unfinished actions (such as an unconfirmed publish) can be continued or cancelled.

**Permissions.** Roles are `editor` and `viewer`; the server rejects writes from viewers.

## Tech stack

React (Vite), Zustand, React Router, Recharts, idb-keyval, Express, MongoDB with Mongoose, JWT, Vitest.

## Run locally

```bash
# server
cd server
cp .env.example .env     # fill in MONGO_URI and JWT_SECRET
npm install
npm run dev              # http://localhost:5000

# client (second terminal)
cd client
cp .env.example .env     # set VITE_API_URL=http://localhost:5000
npm install
npm run dev              # http://localhost:5173
```

Run the tests with `npm test` in `client/` and in `server/`.

Demo login: `editor@demo.com` / `demo1234`.

## Environment variables

| Where | Name | Purpose |
|---|---|---|
| server | `MONGO_URI` | MongoDB Atlas connection string |
| server | `JWT_SECRET` | secret for signing login tokens |
| server | `CLIENT_URL` | frontend origin allowed by CORS |
| client | `VITE_API_URL` | base URL of the API |

## Demo script (about 2 minutes)

1. Log in on two windows (a normal one and an incognito one) as the same user and open the same dashboard. Both show **Synced**.
2. Window A: turn on **Simulate offline** and rename a widget. The badge shows *Offline (1 queued)*.
3. Window B: rename the same widget differently and wait for **Synced**.
4. Window A: turn offline off. The **Resolve Conflicts** dialog appears. Choose *Keep both*. Both windows show the same result.
5. Log in again on a fresh window to see the **Resume** banner and restore the exact working state.
6. Close the tab mid-edit and reopen it: the unsaved edit is still there.

## Limitations

- Sync uses polling every few seconds rather than WebSockets.
- State belongs to one user and is synced across that user's devices; two different accounts editing one document is not supported.
- Only the last 20 versions per document are kept.
- The demo uses dummy chart data.
- On a free hosting tier the API may take about a minute to wake up after being idle.

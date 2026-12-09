# Architecture

## The one rule

The language model never touches the database. It emits tool calls; the server
validates and executes them. Everything else follows from that.

## Request flow

```
app ──text──▶ POST /assistant/message
                │
                ▼
        runAssistant()                       assistant/agent.ts
                │
                ├─ load user, timezone, preferences, memory facts
                ├─ build a schedule digest for [now-1d, now+7d]
                ├─ system prompt (date, zone, memory, rules)
                ├─ conversation history (last 12 messages)
                │
                ▼
        LLMProvider.chat(messages, tools)    providers/llm/*
                │
                ├── no tool calls ──▶ reply, done
                │
                └── tool calls ──▶ executeTool()   tools/executor.ts
                                      │
                                      ├─ validate arguments
                                      ├─ read/write through services
                                      ├─ conflict check with buffer
                                      └─ result JSON back to the model
                                      (loop, max 6 rounds)
```

### Preview vs. apply

`ToolContext.preview` decides whether a mutation is real.

- **preview** — the tool validates fully, then writes a `PendingAction` row with its
  normalised arguments and a human summary. The reply lists what *would* happen.
  Confirming calls `applyPendingActions()`, which replays the stored calls with
  `preview: false`.
- **apply** — the tool writes immediately and records a `ChangeLog` entry with
  `source: 'voice'`, which is what makes `undo_last_change` work.

Auto-confirm is user intent, and it is applied conservatively: when enabled and a turn
produces **exactly one** staged action, that action is applied and the preview card is
skipped. Anything larger still asks.

### Why tools and not JSON output

A model returning free-form JSON can hallucinate ids, skip validation and write
inconsistent rows. Tool calls are declarative and name-checked by the provider, and the
executor can answer with a correction ("end must be after start") that the model uses on
the next round. Several tests assert exactly that loop.

## Time handling

- Every instant is stored as a UTC `DateTime` in SQLite/Postgres.
- The user's IANA zone lives on `User.timezone` and is passed explicitly into every
  tool, formatter and recurrence expansion.
- A datetime argument **must** carry an offset. A bare local time is rejected, because
  silently assuming the server's zone is the classic way a 3pm meeting becomes 4pm.
- A bare date (`2026-12-10`) is accepted and anchored to 09:00 local.
- Recurrence is expanded in **floating** local time and re-anchored to the zone, so
  "gym 7am" stays 7am through DST rather than drifting an hour twice a year.
  `tests/recurrence.test.ts` asserts this across 29 March.

## Planning

`planning/conflicts.ts` and `planning/free-slots.ts` are pure functions over intervals,
which is why they are cheap to test exhaustively.

`planRange()`:

1. Load fixed events, unscheduled tasks and preferences.
2. Expand recurrences into busy blocks.
3. Order open tasks by priority, then deadline.
4. For each, walk per-day windows, subtract busy blocks expanded by the buffer, and take
   the first gap long enough.
5. Reject a placement that would finish after the task's deadline.
6. Return the plan (cached by id, 30-minute TTL) — nothing is written.

`applyPlan()` then sets times only on the task blocks. Existing events in the plan are
left exactly where they were.

## Data model

```
User ──1:1── Preferences
 │
 ├──1:N── Item ──1:N── Reminder
 │         type: event | task | reminder | note
 │         status: pending | done | cancelled
 │         recurrenceRule (RFC 5545), exdate (skipped occurrence)
 │
 ├──1:N── MemoryFact        key/value, source: onboarding|conversation|manual
 ├──1:N── ChangeLog         before/after JSON snapshots → undo + per-item history
 ├──1:N── Conversation ──1:N── Message
 ├──1:N── DevicePushToken
 └──1:N── RefreshToken      only a SHA-256 hash is stored

PendingAction               staged tool calls awaiting confirmation
JobRun                      idempotency ledger for background jobs
```

`ChangeLog` is append-only. Undo flips `undone` and reverses the recorded action; it
never deletes history, so the audit trail stays intact.

## Notifications

Two delivery paths, one source of truth:

1. **Local (primary)** — the app mirrors `Item.reminders` into `expo-notifications`,
   so alerts fire offline. It cancels and reschedules whenever the item set changes.
2. **Push (backup)** — `jobs/scheduler.ts` polls due reminders every 30 seconds and
   pushes through Expo. Each reminder is claimed with
   `updateMany({ delivered: false })` before sending, so a reminder can never be
   delivered twice; `JobRun` does the same for briefings and reviews.

Moving an item shifts its undelivered reminders by the same delta; cancelling or
completing deletes them. Both paths key on `reminder.id`, so a duplicate is
recognisable client-side.

## Offline and sync

The app reads SQLite first, always. `POST /sync/pull { since }` returns items updated
after the cursor plus preferences and memory; the local upsert keeps whichever row has
the newer `updatedAt`. Manual edits write locally and then attempt the server — a
network failure keeps the local write and flags the UI offline.

A voice message needs the network. If it fails, the transcript goes into an `outbox`
table and is replayed on the next successful sync, with the UI saying so.

## Security

- Argon2id password hashing; refresh tokens stored as HMAC hashes and rotated on use.
- Access tokens are 15-minute JWTs; the app refreshes transparently and retries once.
- `/assistant/message` is rate-limited per user (30/min).
- Every query is scoped by `userId` at the service layer; ids from the model are
  verified to belong to the caller before use.
- Auth responses are whitelisted field-by-field — the Prisma row (with `passwordHash`)
  is never serialised.

# API contract

Base: `https://libreta.joakososa.dev/api`. Behind Cloudflare Access; every request needs the Access session (the
browser sends it automatically; Access adds `Cf-Access-Jwt-Assertion`). JSON in and out. Names are in English
(ADR-0010, English for code, API and database; Spanish for the UI).
All responses: `Cache-Control: no-store`. Errors: `{ "error": string }` (plus `current` on 409).

## Types

```ts
type Note = {
  id: string;               // UUID
  text: string;             // 1..2000 chars, trimmed
  createdAt: string;        // ISO 8601 UTC
  updatedAt: string;        // ISO 8601 UTC
  version: number;          // starts at 1, +1 on every update
  deletedAt: string | null; // set when soft-deleted
};
```

```ts
type CardState = "inbox" | "week" | "backlog" | "reference" | "done" | "discarded";

type Card = {
  id: string;                // UUID
  text: string;              // 1..500 chars, trimmed
  note: string;              // 0..5000 chars, trimmed
  links: { url: string; title: string }[]; // 0..20; url http(s) up to 2000 chars; title "" when none
  state: CardState;
  stateSince: string;        // ISO 8601 UTC: when it entered its current state
  day: string | null;        // YYYY-MM-DD, only when state = "week"
  time: string | null;       // HH:MM, only when state = "week"
  dueDate: string | null;    // YYYY-MM-DD
  position: number | null;   // place in a manually ordered section; null = after the ordered ones
  createdAt: string;         // ISO 8601 UTC
  updatedAt: string;         // ISO 8601 UTC
  version: number;           // starts at 1, +1 on every update
};
```

## Endpoints

### `GET /api/me`
→ `200 { "email": string }`

### `GET /api/notes`
→ `200 Note[]` visible notes, newest first.

### `POST /api/notes`
Body: `{ "id"?: string /* UUID */, "text": string }`
- `201 Note` created
- `200 Note` same `id` and `text` already existed (safe retry)
- `400` invalid input · `409` the `id` exists with another text

### `PATCH /api/notes/:id`
Body: `{ "version": number, "text"?: string, "delete"?: true }` (at least one of `text`, `delete`)
- `200 Note` updated (or soft-deleted: `deletedAt` set)
- `400` invalid input · `404` unknown or deleted · `409 { error, current: Note }` stale `version`

### `GET /api/cards`
→ `200 Card[]` every card, in any state, oldest `createdAt` first (spec: `docs/specs/cards-api.md`).

### `POST /api/cards`
Body: `{ "id"?: string /* UUID */, "text": string, "note"?: string, "links"?: { url, title? }[],
"state"?: "inbox" | "week" | "backlog" | "reference", "day"?: string, "time"?: string, "dueDate"?: string }`
(`day` and `time` only with `state: "week"`). Links inside `text` are moved to `links` (CAPI-03).
- `201 Card` created
- `200 Card` same `id` and `text` already existed (safe retry)
- `400` invalid input · `409 { error, current: Card }` the `id` exists with another text

### `PATCH /api/cards/:id`
Body: `{ "version": number }` plus at least one of `text`, `note`, `links`, `state`, `stateSince`, `day`, `time`,
`dueDate`, `position` (`null` clears `day`, `time`, `dueDate`, `position`). Changing `state` sets `stateSince` to
now unless sent; leaving `week` clears `day` and `time`; changing `day` clears `time` unless sent; changing `state`
or `day` clears `position` unless sent. There is no delete: discarding is `state: "discarded"`.
- `200 Card` updated
- `400` invalid input · `404` unknown card · `409 { error, current: Card }` stale `version`

### `POST /mcp` (MCP connector)
MCP Streamable HTTP, stateless: one JSON-RPC message per POST, plain JSON answer, no `Mcp-Session-Id`
(spec: `docs/specs/mcp.md`, ADR-0013). Same Access gate and `Cache-Control: no-store` as `/api/*`. Tools:
`ping_list_notes { limit? }` and `ping_add_note { id?, text }`. Tool errors are results with `isError: true`
(message in Spanish); an unknown tool is a JSON-RPC error. `GET` and `DELETE /mcp` answer `405`.

## Status codes common to every route

| Code | When |
| --- | --- |
| 401 | Missing, invalid, expired or foreign Access token |
| 403 | Valid token for an email that is not allowed |
| 404 | Unknown route |
| 500 | Access not configured on the Worker (fail closed) or unexpected error |

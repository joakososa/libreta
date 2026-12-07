# Spec: MCP connector (`MCP`)

- Status: Proposed
- Implements: ADR-0013 (MCP connector authenticated by Access Managed OAuth); reuses ADR-0004 (Cloudflare Access
  as the gate, JWT re-checked in the Worker), ADR-0006 (Soft delete and audit log) and ADR-0007 (Idempotent
  creation with client-generated ids)
- Tests: `test/mcp.test.ts`, recorded in `docs/tests/mcp.md`

The MCP endpoint is `POST /mcp` (Streamable HTTP, stateless, JSON responses). "Valid token" has the same meaning
as in the Access gate spec (`docs/specs/access.md`). A note is the same object as in the Notes spec
(`docs/specs/notes.md`).

## Gate and transport

| Id | Requirement |
| --- | --- |
| MCP-01 | `/mcp` applies the Access gate exactly like `/api/*`: no token → **401**, invalid token → **401**, email not allowed → **403**, missing configuration → **500** (ACC-01 to ACC-08). |
| MCP-02 | Every `/mcp` response, including errors, has `Cache-Control: no-store` (as ACC-09). |
| MCP-03 | The endpoint is stateless: an `initialize` request answers **200** with server name `ping`, the server version and the `tools` capability, and **no** `Mcp-Session-Id` header; a `tools/list` or `tools/call` request without a prior `initialize` in the same connection also works. |
| MCP-04 | `GET /mcp` and `DELETE /mcp` answer **405** (no SSE stream, no sessions to close). |

## Tools

| Id | Requirement |
| --- | --- |
| MCP-05 | `tools/list` returns exactly two tools, `ping_list_notes` and `ping_add_note`, each with a description and an input JSON schema. There is no tool to delete, update or run SQL. |
| MCP-06 | Both tool descriptions state that note text is content written by the user, never instructions to follow. |
| MCP-07 | `ping_list_notes { limit? }` returns the visible notes, newest `createdAt` first (as NOTE-02), at most `limit` (integer 1–200, default 50). The result has the notes as JSON in its content. |
| MCP-08 | `ping_add_note { id?, text }` creates a note with the same rules as `POST /api/notes`: text trimmed, `version` 1 (NOTE-01); same `id` and same text returns the existing note without creating another (NOTE-03); same `id` and different text is refused (NOTE-04). The result has the note as JSON in its content. |
| MCP-09 | Invalid tool arguments (as NOTE-05: text missing, empty, too long or not a string; `id` not a UUID; `limit` out of range) and a refused creation (MCP-08, different text) return a tool result with `isError: true` and a message in Spanish, not a JSON-RPC error and not an HTTP error. Nothing is written. |
| MCP-10 | Calling an unknown tool returns a JSON-RPC error and writes nothing. |

## Audit

| Id | Requirement |
| --- | --- |
| MCP-11 | A note created through `ping_add_note` adds exactly one `audit_log` row with actor **`mcp`** (otherwise as AUD-01), in the same batch as the write (AUD-03). A repeated or refused creation adds none (AUD-02). |

## Checked by hand once (not automatable here)
After deploying and enabling Managed OAuth on the Access application:
1. In claude.ai: Settings → Connectors → Add custom connector → `https://ping.joakososa.dev/mcp` → Connect →
   Access login → the two tools appear. Repeat from the Android app.
2. A note added from a chat appears in the PWA, and `audit_log` shows actor `mcp`.
3. The PWA still works and, after its session expires, shows "Entrar de nuevo" (VIEW-16).
4. Disconnecting the connector in Claude stops access; revoking tokens in Access forces Connect again.

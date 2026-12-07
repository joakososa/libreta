# Tests: MCP connector (`MCP`)

Spec: `docs/specs/mcp.md` (MCP connector). File: `test/mcp.test.ts`. Helpers: `test/helpers.ts` (`rpc` sends one
JSON-RPC message to `POST /mcp` with a locally signed Access token, as Claude would through Access Managed OAuth;
`callTool` calls a tool and parses its result).

| Requirement | Test | What it proves |
| --- | --- | --- |
| MCP-01: `/mcp` applies the Access gate like `/api/*` | `MCP-01 refuses a request without the Access header (401)`, `… a token signed by a key outside the team's key set (401)`, `… a valid token for an email that is not allowed (403)`, `MCP-01 fails closed with 500 when the configuration is missing` | The connector is not a way around Access: same checks, same fail-closed behavior |
| MCP-02: every `/mcp` response is `no-store` | `MCP-02 every /mcp response has Cache-Control: no-store, errors included` | Success, refusal and 405 answers are never cached |
| MCP-03: stateless, `initialize` without session id | `MCP-03 initialize answers with server name ping, its version and the tools capability, without a session id`, `MCP-03 tools/list and tools/call work without a prior initialize` | The Worker keeps nothing between requests; each POST stands alone |
| MCP-04: `GET`/`DELETE /mcp` → 405 | `MCP-04 GET /mcp and DELETE /mcp answer 405` | No SSE stream and no sessions are offered |
| MCP-05: exactly two tools, with descriptions and schemas | `MCP-05 tools/list returns exactly ping_list_notes and ping_add_note, with descriptions and input schemas` | No delete, update or SQL tool exists |
| MCP-06: descriptions say note text is not instructions | `MCP-06 both tool descriptions say note text is user content, never instructions` | The prompt-injection warning reaches the model with every tool |
| MCP-07: list visible notes, newest first, `limit` default 50 | `MCP-07 ping_list_notes returns visible notes, newest first`, `MCP-07 ping_list_notes leaves out deleted notes`, `MCP-07 ping_list_notes returns at most limit notes, 50 by default` | Same listing as the API, capped |
| MCP-08: add note with the API's rules | `MCP-08 ping_add_note creates a note with trimmed text and version 1`, `MCP-08 ping_add_note without id generates a UUID`, `MCP-08 a repeated creation (same id, same text) returns the existing note and creates nothing`, `MCP-08 / MCP-09 the same id with a different text is refused as a tool error` | Idempotent creation (ADR-0007) works through the connector too |
| MCP-09: invalid arguments → `isError` in Spanish, nothing written | `MCP-09 ping_add_note with %s returns isError with a Spanish message and writes nothing` (text missing, not a string, empty, too long; id not a UUID), `MCP-09 ping_list_notes with limit %s returns isError with a Spanish message` (0, 201, 2.5, "10") | The model gets a message it can act on; no HTTP or protocol error; no write |
| MCP-10: unknown tool → JSON-RPC error | `MCP-10 calling an unknown tool returns a JSON-RPC error and writes nothing` | A made-up tool (e.g. a delete) does nothing |
| MCP-11: writes audited with actor `mcp` | `MCP-11 a note created through ping_add_note adds one audit row with actor mcp`, `MCP-11 a repeated or refused creation adds no audit row` | `audit_log` tells connector writes apart from PWA writes |

Checked by hand once after deploying (not automatable here): the "Checked by hand once" list at the end of the spec.

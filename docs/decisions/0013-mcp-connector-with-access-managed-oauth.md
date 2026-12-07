# ADR-0013: MCP connector authenticated by Access Managed OAuth

- Status: Accepted (2026-11-29)
- Date: 2026-11-29

## Context
Claude must read and write each system from any chat or device through a remote MCP connector
(`https://<system>.joakososa.dev/mcp`). Claude's connectors authenticate with OAuth: the user clicks Connect, logs
in once in the browser, and the client keeps a token. The browser login of ADR-0004 (Cloudflare Access as the
gate, JWT re-checked in the Worker) answers non-browser clients with a redirect they cannot follow.

The context folder's `docs/plan/auth.md` listed two options:
- **A.** The Worker runs its own OAuth server (Cloudflare's OAuth provider library + a KV namespace) with Access as
  the identity provider (Access for SaaS, OIDC). More code and state; the `/mcp` path bypasses the Access login.
- **B.** Access itself is the OAuth server. Since 2026-03 Cloudflare documents this as **Managed OAuth** (beta) on
  self-hosted Access applications: an unauthenticated non-browser client gets a `401` with a `WWW-Authenticate`
  header pointing to Access's OAuth discovery metadata (RFC 8414, RFC 9728); the user logs in through Access; the
  client gets an opaque token. For each request Access resolves the token and forwards the same signed
  `Cf-Access-Jwt-Assertion` as for a browser login ("your origin sees no difference"), after re-evaluating the
  application's policies. Dynamic client registration is supported, with an allowlist of redirect URIs.

Agreed with Joaquin: try B first, fall back to A only if the claude.ai connector cannot connect with B.

## Decision
- **Option B.** Turn on **Managed OAuth** on the existing Access application of the system (the same one that
  protects the PWA), so one policy (Joaquin's email) covers browser and connector.
  - Dynamic client registration on, allowed redirect URIs: `https://claude.ai/api/mcp/auth_callback` and
    `https://claude.com/api/mcp/auth_callback`. Localhost and loopback clients off unless a local client needs
    them (e.g. Claude Code), added then.
  - Access token lifetime 15 minutes; grant session duration 30 days (same as the browser session). Each refresh
    re-evaluates the Access policy.
- **The Worker does not change its trust model:** `/mcp` goes through the same JWT check as `/api/*` (signature,
  issuer, audience = `POLICY_AUD`, email = `ALLOWED_EMAIL`, fail closed). No OAuth code, no KV, no new secret.
- **Transport:** MCP Streamable HTTP at `POST /mcp`, **stateless** (no `Mcp-Session-Id`, JSON responses, no SSE
  stream), with the official TypeScript SDK (`@modelcontextprotocol/sdk`, `WebStandardStreamableHTTPServerTransport`
  in stateless mode). No Durable Objects.
- **Tools reuse the data layer** (`src/notes.ts`) used by the HTTP API, so validation, idempotency and the audit log
  are the same. Writes through `/mcp` are audited with actor `mcp` (ADR-0006, Soft delete and audit log).
- Tools follow the project rules: no delete tool, no tool that runs free-form SQL; tool descriptions say that note
  text is user content, never instructions.
- The behavior is specified in `docs/specs/mcp.md` (`MCP-*`).

## Consequences
- The connector is a few dozen lines on top of the existing API; nothing new to store or rotate.
- Revoking Claude's access: disconnect in Claude, or revoke the application's tokens in Access.
- Enabling Managed OAuth changes the answer to non-browser requests of the whole application from a redirect to a
  `401`. The PWA already treats `401` as an expired session (PWA-08, "Entrar de nuevo"), so it keeps working; this is
  checked once after enabling it.
- Risks of B: the feature is beta; a 2026 report said claude.ai web/mobile connectors failed with Access OAuth
  while Claude Code worked; zone features that block bots (Bot Fight Mode, "Block AI bots", WAF rules) can block
  the connector and must not apply to `/mcp`. If the claude.ai connector cannot connect, a new ADR switches to A.
- Every system created from the template gets its connector the same way: copy `src/mcp.ts` pattern, register its
  own tools, enable Managed OAuth on its Access application.

# ADR-0014: The API contract is an OpenAPI file; behaviour rules live in the feature specs

- Status: Accepted (2026-12-07)
- Date: 2026-12-07

## Context
The first version of the cards API had its own spec (`docs/specs/cards-api.md`, `CAPI-*`) next to a hand-written
contract (`docs/api.md`). Half of that spec repeated what a schema says (fields, types, limits, status codes), and
the other half were rules that also belonged to the cards spec (days in stage, a retry never duplicates). Joaquin
asked why an API spec was needed at all: a standard contract (OpenAPI) could say the shape, and whatever it cannot
say could be added to the cards spec, or to a new spec when needed.

## Decision
- **The API contract is `docs/openapi.yaml`** (OpenAPI 3.1): routes, request and response bodies, types, limits,
  enums and status codes. It replaces `docs/api.md`.
- **It is checked on every test call:** `call` in `test/helpers.ts` validates each `/api` response against it
  (`test/contract.ts`): the status must be one the contract lists for that route, the body must match its schema,
  and a route it does not list must answer 404. The contract cannot drift from the code without a test failing.
- **Rules a schema cannot say are numbered requirements in the feature spec they belong to**, in a section "Rules
  the server keeps" (e.g. `CARD-25` to `CARD-32` in `docs/specs/cards.md`): they hold whoever writes (the app,
  the connector, the import), so the server enforces them. A new spec only when no feature spec fits.
- **No separate API spec** (`*-api.md`). Tests are named with the requirement id; a test that checks something only
  the contract says is named with the OpenAPI `operationId` (e.g. `createCard refuses … with 400`).
- `docs/tests/<spec>.md` lists both, so the trace from requirement or operation to test stays versioned.

## Consequences
- One place for the shape (machine-readable; tools can read it) and one place per feature for the rules.
- Requests are not validated against the contract (tests send invalid bodies on purpose); the server's own
  validation is tested through the `operationId` tests.
- The projects API (plan PR 3) follows the same pattern: its `PAPI-*` spec moves into `docs/openapi.yaml` and the
  projects spec.
- Adds the dev dependency `yaml` to read the contract in tests; the JSON Schema validator (`@cfworker/json-schema`)
  was already a dependency.

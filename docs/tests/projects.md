# Tests: Projects (`PRJ`)

Spec: `docs/specs/projects.md`. Contract: `docs/openapi.yaml` (ADR-0014). This file grows with each PR: the server
rules are tested here with the API; the app's requirements come with the app's browser tests.

## Server rules and contract: `test/projects.test.ts`

Each test runs against a real local D1 with the migrations applied (`test/setup.ts`); all data is invented.
Every call the tests make to `/api` is also checked against `docs/openapi.yaml` (`test/contract.ts`), as for cards.
Tests named after an `operationId` check something only the contract says.

| Requirement | Test | What it proves |
| --- | --- | --- |
| PRJ-16: new projects | `PRJ-16 creates a project with trimmed fields and version 1 (201)`, `PRJ-16 generates a UUID when no id is sent` | Creating works with and without a client id |
| PRJ-17: a top-level project always has a colour | `PRJ-17 a top-level project without colour gets the least used palette colour`, `PRJ-17 a sub-project without colour inherits (color null)`, `PRJ-17 a sub-project without colour moved to the top level gets a colour`, `PRJ-17 color null is refused at the top level and means 'inherit' below it` | New projects get distinct colours by themselves; sub-projects look like their parent; "Igual que el padre" only exists where there is a parent |
| PRJ-18: the tree has no loops | `PRJ-18 refuses an unknown or archived parent (400)`, `PRJ-18 moves a project under another one and back to the top level`, `PRJ-18 refuses to move a project under itself or under its own sub-project (400)` | The tree can be reorganised, never hanging from nothing or from itself |
| PRJ-19: unique names among siblings | `PRJ-19 refuses a name a sibling already has, ignoring case (409)`, `PRJ-19 refuses a rename to a sibling's name, archived siblings included (409)` | No two "Blog" under the same parent; the same name under another parent is fine |
| PRJ-20: a retry never duplicates | `PRJ-20 a repeated creation (same id, same name) returns 200; another name is 409` | An offline retry never creates a second project; an id cannot be taken over |
| PRJ-21: changes carry the version read | `PRJ-21 changes only the fields sent; stale version is 409; unknown is 404` | An edit made from an old copy never overwrites (ADR-0005) |
| PRJ-22: archiving carries the subtree | `PRJ-22 archiving archives the sub-projects too, and restoring brings them back`, `PRJ-22 archiving does not touch a sub-project that was already archived`, `PRJ-22 there is no delete: DELETE answers 404 and the project stays` | One action hides or brings back a whole branch, each change audited; cards keep their project; nothing erases a project |
| PRJ-23: a card's project | `PRJ-23 cards take a project on creation and on update, keeping stateSince and position`, `PRJ-23 a card without project has projectId null`, `PRJ-23 an archived project is still accepted (for the import)`, `PRJ-23 refuses a card with %s as project (400)` (3 cases) | Assigning a project never resets the days in stage or the order; a card cannot point to a project that does not exist |
| PRJ-24: every write is audited | `PRJ-24 audits every changed project, and nothing for refused or no-op writes`, `PRJ-24 a project write whose audit insert fails is rolled back with it` | Every real change to a project is in the history, and only those |
| Contract: `listProjects` | `listProjects lists every project, archived ones included, oldest first` | The app gets the whole tree, archived part included, in one call |
| Contract: `createProject` | `createProject refuses an invalid creation with 400: %s` (10 cases) | Ids, names, descriptions, colours and parents are checked before writing |
| Contract: `updateProject` | `updateProject refuses an invalid update with 400: %s` (6 cases, version unchanged) | Bad input never reaches the database; fixed fields cannot be rewritten |

# ADR-0012: Secret scan with gitleaks in CI

- Status: Accepted (2026-11-29)
- Date: 2026-11-28

## Context
Systems created from this template hold personal data and some of their repos are private (`mesa`, `finanzas`,
`respaldos`). GitHub's secret scanning and push protection are free only for public repos; on a private repo of a
personal account they are not available. `ping` itself is public and has them, but the template has to protect
the private systems too. A secret that reaches any commit stays in the history even if a later commit removes it.

## Decision
- Every repo created from the template runs **gitleaks** in CI (`.github/workflows/secrets.yml`), in its own
  workflow, on every push to any branch.
- It scans the **whole git history** (`fetch-depth: 0`), not only the last commit.
- The gitleaks version is **pinned** (container image tag), so a new release cannot change results by itself;
  it is bumped by a PR.
- Findings are printed redacted (`--redact`), so the CI log never shows the secret it found.
- In public repos it runs in addition to GitHub's secret scanning and push protection, which stay on.

## Consequences
- A pushed secret turns the branch red before a PR is opened (same rule as the other CI checks). The fix is to
  revoke the secret first and then rewrite the branch; removing it in a new commit is not enough.
- Detection happens after the push, not before: in a private repo nothing blocks the push itself. The secret must
  be treated as leaked and rotated.
- False positives (e.g. an invented test key) are allowed with a `.gitleaks.toml` allowlist entry, reviewed in the
  PR like any other change.
- Same check as `joakososa-dev`, so all of Joaquin's repos behave alike.

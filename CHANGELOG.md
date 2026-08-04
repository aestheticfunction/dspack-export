# Changelog

## 0.5.0

Ledger v2: per-component ownership inside `metadata["x-bootstrap"]`
(exporter-owned, non-semantic metadata — no dspack spec change). Resolves
the two granularity limitations recorded in #13.

- **Per-entry hashes** (`ledger.components`, id → sha256): ownership of the
  components section is now decided entry by entry. Tool-owned entries
  refresh deterministically; a human-edited entry is preserved verbatim and
  its stale recorded hash (or absence from the map) is the human-owned
  signal.
- **Deletion memory (skip-and-ask)**: a ledger hash whose entry is absent
  from the document is an orphan — rediscovery never silently restores the
  component; it reports `deletedAwaitingDecision` and carries the hash
  forward until a human resolves it.
- **Explicit `restoredConflict` resolutions**: an id that lives on as
  authored sub-component vocabulary is never auto-added and its memory is
  never auto-retired (that would convert an inference into ownership
  state). The owner resolves it explicitly: *keep nested* (tombstone the
  id and retire the hash — subsequent runs report `suppressed`, the
  conflict stops), *restore top-level* (the new
  `regenerateSections(existing, fresh, { restoreTopLevel: [id] })` intent:
  restored from fresh as tool-owned, the nested authored representation
  preserved, the orphaned hash replaced by the restored entry's own,
  reported as `restoredTopLevel` with the parent named — both
  representations now exist), or *leave unresolved* (no change, the
  memory and the report persist). Intents that cannot be honored —
  already present, tombstoned, missing from fresh — refuse the whole run
  with every id named; nothing is partially honored.
- **`doNotRediscover` tombstones** (plain component ids, authored data):
  rediscovery skips them unambiguously (`suppressed`); a tombstoned id that
  is nonetheless present in the document reconciles as
  `suppressedButPresent`.
- **Fail-closed against pre-v2 tooling**: `generated.components` (the v1
  whole-section signal) is written only when every entry is tool-owned and
  no tombstone or orphan exists, so any v2-active document refuses under
  shipped 0.4.0's `decideRegeneration` (the whole-file path) — byte-tested
  against the published package (`dspack-export-shipped` devDep). This
  release also teaches `decideRegeneration` to refuse whenever a v2 ledger
  carries tombstones or deletion memory, even if the components section
  was hand-deleted. Honest limit: shipped 0.4.0's `regenerateSections`
  predates tombstones and treats the unrecorded section as human-owned
  pure-addition — it would re-add suppressed ids. That is exactly why
  **ledger-v2 documents require this version or later** (the ratified
  version floor rather than a 0.4.x patch).
- **`freshDelta`** on preserved human-owned entries: fresh-side facts only
  (added props/variants/enum values, changed scalars, with values and
  JSON-pointer-like paths), report-only, never persisted, never a merge.
  Explicitly not claimed: detection of source removals inside enriched
  entries (reconsidered only on real-project evidence — no telemetry).
- **Migration is automatic and byte-stable outside `x-bootstrap`**: a v1
  ledger with a tool-owned components section synthesizes per-entry hashes;
  a human-owned section migrates with entries unattributed, and re-adoption
  reclaims any entry still byte-identical to fresh discovery. Malformed,
  contradictory, or partially migrated ledgers refuse with pathed findings.
  There is still no force flag anywhere.
- Regeneration report gains per-entry classifications (`added`, `refreshed`,
  `unchanged`, `readopted`, `preservedEnriched`, `removedWithSource`,
  `keptMissingInFresh`, `deletedAwaitingDecision`, `suppressed`,
  `suppressedButPresent`, `restoredConflict`, `restoredTopLevel`) so callers
  (the Studio composer) can present every decision explicitly. Deletion
  memory is never auto-retired: an orphan whose id is also absent from
  fresh extraction keeps its record and keeps asking (a transient
  extraction absence must not turn a recorded deletion into a future
  silent re-add).
- **Migration asks instead of guessing**: a v1 human-owned components
  section cannot distinguish "hand-deleted" from "newly discovered since
  the snapshot", so the migration run seeds deletion memory for every
  fresh-only id and reports it `deletedAwaitingDecision` — nothing is
  silently added across the v1→v2 boundary. Restoring is one explicit
  decision (`restoreTopLevel`, or clear the memory and rediscover).
- `LEDGER_VERSION`, `ComponentReport`, and `FreshFact` are exported;
  golden fixtures regenerated with v2 ledgers; the pack-and-install
  boundary test now exercises orphan skip-and-ask and tombstone suppression
  from the tarball.

## 0.4.0

(Entry backfilled with 0.5.0; released 2026-08-03 via PR #12.)

- Programmatic library entry: `exportProject(configPath)` (the equivalent of
  `generate --config`) plus exported primitives (`sectionHash`,
  `buildLedger`, `decideRegeneration`, types).
- **Section-scoped `regenerateSections(existing, fresh)`**: refreshes only
  hash-matching tool-owned sections, preserves human-owned sections and
  governance verbatim, adds newly discovered components into a human-owned
  components section as pure additions, and refuses ledger-less documents.
  No force flag.
- Pack-and-install boundary test (`npm run test:pack`) wired into CI.

## 0.3.0

The DX-3 bootstrap boundary (dspack `rfc/dx3-bootstrap-design.md`), and the
first npm-published release.

- Snapshots declare the current spec version (**dspack 0.4**) instead of the
  hard-coded 0.2; the manual relabel step disappears from the adoption
  journey. Populated sections are unchanged — this tool still writes no
  governance content, ever.
- Every snapshot carries a **non-semantic `metadata["x-bootstrap"]` ledger**:
  the spec version, a content hash per generated section, and the list of
  governance surfaces awaiting human authorship. Deleting the ledger marks a
  document fully human-owned.
- **Regeneration refusal table**: `generate` refuses to overwrite any file it
  cannot prove it owns — no ledger, human-authored sections present, or a
  generated section edited by hand — and every refusal explains why. There
  is deliberately no force flag. A pure untouched snapshot still
  regenerates in place.
- `generate --out <file>` writes the snapshot to an explicit path.
- `validate` now checks against a vendored byte copy of the dspack **v0.4**
  schema, guarded by `scripts/check-sync.mjs` (shape gate only; full
  contract validation lives in the dspack repository's harness).
- CI (`test.yml`) and tag-triggered OIDC trusted publishing (`release.yml`),
  mirroring ds-mcp/dspack-gen.

Release note: 0.3.0 itself was published manually (npm's trusted-publisher
flow needed the package to exist first); the trusted publisher is now
registered, and OIDC publishing is exercised from the next versioned
release onward.

## 0.2.0-alpha.0

Unpublished baseline: v0.2 snapshot generation (React + Tailwind/shadcn and
Vue 3 + Vuetify 3 adapters, DTCG token import, deterministic output,
round-trip gate against ds-mcp).

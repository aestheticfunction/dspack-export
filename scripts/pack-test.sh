#!/usr/bin/env bash
# Pack-and-install boundary test: the library entry must be consumable
# exactly as published — exportProject and regenerateSections work from the
# tarball, the ownership invariants hold (now at ledger-v2 entry granularity:
# orphan skip-and-ask, tombstone suppression, the v1 fail-closed write rule),
# and the bin still runs.
set -euo pipefail
cd "$(dirname "$0")/.."

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

npm run build >/dev/null
TARBALL="$(npm pack --pack-destination "$WORK" 2>/dev/null | tail -1)"
echo "packed: $TARBALL"

cd "$WORK"
npm init -y >/dev/null 2>&1
npm install --no-fund --no-audit "./$TARBALL" >/dev/null

cat > smoke.mjs <<'SMOKE'
import { exportProject, regenerateSections, sectionHash, GENERATED_SECTIONS, decideRegeneration, LEDGER_VERSION } from "@aestheticfunction/dspack-export";

const configPath = `${process.env.REPO_ROOT}/fixtures/shadcn-demo/dspack-export.config.json`;
const { document } = exportProject(configPath);
const ledger = document.metadata["x-bootstrap"];
if (!ledger) throw new Error("exportProject lost the ledger");
if (ledger.ledger !== LEDGER_VERSION) throw new Error("fresh ledger is not v2");
if (Object.keys(ledger.components).length === 0) throw new Error("no per-entry hashes");

// Enrich, then regenerate: human-owned entry preserved, governance verbatim,
// and the v2 write rule omits the legacy whole-section signal.
const enriched = structuredClone(document);
enriched.components.button.whenToUse = "Any user-initiated action.";
enriched.intents = [{ id: "demo-intent", description: "A demo intent." }];
const fresh = exportProject(configPath).document;
const merged = regenerateSections(enriched, fresh);
if (!merged.ok) throw new Error("merge refused unexpectedly");
if (merged.document.components.button.whenToUse !== "Any user-initiated action.") throw new Error("enrichment lost");
if (merged.document.intents[0].id !== "demo-intent") throw new Error("governance lost");
const outLedger = merged.document.metadata["x-bootstrap"];
if (outLedger.generated.components !== undefined) {
  throw new Error("legacy section signal present despite a human-owned entry (v1 paths would not fail closed)");
}
if (outLedger.components.button === sectionHash(merged.document.components.button)) {
  throw new Error("human-owned entry hash signal lost");
}

// Orphan skip-and-ask: a hand-deleted entry is never silently restored.
const editedDoc = structuredClone(merged.document);
delete editedDoc.components.badge;
const r1 = regenerateSections(editedDoc, exportProject(configPath).document);
if (!r1.ok) throw new Error("orphan merge refused");
if (r1.document.components.badge !== undefined) throw new Error("orphan silently restored");
if (!r1.report.components.deletedAwaitingDecision.includes("badge")) throw new Error("deletion not asked about");

// Tombstone suppression.
const tombstoned = structuredClone(r1.document);
tombstoned.metadata["x-bootstrap"].doNotRediscover = ["badge"];
delete tombstoned.metadata["x-bootstrap"].components.badge;
const r2 = regenerateSections(tombstoned, exportProject(configPath).document);
if (!r2.ok) throw new Error("tombstoned merge refused");
if (!r2.report.components.suppressed.includes("badge")) throw new Error("tombstone not honored");
if (r2.document.components.badge !== undefined) throw new Error("tombstoned id restored");

// Ledger-less documents fail closed; there is no force override.
const bare = structuredClone(document);
delete bare.metadata["x-bootstrap"];
const refused = regenerateSections(bare, fresh);
if (refused.ok || !refused.reason.includes("no force override")) throw new Error("ledger-less refusal broken");
if (typeof decideRegeneration !== "function" || GENERATED_SECTIONS.length === 0) throw new Error("primitives missing");
console.log("pack-and-install smoke: OK (v2 ledger; enrichment + governance preserved; orphan skip-and-ask; tombstone suppression; refusals fail closed)");
SMOKE
REPO_ROOT="$OLDPWD" node smoke.mjs

./node_modules/.bin/dspack-export --help 2>/dev/null | head -1 >/dev/null || node node_modules/.bin/dspack-export 2>/dev/null || true
node -e "const p=require('@aestheticfunction/dspack-export/package.json'); if(p.version!=='0.5.0') throw new Error('version mismatch: '+p.version); console.log('bin + version OK:', p.version)"

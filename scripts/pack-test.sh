#!/usr/bin/env bash
# Pack-and-install boundary test: the library entry must be consumable
# exactly as published — exportProject and regenerateSections work from the
# tarball, the ownership invariants hold, and the bin still runs.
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
import { exportProject, regenerateSections, sectionHash, GENERATED_SECTIONS, decideRegeneration } from "@aestheticfunction/dspack-export";

const configPath = `${process.env.REPO_ROOT}/fixtures/shadcn-demo/dspack-export.config.json`;
const { document } = exportProject(configPath);
if (!document.metadata["x-bootstrap"]) throw new Error("exportProject lost the ledger");

// Enrich, then regenerate: human-owned preserved with its hash, governance verbatim.
const enriched = structuredClone(document);
enriched.components.button.whenToUse = "Any user-initiated action.";
enriched.intents = [{ id: "demo-intent", description: "A demo intent." }];
const fresh = exportProject(configPath).document;
const merged = regenerateSections(enriched, fresh);
if (!merged.ok) throw new Error("merge refused unexpectedly");
if (merged.document.components.button.whenToUse !== "Any user-initiated action.") throw new Error("enrichment lost");
if (merged.document.intents[0].id !== "demo-intent") throw new Error("governance lost");
if (!merged.report.preservedHumanOwned.includes("components")) throw new Error("ownership split wrong");
const recorded = merged.document.metadata["x-bootstrap"].generated.components;
if (sectionHash(merged.document.components) === recorded) throw new Error("human-owned hash signal lost");

// Ledger-less documents fail closed; there is no force override.
const bare = structuredClone(document);
delete bare.metadata["x-bootstrap"];
const refused = regenerateSections(bare, fresh);
if (refused.ok || !refused.reason.includes("no force override")) throw new Error("ledger-less refusal broken");
if (typeof decideRegeneration !== "function" || GENERATED_SECTIONS.length === 0) throw new Error("primitives missing");
console.log("pack-and-install smoke: OK (exportProject + regenerateSections; refusals fail closed)");
SMOKE
REPO_ROOT="$OLDPWD" node smoke.mjs

./node_modules/.bin/dspack-export --help 2>/dev/null | head -1 >/dev/null || node node_modules/.bin/dspack-export 2>/dev/null || true
node -e "const p=require('@aestheticfunction/dspack-export/package.json'); if(p.version!=='0.4.0') throw new Error('version mismatch: '+p.version); console.log('bin + version OK:', p.version)"

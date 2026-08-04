/**
 * The DX-3 bootstrap boundary (dspack rfc/dx3-bootstrap-design.md):
 * current-spec emission, the metadata `x-bootstrap` ledger, and the
 * regeneration refusal table.
 *
 * The ledger is NON-SEMANTIC: it exists solely so this tool can make
 * regeneration decisions. Its presence or absence does not affect the
 * meaning or validity of a dspack contract, and deleting it is how a team
 * graduates a document to fully human-owned (after which this tool refuses
 * to touch the file, always).
 */
import { createHash } from 'node:crypto';
import type { DspackDocument } from '../types.js';

/** The spec version this release of the tool emits. */
export const SPEC_VERSION = '0.4';

/**
 * The ledger format version this release writes. v2 (the ratified
 * per-component ownership decision, 2026-08-04) adds entry-level hashes for
 * the components section, the `doNotRediscover` tombstone list, and the
 * write rule that omits `generated.components` whenever any entry is
 * human-owned, any tombstone exists, or any orphaned hash exists — which
 * makes every pre-v2 mutation path fail closed on v2-active documents.
 * Ledger-v2 documents require this exporter version or later (the ratified
 * version floor; shipped 0.4.0's pure-addition path cannot honor tombstones).
 */
export const LEDGER_VERSION = '2';

/** The sections this tool generates and (while their hashes match) owns. */
export const GENERATED_SECTIONS = [
  'tokens',
  'components',
  'frameworkBindings',
  'themes',
  'layout',
] as const;

/**
 * Governance surfaces a snapshot leaves for humans to author. A visible
 * checklist for people — tools never police it, and an empty governance
 * block is deliberately NOT emitted in its place ("unauthored" and
 * "deliberately none" must stay distinguishable).
 */
export const AWAITING_AUTHORSHIP = [
  'categories',
  'intents',
  'rules',
  'examples',
  'patterns',
  'antiPatterns',
  'components.*.whenToUse',
  'components.*.accessibility',
  'components.*.composition',
  'components.*.constraints',
] as const;

/** Top-level keys that are neither generated sections nor human governance. */
const BASE_KEYS = new Set(['dspack', 'name', 'description', 'version', 'metadata']);

export interface BootstrapLedger {
  /** Ledger format version; absent on documents written before v2. */
  ledger?: string;
  spec: string;
  generated: Record<string, string>;
  /** v2: per-entry content hashes for the components section (emission order). */
  components?: Record<string, string>;
  /** v2: component ids rediscovery must never re-add (plain ids; authored data). */
  doNotRediscover?: string[];
  awaitingAuthorship: string[];
}

/** Content hash of one generated section (canonical = the deterministic emitted JSON). */
export function sectionHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/**
 * Build the ledger for a freshly assembled document (hashes of present
 * sections only). Generation never reads an existing ledger — fresh output
 * stays a pure function of source — so a fresh document is all tool-owned
 * with no tombstones and no orphans, and `generated.components` is present
 * by construction.
 */
export function buildLedger(document: DspackDocument): BootstrapLedger {
  const generated: Record<string, string> = {};
  for (const section of GENERATED_SECTIONS) {
    const value = (document as Record<string, unknown>)[section];
    if (value !== undefined) generated[section] = sectionHash(value);
  }
  const componentEntries = ((document as Record<string, unknown>).components ?? {}) as Record<string, unknown>;
  const components = Object.fromEntries(
    Object.entries(componentEntries).map(([id, entry]) => [id, sectionHash(entry)]),
  );
  return {
    ledger: LEDGER_VERSION,
    spec: SPEC_VERSION,
    generated,
    components,
    doNotRediscover: [],
    awaitingAuthorship: [...AWAITING_AUTHORSHIP],
  };
}

export type RegenerationDecision = { allow: true } | { allow: false; reason: string };

const WORKFLOW_HINT =
  'The documented workflow is snapshot -> commit -> enrich; regenerate to a fresh path with --out and compare by hand. ' +
  'See ADOPTING.md in the dspack repository.';

/**
 * The refusal table (rfc/dx3-bootstrap-design.md section 3). Invariant:
 * regeneration never destroys human-authored content; when in doubt it
 * refuses and says why. There is deliberately no force override.
 */
export function decideRegeneration(existingContent: string | null): RegenerationDecision {
  if (existingContent === null) return { allow: true };

  let existing: Record<string, unknown>;
  try {
    existing = JSON.parse(existingContent) as Record<string, unknown>;
  } catch {
    return {
      allow: false,
      reason: `the existing output file is not valid JSON, so ownership cannot be established. ${WORKFLOW_HINT}`,
    };
  }

  const metadata = (existing.metadata ?? {}) as Record<string, unknown>;
  const ledger = metadata['x-bootstrap'] as BootstrapLedger | undefined;
  if (!ledger || typeof ledger !== 'object' || typeof ledger.generated !== 'object') {
    return {
      allow: false,
      reason: `the existing document carries no bootstrap ledger (metadata["x-bootstrap"]), so it is human-owned and this tool will not touch it. ${WORKFLOW_HINT}`,
    };
  }

  // v2 standing decisions: the whole-file path cannot honor tombstones or
  // deletion memory, so their presence refuses outright — including when the
  // components section itself was hand-deleted (no other check would see
  // that). Entry-level iteration lives in regenerateSections.
  if (ledger.ledger === LEDGER_VERSION) {
    const tombstones = Array.isArray(ledger.doNotRediscover) ? ledger.doNotRediscover : [];
    if (tombstones.length > 0) {
      return {
        allow: false,
        reason: `the document carries standing doNotRediscover decisions (${tombstones.join(', ')}); whole-file regeneration would erase them. Iterate through rediscovery (regenerateSections / the composer) instead. ${WORKFLOW_HINT}`,
      };
    }
    const map = ledger.components !== null && typeof ledger.components === 'object' && !Array.isArray(ledger.components) ? ledger.components : {};
    const entries = (existing.components ?? {}) as Record<string, unknown>;
    const orphans = Object.keys(map).filter((id) => !(id in entries));
    if (orphans.length > 0) {
      return {
        allow: false,
        reason: `the ledger carries deletion memory for ${orphans.join(', ')} (entries removed, decision pending); whole-file regeneration would erase it. Resolve through rediscovery (regenerateSections / the composer) instead. ${WORKFLOW_HINT}`,
      };
    }
  }

  const humanSections = Object.keys(existing).filter(
    (key) => !BASE_KEYS.has(key) && !(key in ledger.generated),
  );
  if (humanSections.length > 0) {
    // A v2-active document (tombstones, orphans, or enriched entries) omits
    // generated.components by design, so it lands here: point at the
    // entry-level path instead of the whole-file one.
    const v2Hint =
      ledger.ledger === LEDGER_VERSION
        ? ' This is a ledger-v2 document; iterate through rediscovery (regenerateSections / the composer), not in-place generate.'
        : '';
    return {
      allow: false,
      reason: `the existing document contains human-authored sections (${humanSections.join(', ')}); regenerating would sit alongside content this tool does not own.${v2Hint} ${WORKFLOW_HINT}`,
    };
  }

  const edited = Object.entries(ledger.generated)
    .filter(([section, recorded]) => {
      const value = existing[section];
      return value === undefined || sectionHash(value) !== recorded;
    })
    .map(([section]) => section);
  if (edited.length > 0) {
    return {
      allow: false,
      reason: `generated section(s) were edited by hand since the snapshot was written (${edited.join(', ')}); regenerating would destroy those edits. ${WORKFLOW_HINT}`,
    };
  }

  return { allow: true };
}

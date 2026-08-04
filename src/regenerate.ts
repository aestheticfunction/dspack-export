/**
 * Section-scoped regeneration with per-component ownership (ledger v2).
 *
 * The ratified decision (per-component ledger proposal, 2026-08-04): the
 * ownership rule of the bootstrap ledger — the tool owns what it recorded,
 * only while the hash matches — applied at the entry level for the
 * `components` section, with two forms of deletion memory:
 *
 *   - an ORPHANED hash (id in the ledger map, entry absent from the
 *     document) is proof the tool generated it and someone removed it:
 *     rediscovery skips restoration and asks (deletedAwaitingDecision);
 *   - a `doNotRediscover` tombstone is the explicit, permanent form:
 *     rediscovery skips without ambiguity (suppressed).
 *
 * Every other section keeps the 0.4.0 section-level semantics. The
 * invariants are unchanged and load-bearing: no force override; fail-closed
 * on malformed or contradictory ledger state (pathed findings); tools never
 * overwrite, restore, or invent authored content; every action is reported.
 *
 * v1 interop, by construction: `generated.components` is written ONLY while
 * every entry is tool-owned, no tombstones exist, and no orphans exist —
 * otherwise the key is omitted, which makes the published 0.4.0 mutation
 * paths refuse (its human-sections branch sees `components` outside
 * `generated`). Ledger-v2 documents therefore require this exporter version
 * or later; the version floor, not a patch release, is the ratified
 * mitigation for the shipped 0.4.0 pure-addition residual.
 *
 * `freshDelta` is review information, never a merge: fresh-side facts only
 * (added props, added enum values, changed scalars, with values and
 * JSON-pointer-like paths). Existing-only facts are presumptively authored
 * and never reported; source REMOVALS inside human-owned entries are
 * therefore undetectable here — that stated ceiling is the evidence trigger
 * for any future stored-base (A2) discussion. Nothing from the report is
 * persisted into the document.
 */
import { GENERATED_SECTIONS, LEDGER_VERSION, sectionHash, type BootstrapLedger } from './emit/bootstrap.js';
import type { DspackDocument } from './types.js';

export interface LedgerFinding {
  /** JSON-pointer-like path into the document. */
  path: string;
  message: string;
}

export type RegenerateSectionsResult =
  | { ok: true; document: DspackDocument; report: RegenerateReport }
  | { ok: false; reason: string; findings?: LedgerFinding[] };

export interface RegenerateReport {
  /** Non-components sections replaced from the fresh document. */
  refreshed: string[];
  /** Non-components sections preserved verbatim (section-level human-owned). */
  preservedHumanOwned: string[];
  /** Non-components sections kept although absent from the fresh document. */
  keptMissingInFresh: string[];
  /** Entry-level outcome for the components section. */
  components: ComponentReport;
  /** Present when a v1 ledger was migrated during this run. */
  migration?: 'tool-owned' | 'human-owned';
}

export interface ComponentReport {
  /** Newly discovered: no entry, no ledger record, no tombstone. Added tool-owned. */
  added: string[];
  /** Tool-owned entries replaced from fresh extraction. */
  refreshed: string[];
  /** Tool-owned entries identical in fresh extraction. */
  unchanged: string[];
  /** Entries byte-identical to fresh output reclaimed as tool-owned (self-heal). */
  readopted: string[];
  /** Human-owned entries preserved verbatim, with fresh-side facts for review. */
  preservedEnriched: Array<{ id: string; freshDelta: FreshFact[] }>;
  /** Tool-owned entries whose source component disappeared: removed, reported. */
  removedWithSource: string[];
  /** Human-owned entries whose source component disappeared: kept, reported. */
  keptMissingInFresh: string[];
  /** Orphaned hash + id present in fresh: restoration skipped, human decision required. */
  deletedAwaitingDecision: string[];
  /** Tombstoned ids present in fresh: skipped without ambiguity. */
  suppressed: string[];
  /** Tombstoned ids nonetheless present in the document (v1 interop or hand edit). */
  suppressedButPresent: string[];
  /** Fresh ids colliding with existing sub-component vocabulary: never auto-added. */
  restoredConflict: Array<{ id: string; parent: string }>;
  /** Explicit restoreTopLevel intents honored: restored tool-owned from fresh.
      When parent is present, both representations now exist in the document. */
  restoredTopLevel: Array<{ id: string; parent?: string }>;
}

/** One fresh-side fact on a preserved entry. Report-only; never persisted. */
export interface FreshFact {
  /** JSON-pointer-like location inside the entry, e.g. "/props/variant/values". */
  path: string;
  /** The freshly discovered value (bounded: a descriptor, scalar, or value list). */
  fresh: unknown;
}

const HEX64 = /^[0-9a-f]{64}$/;

function ledgerOf(doc: DspackDocument): BootstrapLedger | undefined {
  const metadata = (doc.metadata ?? {}) as Record<string, unknown>;
  return metadata['x-bootstrap'] as BootstrapLedger | undefined;
}

/** Shape gate for v2 ledger state. Fail-closed: pathed findings, no repair. */
function validateLedgerShape(ledger: BootstrapLedger): LedgerFinding[] {
  const findings: LedgerFinding[] = [];
  const base = '/metadata/x-bootstrap';
  if (ledger.ledger !== undefined && ledger.ledger !== LEDGER_VERSION) {
    findings.push({ path: `${base}/ledger`, message: `unknown ledger version '${String(ledger.ledger)}' (this tool understands '${LEDGER_VERSION}')` });
  }
  if (ledger.ledger === LEDGER_VERSION && (ledger.components === undefined || ledger.components === null || typeof ledger.components !== 'object' || Array.isArray(ledger.components))) {
    findings.push({ path: `${base}/components`, message: 'ledger declares v2 but carries no per-entry hash map (partially migrated state)' });
  }
  if (ledger.components !== undefined && ledger.components !== null && typeof ledger.components === 'object' && !Array.isArray(ledger.components)) {
    for (const [id, hash] of Object.entries(ledger.components)) {
      if (typeof hash !== 'string' || !HEX64.test(hash)) {
        findings.push({ path: `${base}/components/${id}`, message: 'per-entry hash is not a sha256 hex string' });
      }
    }
  }
  if (ledger.doNotRediscover !== undefined && (!Array.isArray(ledger.doNotRediscover) || ledger.doNotRediscover.some((t) => typeof t !== 'string'))) {
    findings.push({ path: `${base}/doNotRediscover`, message: 'doNotRediscover must be an array of component id strings' });
  }
  return findings;
}

/** Existing sub-component vocabulary: sub id -> parent component id. */
function subVocabulary(components: Record<string, unknown>): Map<string, string> {
  const vocab = new Map<string, string>();
  for (const [parent, entry] of Object.entries(components)) {
    const composition = (entry as { composition?: { subComponents?: unknown[] } }).composition;
    for (const raw of composition?.subComponents ?? []) {
      const id = typeof raw === 'string' ? raw : (raw as { id?: string })?.id;
      if (id) vocab.set(id, parent);
    }
  }
  return vocab;
}

/** Fresh-side facts only: added props, added enum values, changed scalars. */
function computeFreshDelta(existing: Record<string, unknown>, fresh: Record<string, unknown>): FreshFact[] {
  const facts: FreshFact[] = [];
  for (const key of ['name', 'description', 'status']) {
    if (fresh[key] !== undefined && JSON.stringify(fresh[key]) !== JSON.stringify(existing[key])) {
      facts.push({ path: `/${key}`, fresh: fresh[key] });
    }
  }
  const existingProps = (existing.props ?? {}) as Record<string, Record<string, unknown>>;
  const freshProps = (fresh.props ?? {}) as Record<string, Record<string, unknown>>;
  for (const [prop, descriptor] of Object.entries(freshProps)) {
    const current = existingProps[prop];
    if (!current) {
      facts.push({ path: `/props/${prop}`, fresh: descriptor });
      continue;
    }
    const freshValues = Array.isArray(descriptor.values) ? descriptor.values : undefined;
    const currentValues = Array.isArray(current.values) ? current.values : undefined;
    if (freshValues) {
      const known = new Set((currentValues ?? []).map((v) => JSON.stringify(v)));
      const added = freshValues.filter((v) => !known.has(JSON.stringify(v)));
      if (added.length > 0) facts.push({ path: `/props/${prop}/values`, fresh: added });
    }
    for (const scalar of ['type', 'default', 'required']) {
      if (descriptor[scalar] !== undefined && JSON.stringify(descriptor[scalar]) !== JSON.stringify(current[scalar])) {
        facts.push({ path: `/props/${prop}/${scalar}`, fresh: descriptor[scalar] });
      }
    }
  }
  // Existing-only facts are presumptively authored: never reported. Source
  // removals inside enriched entries are therefore invisible here, by design.
  return facts;
}

/**
 * Explicit owner intents for one regeneration run. Never persisted: a
 * restore is a one-shot decision, honored (or refused, loudly) this run.
 */
export interface RegenerateOptions {
  /**
   * Restore these ids from fresh extraction as tool-owned top-level
   * entries — the ratified "Restore top-level" resolution for
   * restoredConflict (and an immediate resolution for plain orphans).
   * Refused fail-closed when an id is already present, tombstoned, or
   * missing from fresh; nothing is partially honored.
   */
  restoreTopLevel?: string[];
}

export function regenerateSections(existing: DspackDocument, fresh: DspackDocument, options?: RegenerateOptions): RegenerateSectionsResult {
  const existingLedger = ledgerOf(existing);
  if (!existingLedger?.generated) {
    return {
      ok: false,
      reason:
        'the existing document has no x-bootstrap ledger, so it is human-owned in full; ' +
        'section-scoped regeneration applies only to bootstrapped documents (there is no force override)',
    };
  }
  const freshLedger = ledgerOf(fresh);
  if (!freshLedger?.generated || !freshLedger.components) {
    return { ok: false, reason: 'the fresh document carries no v2 x-bootstrap ledger; regenerate it with this tool version first' };
  }
  const shapeFindings = validateLedgerShape(existingLedger);
  if (shapeFindings.length > 0) {
    return {
      ok: false,
      reason: `the existing ledger state is malformed or contradictory; refusing fail-closed (${shapeFindings.length} finding(s), no force override)`,
      findings: shapeFindings,
    };
  }

  const restoreIntents = new Set<string>();
  if (options?.restoreTopLevel !== undefined) {
    if (!Array.isArray(options.restoreTopLevel) || options.restoreTopLevel.some((id) => typeof id !== 'string')) {
      return { ok: false, reason: 'restoreTopLevel must be an array of component id strings' };
    }
    for (const id of options.restoreTopLevel) restoreIntents.add(id);
  }

  const report: RegenerateReport = {
    refreshed: [],
    preservedHumanOwned: [],
    keptMissingInFresh: [],
    components: {
      added: [],
      refreshed: [],
      unchanged: [],
      readopted: [],
      preservedEnriched: [],
      removedWithSource: [],
      keptMissingInFresh: [],
      deletedAwaitingDecision: [],
      suppressed: [],
      suppressedButPresent: [],
      restoredConflict: [],
      restoredTopLevel: [],
    },
  };

  // ---- Migration: a v1 ledger gains entry grain, meaning-preservingly. ----
  const tombstones = [...(existingLedger.doNotRediscover ?? [])];
  const existingComponents = ((existing as Record<string, unknown>).components as Record<string, unknown> | undefined) ?? {};
  let entryHashes: Record<string, string>;
  if (existingLedger.components !== undefined) {
    entryHashes = { ...(existingLedger.components as Record<string, string>) };
  } else if (
    existingLedger.generated.components !== undefined &&
    sectionHash(existingComponents) === existingLedger.generated.components
  ) {
    // Section provably tool-owned: everything in it is, at finer grain.
    entryHashes = Object.fromEntries(Object.entries(existingComponents).map(([id, entry]) => [id, sectionHash(entry)]));
    report.migration = 'tool-owned';
  } else {
    // Human-owned section: entries start unattributed (absent-from-map);
    // the re-adoption rule below reclaims byte-identical ones this same run.
    entryHashes = {};
    report.migration = 'human-owned';
  }

  const merged = structuredClone(existing) as Record<string, unknown>;
  const mergedGenerated: Record<string, string> = { ...existingLedger.generated };
  delete mergedGenerated.components; // re-derived below under the v2 invariant

  // ---- Non-components generated sections: 0.4.0 semantics, unchanged. ----
  for (const section of GENERATED_SECTIONS) {
    if (section === 'components') continue;
    const existingValue = (existing as Record<string, unknown>)[section];
    const freshValue = (fresh as Record<string, unknown>)[section];
    const recorded = existingLedger.generated[section];
    const toolOwned = existingValue !== undefined && recorded !== undefined && sectionHash(existingValue) === recorded;
    if (freshValue === undefined) {
      if (existingValue !== undefined) report.keptMissingInFresh.push(section);
      continue;
    }
    if (existingValue === undefined || toolOwned) {
      merged[section] = structuredClone(freshValue);
      mergedGenerated[section] = freshLedger.generated[section] ?? sectionHash(freshValue);
      report.refreshed.push(section);
    } else {
      report.preservedHumanOwned.push(section);
    }
  }

  // ---- Components: the entry-level engine. ----
  const freshComponents = ((fresh as Record<string, unknown>).components as Record<string, unknown> | undefined) ?? {};
  const subVocab = subVocabulary(existingComponents);
  const tombstoneSet = new Set(tombstones);

  // A v1 human-owned section cannot distinguish "hand-deleted" from "newly
  // discovered since the snapshot" — absence of a record is only evidence
  // once v2 has been writing records. Seed deletion memory for every
  // fresh-only id so THIS run asks (deletedAwaitingDecision) instead of
  // silently adding; restoring is one explicit decision away. Sub-vocabulary
  // ids are excluded — the conflict classification is their protection —
  // and tombstoned ids already carry their decision.
  if (report.migration === 'human-owned') {
    for (const [id, freshEntry] of Object.entries(freshComponents)) {
      if (id in existingComponents || tombstoneSet.has(id) || subVocab.has(id)) continue;
      entryHashes[id] = sectionHash(freshEntry);
    }
  }

  // Restore intents are explicit owner decisions: honor them exactly or
  // refuse the whole run with every problem named — never partially.
  const intentProblems: string[] = [];
  for (const id of restoreIntents) {
    if (id in existingComponents) intentProblems.push(`'${id}' is already present in the document`);
    else if (tombstoneSet.has(id)) intentProblems.push(`'${id}' carries a doNotRediscover tombstone; remove the tombstone first`);
    else if (!(id in freshComponents)) intentProblems.push(`'${id}' is not present in fresh extraction`);
  }
  if (intentProblems.length > 0) {
    return { ok: false, reason: `restoreTopLevel intent(s) cannot be honored: ${intentProblems.join('; ')} (no force override)` };
  }
  const out: Record<string, unknown> = {};
  const outHashes: Record<string, string> = {};
  const c = report.components;

  // Retained entries, in existing document order.
  for (const [id, entry] of Object.entries(existingComponents)) {
    if (tombstoneSet.has(id)) {
      // A tombstoned id should not be resident: report, never delete.
      c.suppressedButPresent.push(id);
      out[id] = entry;
      if (entryHashes[id] !== undefined) outHashes[id] = entryHashes[id];
      continue;
    }
    const recorded = entryHashes[id];
    const currentHash = sectionHash(entry);
    const freshEntry = freshComponents[id];
    const toolOwned = recorded !== undefined && currentHash === recorded;

    if (toolOwned) {
      if (freshEntry === undefined) {
        // Tool-owned, gone from source, no authored state attached: the
        // tool's to remove — reported, never silent.
        c.removedWithSource.push(id);
        continue;
      }
      const freshHash = sectionHash(freshEntry);
      if (freshHash === recorded) {
        c.unchanged.push(id);
        out[id] = entry;
        outHashes[id] = recorded;
      } else {
        c.refreshed.push(id);
        out[id] = structuredClone(freshEntry);
        outHashes[id] = freshHash;
      }
      continue;
    }

    // Human-owned (stale hash, or unattributed after migration).
    if (freshEntry !== undefined && currentHash === sectionHash(freshEntry)) {
      // Byte-identical to fresh output: provably indistinguishable from the
      // tool's own — reclaiming it destroys nothing (self-heal).
      c.readopted.push(id);
      out[id] = entry;
      outHashes[id] = currentHash;
      continue;
    }
    if (freshEntry !== undefined) {
      c.preservedEnriched.push({ id, freshDelta: computeFreshDelta(entry as Record<string, unknown>, freshEntry as Record<string, unknown>) });
    } else {
      c.keptMissingInFresh.push(id);
    }
    out[id] = entry;
    if (recorded !== undefined) outHashes[id] = recorded; // the stale hash IS the human-owned signal
  }

  // Ids absent from the document: fresh additions, orphans, tombstones.
  for (const [id, freshEntry] of Object.entries(freshComponents)) {
    if (id in existingComponents) continue;
    if (tombstoneSet.has(id)) {
      c.suppressed.push(id);
      continue;
    }
    if (restoreIntents.has(id)) {
      // The ratified "Restore top-level" outcome: restored from fresh as
      // tool-owned; any nested authored representation stays untouched
      // (both now exist, and the report says so via parent); the orphaned
      // hash is replaced by the restored entry's own.
      const conflictParent = subVocab.get(id);
      c.restoredTopLevel.push(conflictParent !== undefined ? { id, parent: conflictParent } : { id });
      out[id] = structuredClone(freshEntry);
      outHashes[id] = sectionHash(freshEntry);
      continue;
    }
    const parent = subVocab.get(id);
    if (parent !== undefined) {
      // The id lives on as sub-component vocabulary (the #13 restructure
      // shape): never auto-add; report with the restructure hint. Checked
      // BEFORE the orphan branch — when both signals exist, "restructured
      // under <parent>" is the specific diagnosis, and deletion memory still
      // persists so the id stays protected if the author later un-nests it.
      c.restoredConflict.push({ id, parent });
      if (entryHashes[id] !== undefined) outHashes[id] = entryHashes[id];
      continue;
    }
    if (entryHashes[id] !== undefined) {
      // Orphaned hash: the tool generated this id and someone removed it.
      // Skip-and-ask; the orphan persists until the author decides.
      c.deletedAwaitingDecision.push(id);
      outHashes[id] = entryHashes[id];
      continue;
    }
    c.added.push(id);
    out[id] = structuredClone(freshEntry);
    outHashes[id] = sectionHash(freshEntry);
  }

  // Orphans whose id is absent from fresh too: the memory KEEPS. A transient
  // extraction absence must never convert a recorded deletion into a future
  // silent re-add; retirement only happens through an explicit decision
  // (restore clears the memory, or a tombstone supersedes it).
  for (const id of Object.keys(entryHashes)) {
    if (!(id in existingComponents) && !(id in freshComponents) && !tombstoneSet.has(id)) {
      c.deletedAwaitingDecision.push(id);
      outHashes[id] = entryHashes[id];
    }
  }

  merged.components = out;

  // ---- Ledger write-out (the v1 fail-closed invariant). ----
  const orphansExist = Object.keys(outHashes).some((id) => !(id in out));
  const allToolOwned = Object.entries(out).every(([id, entry]) => outHashes[id] !== undefined && sectionHash(entry) === outHashes[id]);
  if (allToolOwned && !orphansExist && tombstones.length === 0) {
    mergedGenerated.components = sectionHash(out);
  }
  // else: omitted — shipped 0.4.0's decideRegeneration (the whole-file path)
  // then refuses. Its regenerateSections predates tombstones and treats the
  // unrecorded section as human-owned pure-addition — which is exactly why
  // ledger-v2 documents require this version or later (the version floor).

  const metadata = { ...(merged.metadata as Record<string, unknown>) };
  metadata['x-bootstrap'] = {
    ...existingLedger,
    spec: freshLedger.spec ?? existingLedger.spec,
    ledger: LEDGER_VERSION,
    generated: mergedGenerated,
    components: outHashes,
    doNotRediscover: tombstones,
  };
  merged.metadata = metadata;

  return { ok: true, document: merged as DspackDocument, report };
}

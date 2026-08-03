/**
 * Section-scoped regeneration: refresh what the tool still owns, never touch
 * what a human has taken over.
 *
 * The whole-file refusal table (decideRegeneration) stays the answer for
 * `generate` writing over an existing path. This module is the ITERATIVE
 * path a composer needs: given the existing enriched document and a freshly
 * generated one, produce a merged document at exactly the ledger's
 * granularity:
 *
 *   - a generated section whose recorded hash still matches its content is
 *     tool-owned: it refreshes from the fresh document (hash updated);
 *   - a generated section whose content no longer matches its recorded hash
 *     is human-owned (edited after bootstrap): preserved verbatim, recorded
 *     hash kept, so the human-owned signal survives regeneration;
 *   - governance and every other non-generated section always carries over
 *     from the existing document verbatim;
 *   - within a human-owned `components` section, fresh components whose ids
 *     do not exist yet are ADDED (pure addition destroys nothing — the
 *     common rediscovery case of a new component in source). Existing
 *     entries are never modified; prop-level drift on enriched components is
 *     out of scope until a per-component ledger exists, and pretending
 *     otherwise would risk silently clobbering enrichment.
 *
 * The invariant is decideRegeneration's, restated: regeneration never
 * destroys human-authored content, and there is deliberately no force
 * override. A document without a ledger is human-owned in full; this
 * function refuses it the same way the CLI does.
 */
import { GENERATED_SECTIONS, sectionHash, type BootstrapLedger } from './emit/bootstrap.js';
import type { DspackDocument } from './types.js';

export type RegenerateSectionsResult =
  | { ok: true; document: DspackDocument; report: RegenerateReport }
  | { ok: false; reason: string };

export interface RegenerateReport {
  /** Tool-owned sections replaced from the fresh document (hashes updated). */
  refreshed: string[];
  /** Human-owned generated sections preserved verbatim (hash mismatch). */
  preservedHumanOwned: string[];
  /** Generated sections present before but absent from the fresh document: kept, flagged. */
  keptMissingInFresh: string[];
  /** Component ids added inside a human-owned components section (pure addition). */
  addedComponents: string[];
}

function ledgerOf(doc: DspackDocument): BootstrapLedger | undefined {
  const metadata = (doc.metadata ?? {}) as Record<string, unknown>;
  return metadata['x-bootstrap'] as BootstrapLedger | undefined;
}

export function regenerateSections(existing: DspackDocument, fresh: DspackDocument): RegenerateSectionsResult {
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
  if (!freshLedger?.generated) {
    return { ok: false, reason: 'the fresh document carries no x-bootstrap ledger; regenerate it with this tool first' };
  }

  const report: RegenerateReport = {
    refreshed: [],
    preservedHumanOwned: [],
    keptMissingInFresh: [],
    addedComponents: [],
  };

  // Start from the existing document: governance and every non-generated key
  // carry over by construction; only generated sections are touched below.
  const merged = structuredClone(existing) as Record<string, unknown>;
  const mergedGenerated: Record<string, string> = { ...existingLedger.generated };

  for (const section of GENERATED_SECTIONS) {
    const existingValue = (existing as Record<string, unknown>)[section];
    const freshValue = (fresh as Record<string, unknown>)[section];
    const recorded = existingLedger.generated[section];

    const toolOwned =
      existingValue !== undefined && recorded !== undefined && sectionHash(existingValue) === recorded;

    if (freshValue === undefined) {
      if (existingValue !== undefined) report.keptMissingInFresh.push(section);
      continue;
    }

    if (existingValue === undefined || toolOwned) {
      merged[section] = structuredClone(freshValue);
      mergedGenerated[section] = freshLedger.generated[section] ?? sectionHash(freshValue);
      report.refreshed.push(section);
      continue;
    }

    // Human-owned (present, hash mismatch) or human-authored (present, never
    // recorded): preserved verbatim, recorded hash untouched.
    report.preservedHumanOwned.push(section);

    if (section === 'components') {
      const target = merged.components as Record<string, unknown>;
      for (const [id, entry] of Object.entries(freshValue as Record<string, unknown>)) {
        if (!(id in target)) {
          target[id] = structuredClone(entry);
          report.addedComponents.push(id);
        }
      }
    }
  }

  const metadata = { ...(merged.metadata as Record<string, unknown>) };
  metadata['x-bootstrap'] = {
    ...existingLedger,
    spec: freshLedger.spec ?? existingLedger.spec,
    generated: mergedGenerated,
  };
  merged.metadata = metadata;

  return { ok: true, document: merged as DspackDocument, report };
}

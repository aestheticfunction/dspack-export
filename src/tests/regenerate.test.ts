/**
 * Section-scoped regeneration semantics, pinned against REAL generator
 * output: both documents come from generateDocument over the shadcn-demo
 * fixture, and the "enrichment" edits mirror exactly what the composer's
 * authoring flow does (props added, composition authored, governance
 * written). The invariant under test is decideRegeneration's, restated at
 * section granularity: regeneration never destroys human-authored content.
 */
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { generateDocument } from '../generate.js';
import { sectionHash } from '../emit/bootstrap.js';
import { regenerateSections } from '../regenerate.js';
import type { DspackDocument } from '../types.js';

const configPath = fileURLToPath(new URL('../../fixtures/shadcn-demo/dspack-export.config.json', import.meta.url));

// The extractor (Babel + react-docgen) is the expensive step: run it ONCE
// and hand out clones — CI hardware timed the per-test invocation out.
const base = generateDocument(loadConfig(configPath), { generatedAt: '2026-06-11T00:00:00.000Z' }).document;
const generate = (): DspackDocument => structuredClone(base);

/** The composer's enrichment: edit components (human-owned), author governance. */
function enrich(doc: DspackDocument): DspackDocument {
  const enriched = structuredClone(doc) as Record<string, any>;
  enriched.components.button.whenToUse = 'Any user-initiated action.';
  enriched.components.button.props.label = { type: 'string', required: true };
  enriched.intents = [{ id: 'demo-intent', description: 'A demo intent.' }];
  return enriched as DspackDocument;
}

describe('regenerateSections', () => {
  it('refuses a document without a ledger (human-owned in full, no force override)', () => {
    const fresh = generate();
    const unbootstrapped = structuredClone(fresh) as Record<string, any>;
    delete unbootstrapped.metadata['x-bootstrap'];
    const result = regenerateSections(unbootstrapped as DspackDocument, fresh);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('no force override');
  });

  it('refreshes tool-owned sections and preserves human-owned + governance verbatim', () => {
    const existing = enrich(generate());
    const fresh = generate();
    const result = regenerateSections(existing, fresh);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // v2: ownership is entry-level — the enriched entry is preserved while
    // its untouched siblings stay tool-owned (L1a resolved).
    expect(result.report.components.preservedEnriched.map((p) => p.id)).toContain('button');
    expect((result.document as any).components.button.whenToUse).toBe('Any user-initiated action.');
    expect((result.document as any).components.button.props.label.required).toBe(true);
    // Governance carried over verbatim.
    expect((result.document as any).intents[0].id).toBe('demo-intent');
    // Untouched generated sections refresh (tokens hash still matches).
    expect(result.report.refreshed).toContain('tokens');
    // v2 write rule: an enriched entry exists, so the legacy section-level
    // signal is omitted and pre-v2 mutation paths fail closed.
    const ledger = (result.document as any).metadata['x-bootstrap'];
    expect(ledger.generated.components).toBeUndefined();
    // Enriched after v2: human-owned via the STALE recorded hash (the
    // migrated form is absent-from-map; both classify identically).
    expect(ledger.components.button).toBeDefined();
    expect(ledger.components.button).not.toBe(sectionHash((result.document as any).components.button));
    expect(sectionHash((result.document as any).tokens)).toBe(ledger.generated.tokens);
  });

  it('adds newly discovered components inside a human-owned components section (pure addition)', () => {
    const existing = enrich(generate());
    const fresh = structuredClone(generate()) as Record<string, any>;
    fresh.components['brand-new'] = { name: 'BrandNew', description: 'Discovered after enrichment.' };
    const result = regenerateSections(existing, fresh as DspackDocument);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.components.added).toEqual(['brand-new']);
    expect((result.document as any).components['brand-new'].name).toBe('BrandNew');
    // Existing entries untouched by the addition.
    expect((result.document as any).components.button.whenToUse).toBe('Any user-initiated action.');
  });

  it('never modifies an existing component entry, even when fresh extraction differs', () => {
    const existing = enrich(generate());
    const fresh = structuredClone(generate()) as Record<string, any>;
    fresh.components.button.props.variant.values.push('sparkly');
    const result = regenerateSections(existing, fresh as DspackDocument);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect((result.document as any).components.button.props.variant.values).not.toContain('sparkly');
  });

  it('keeps sections the fresh document no longer produces, flagged', () => {
    const existing = generate();
    const fresh = structuredClone(generate()) as Record<string, any>;
    delete fresh.themes;
    delete (fresh.metadata['x-bootstrap'].generated as Record<string, string>).themes;
    const result = regenerateSections(existing, fresh as DspackDocument);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.keptMissingInFresh).toContain('themes');
    expect((result.document as any).themes).toBeDefined();
  });

  it('round-trips cleanly on an untouched bootstrap (everything refreshes, nothing preserved)', () => {
    const result = regenerateSections(generate(), generate());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.report.preservedHumanOwned).toEqual([]);
    expect(result.report.components.added).toEqual([]);
    expect(result.report.components.preservedEnriched).toEqual([]);
    expect(result.report.components.deletedAwaitingDecision).toEqual([]);
    // Untouched bootstrap: every entry unchanged, the legacy signal present.
    expect(result.report.components.unchanged.length).toBeGreaterThan(0);
    expect((result.document as any).metadata['x-bootstrap'].generated.components).toBeDefined();
  });
});

/**
 * Ledger v2: per-component ownership, the ratified decision proposal made
 * executable. Every case runs against REAL generator output over the
 * shadcn-demo fixture; the two original limitations from
 * dspack-export#13 land fail-first (they FAIL against the shipped 0.4.0
 * section-level semantics and pass only once entry-level regeneration
 * exists).
 *
 * The shipped-v1 behavior fixture imports the PUBLISHED 0.4.0 package
 * (devDep alias `dspack-export-shipped`) so the fail-closed claims are
 * checked against the exact bytes adopters have, not against this repo's
 * history.
 */
import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../config.js';
import { generateDocument } from '../generate.js';
import { sectionHash } from '../emit/bootstrap.js';
import { regenerateSections } from '../regenerate.js';
import type { DspackDocument } from '../types.js';
// The exact published 0.4.0 decision table — the live-hazard fixture.
import { decideRegeneration as shippedDecideRegeneration } from 'dspack-export-shipped';

const configPath = fileURLToPath(new URL('../../fixtures/shadcn-demo/dspack-export.config.json', import.meta.url));

// One extraction per suite (CI-hardware lesson from 0.4.0); clones everywhere.
const base = generateDocument(loadConfig(configPath), { generatedAt: '2026-06-11T00:00:00.000Z' }).document;
const generate = (): DspackDocument => structuredClone(base);
const ledgerOf = (d: any) => d.metadata['x-bootstrap'];

/** Author enrichment on one entry (the #13 pattern). */
function enrich(doc: DspackDocument): DspackDocument {
  const e = structuredClone(doc) as any;
  e.components.button.whenToUse = 'Any user-initiated action.';
  e.components.button.props.label = { type: 'string', required: true };
  e.intents = [{ id: 'demo-intent', description: 'A demo intent.' }];
  return e as DspackDocument;
}

describe('ledger v2 shape (fresh generation)', () => {
  it('writes the explicit version, per-entry hashes, and an empty tombstone list', () => {
    const ledger = ledgerOf(generate());
    expect(ledger.ledger).toBe('2');
    expect(ledger.doNotRediscover).toEqual([]);
    for (const [id, entry] of Object.entries((generate() as any).components)) {
      expect(ledger.components[id], id).toBe(sectionHash(entry));
    }
    // All tool-owned, no tombstones, no orphans: the legacy signal is present.
    expect(ledger.generated.components).toBe(sectionHash((generate() as any).components));
  });
});

describe('regeneration states (the ratified table)', () => {
  it('adds a newly discovered id (no prior record) as tool-owned and reports it', () => {
    const existing = generate();
    const fresh = structuredClone(generate()) as any;
    fresh.components['brand-new'] = { name: 'BrandNew', description: 'New in source.' };
    fresh.metadata['x-bootstrap'].components['brand-new'] = sectionHash(fresh.components['brand-new']);
    const r = regenerateSections(existing, fresh as DspackDocument);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.components.added).toEqual(['brand-new']);
    expect(ledgerOf(r.document).components['brand-new']).toBe(sectionHash((r.document as any).components['brand-new']));
  });

  it('refreshes a tool-owned entry deterministically when source changes', () => {
    const existing = enrich(generate()); // button human-owned; card stays tool-owned
    const fresh = structuredClone(generate()) as any;
    fresh.components.card.description = 'Updated JSDoc from source.';
    fresh.metadata['x-bootstrap'].components.card = sectionHash(fresh.components.card);
    const r = regenerateSections(existing, fresh as DspackDocument);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.components.refreshed).toContain('card');
    expect((r.document as any).components.card.description).toBe('Updated JSDoc from source.');
    // L1a: the enriched sibling no longer blocks tool-owned refreshes.
    expect((r.document as any).components.button.whenToUse).toBe('Any user-initiated action.');
  });

  it('preserves a human-owned entry against changed discovery and reports freshDelta (fresh-side, names + values)', () => {
    const existing = enrich(generate());
    const fresh = structuredClone(generate()) as any;
    fresh.components.button.props.variant.values.push('sparkly');
    fresh.metadata['x-bootstrap'].components.button = sectionHash(fresh.components.button);
    const r = regenerateSections(existing, fresh as DspackDocument);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const entry = r.report.components.preservedEnriched.find((p) => p.id === 'button');
    expect(entry).toBeDefined();
    // The authored value is untouched; the fresh fact is reported with its value.
    expect((r.document as any).components.button.props.variant.values).not.toContain('sparkly');
    const delta = entry!.freshDelta.find((f) => f.path.includes('/props/variant'));
    expect(delta).toBeDefined();
    expect(JSON.stringify(delta!.fresh)).toContain('sparkly');
    // Direction filter: the authored `label` prop (existing-only) is NOT reported as drift.
    expect(entry!.freshDelta.some((f) => f.path.includes('/props/label'))).toBe(false);
  });

  it('hand-deletion leaves an orphaned hash: skip restoration, ask (deletedAwaitingDecision)', () => {
    const existing = structuredClone(generate()) as any;
    delete existing.components.badge; // author deletes by hand-editing the committed file
    const r = regenerateSections(existing as DspackDocument, generate());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.components.deletedAwaitingDecision).toEqual(['badge']);
    expect((r.document as any).components.badge).toBeUndefined(); // NOT silently restored
    expect(ledgerOf(r.document).components.badge).toBeDefined(); // orphan persists until resolved
  });

  it('explicit doNotRediscover: skip without ambiguity (suppressed)', () => {
    const existing = structuredClone(generate()) as any;
    delete existing.components.badge;
    delete existing.metadata['x-bootstrap'].components.badge; // orphan resolved by the author…
    existing.metadata['x-bootstrap'].doNotRediscover = ['badge']; // …into an explicit tombstone
    const r = regenerateSections(existing as DspackDocument, generate());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.components.suppressed).toEqual(['badge']);
    expect(r.report.components.deletedAwaitingDecision).toEqual([]);
    expect((r.document as any).components.badge).toBeUndefined();
  });

  it('removes a source-removed component only while tool-owned (removedWithSource)', () => {
    const existing = generate();
    const fresh = structuredClone(generate()) as any;
    delete fresh.components.badge;
    delete fresh.metadata['x-bootstrap'].components.badge;
    const r = regenerateSections(existing, fresh as DspackDocument);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.components.removedWithSource).toEqual(['badge']);
    expect((r.document as any).components.badge).toBeUndefined();
    expect(ledgerOf(r.document).components.badge).toBeUndefined();
  });

  it('keeps a human-owned entry whose source vanished and reports the drift', () => {
    const existing = enrich(generate());
    const fresh = structuredClone(generate()) as any;
    delete fresh.components.button;
    delete fresh.metadata['x-bootstrap'].components.button;
    const r = regenerateSections(existing, fresh as DspackDocument);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.components.keptMissingInFresh).toContain('button');
    expect((r.document as any).components.button.whenToUse).toBe('Any user-initiated action.');
  });
});

describe('the #13 restructure case (fail-first for L2)', () => {
  /** The exact evidence: flat discoveries restructured into sub-components. */
  function restructure(doc: DspackDocument): DspackDocument {
    const e = structuredClone(doc) as any;
    e.components.card.composition = {
      subComponents: [
        { id: 'badge', name: 'Badge', description: 'Now a sub of card.', acceptsChildren: 'text' },
      ],
    };
    delete e.components.badge; // removed as top-level, exists as sub vocabulary
    return e as DspackDocument;
  }

  it('never re-adds an id that is now sub-component vocabulary (restoredConflict, with the parent named)', () => {
    const existing = restructure(generate());
    const r = regenerateSections(existing, generate());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect((r.document as any).components.badge).toBeUndefined();
    const conflict = r.report.components.restoredConflict.find((c) => c.id === 'badge');
    expect(conflict?.parent).toBe('card');
  });
});

describe('shipped-0.4.0 fail-closed fixture (the v1 hazard boundary)', () => {
  it('tombstone-only and orphan-only v2 documents refuse under the published decideRegeneration', () => {
    // Tombstone-only: nothing enriched, one id suppressed.
    const tombstoned = structuredClone(generate()) as any;
    delete tombstoned.components.badge;
    delete tombstoned.metadata['x-bootstrap'].components.badge;
    tombstoned.metadata['x-bootstrap'].doNotRediscover = ['badge'];
    // v2 write rule: tombstones present -> generated.components omitted.
    const written = regenerateSections(tombstoned as DspackDocument, (() => {
      const f = structuredClone(generate()) as any;
      delete f.components.badge;
      delete f.metadata['x-bootstrap'].components.badge;
      return f as DspackDocument;
    })());
    expect(written.ok).toBe(true);
    if (!written.ok) return;
    expect(ledgerOf(written.document).generated.components).toBeUndefined();
    const verdictTombstone = shippedDecideRegeneration(JSON.stringify(written.document));
    expect(verdictTombstone.allow).toBe(false);

    // Orphan-only: a hand-deletion nobody has resolved yet.
    const orphaned = structuredClone(generate()) as any;
    delete orphaned.components.badge;
    const writtenOrphan = regenerateSections(orphaned as DspackDocument, generate());
    expect(writtenOrphan.ok).toBe(true);
    if (!writtenOrphan.ok) return;
    expect(ledgerOf(writtenOrphan.document).generated.components).toBeUndefined();
    expect(shippedDecideRegeneration(JSON.stringify(writtenOrphan.document)).allow).toBe(false);
  });
});

describe('migration (v1 documents)', () => {
  function v1Doc(enriched: boolean): DspackDocument {
    const d = (enriched ? enrich(generate()) : generate()) as any;
    delete d.metadata['x-bootstrap'].ledger;
    delete d.metadata['x-bootstrap'].components;
    delete d.metadata['x-bootstrap'].doNotRediscover;
    if (enriched) {
      // v1 human-owned section: the recorded hash predates the enrichment.
    } else {
      d.metadata['x-bootstrap'].generated.components = sectionHash(d.components);
    }
    return d as DspackDocument;
  }

  it('tool-owned v1 section: per-entry hashes synthesized; byte-stable outside x-bootstrap', () => {
    const existing = v1Doc(false);
    const before = JSON.stringify({ ...(existing as any), metadata: undefined });
    const r = regenerateSections(existing, generate());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.migration).toBe('tool-owned');
    expect(Object.keys(ledgerOf(r.document).components).length).toBeGreaterThan(0);
    expect(JSON.stringify({ ...(r.document as any), metadata: undefined })).toBe(before);
  });

  it('human-owned v1 section: entries start unattributed; re-adoption claims byte-identical ones; zero bytes of authored content change', () => {
    const existing = v1Doc(true);
    const r = regenerateSections(existing, generate());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.migration).toBe('human-owned');
    // The enriched entry stays exactly as authored.
    expect((r.document as any).components.button.whenToUse).toBe('Any user-initiated action.');
    expect((r.document as any).components.button.props.label.required).toBe(true);
    // Governance verbatim.
    expect((r.document as any).intents[0].id).toBe('demo-intent');
    // Byte-identical entries re-acquire tool ownership (self-heal).
    expect(r.report.components.readopted).toContain('card');
    expect(ledgerOf(r.document).components.card).toBe(sectionHash((r.document as any).components.card));
    // The enriched entry is NOT claimed.
    expect(ledgerOf(r.document).components.button).toBeUndefined();
  });

  it('a hand-added doNotRediscover on a v1 ledger survives migration as authored data', () => {
    const existing = v1Doc(false) as any;
    delete existing.components.badge;
    existing.metadata['x-bootstrap'].generated.components = sectionHash(existing.components);
    existing.metadata['x-bootstrap'].doNotRediscover = ['badge'];
    const r = regenerateSections(existing as DspackDocument, generate());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(ledgerOf(r.document).doNotRediscover).toEqual(['badge']);
    expect(r.report.components.suppressed).toEqual(['badge']);
  });
});

describe('fail-closed states', () => {
  it('refuses malformed and contradictory v2 ledgers with pathed findings; no force path exists', () => {
    const partiallyMigrated = structuredClone(generate()) as any;
    delete partiallyMigrated.metadata['x-bootstrap'].components; // claims v2, missing the map
    const r1 = regenerateSections(partiallyMigrated as DspackDocument, generate());
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.findings?.some((f) => f.path.includes('x-bootstrap'))).toBe(true);

    const badHash = structuredClone(generate()) as any;
    badHash.metadata['x-bootstrap'].components.button = 42;
    const r2 = regenerateSections(badHash as DspackDocument, generate());
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.findings?.some((f) => f.path.includes('components/button'))).toBe(true);

    const badTombstones = structuredClone(generate()) as any;
    badTombstones.metadata['x-bootstrap'].doNotRediscover = 'badge';
    const r3 = regenerateSections(badTombstones as DspackDocument, generate());
    expect(r3.ok).toBe(false);

    const unknownVersion = structuredClone(generate()) as any;
    unknownVersion.metadata['x-bootstrap'].ledger = '3';
    const r4 = regenerateSections(unknownVersion as DspackDocument, generate());
    expect(r4.ok).toBe(false);

    // Ledger-less: unchanged v1 semantics, no force override.
    const bare = structuredClone(generate()) as any;
    delete bare.metadata['x-bootstrap'];
    const r5 = regenerateSections(bare as DspackDocument, generate());
    expect(r5.ok).toBe(false);
    if (!r5.ok) expect(r5.reason).toContain('no force override');
  });

  it('reconciles a tombstoned id that is nonetheless present (suppressedButPresent)', () => {
    const existing = structuredClone(generate()) as any;
    existing.metadata['x-bootstrap'].doNotRediscover = ['badge']; // v1 interop or hand edit left it resident
    const r = regenerateSections(existing as DspackDocument, generate());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.components.suppressedButPresent).toEqual(['badge']);
    expect((r.document as any).components.badge).toBeDefined(); // report, never delete
  });
});

describe('restoredConflict explicit resolutions (ratified 2026-08-04)', () => {
  /** Same evidence shape as the #13 suite: badge restructured under card. */
  function restructure(doc: DspackDocument): DspackDocument {
    const e = structuredClone(doc) as any;
    e.components.card.composition = {
      subComponents: [
        { id: 'badge', name: 'Badge', description: 'Now a sub of card.', acceptsChildren: 'text' },
      ],
    };
    delete e.components.badge;
    return e as DspackDocument;
  }

  it('outcome 3 (leave unresolved): no change, memory preserved, the conflict keeps reporting', () => {
    const r1 = regenerateSections(restructure(generate()), generate());
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    expect(ledgerOf(r1.document).components.badge).toBeDefined(); // deletion memory persists
    const r2 = regenerateSections(r1.document, generate());
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect((r2.document as any).components.badge).toBeUndefined(); // never silently re-added
    expect(r2.report.components.restoredConflict.map((x) => x.id)).toContain('badge');
    expect(ledgerOf(r2.document).components.badge).toBeDefined();
  });

  it('outcome 1 (keep nested): tombstone + retired hash ends the reporting — suppressed, not conflict', () => {
    const existing = restructure(generate()) as any;
    // The owner decision the composer's "Keep nested" saves:
    existing.metadata['x-bootstrap'].doNotRediscover = ['badge'];
    delete existing.metadata['x-bootstrap'].components.badge;
    const r = regenerateSections(existing as DspackDocument, generate());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.report.components.suppressed).toContain('badge');
    expect(r.report.components.restoredConflict).toEqual([]);
    expect((r.document as any).components.badge).toBeUndefined();
    // The nested authored representation is preserved unchanged.
    expect((r.document as any).components.card.composition.subComponents[0].id).toBe('badge');
  });

  it('outcome 2 (restore top-level): explicit intent restores tool-owned, preserves nested, replaces the hash', () => {
    const existing = restructure(generate());
    const freshBadge = (generate() as any).components.badge;
    const r = regenerateSections(existing, generate(), { restoreTopLevel: ['badge'] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // Restored from fresh, tool-owned, hash replaced with the restored entry's own.
    expect((r.document as any).components.badge).toEqual(freshBadge);
    expect(ledgerOf(r.document).components.badge).toBe(sectionHash(freshBadge));
    // Both representations now exist, and the report says so by name.
    expect(r.report.components.restoredTopLevel).toEqual([{ id: 'badge', parent: 'card' }]);
    expect(r.report.components.restoredConflict).toEqual([]);
    expect((r.document as any).components.card.composition.subComponents[0].id).toBe('badge');
    // Subsequent runs treat the restored entry as ordinary tool-owned.
    const r2 = regenerateSections(r.document, generate());
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;
    expect(r2.report.components.unchanged).toContain('badge');
    expect(r2.report.components.restoredConflict).toEqual([]);
  });

  it('restore intent also serves a plain orphan (immediate restore, no parent reported)', () => {
    const existing = structuredClone(generate()) as any;
    delete existing.components.badge;
    const r = regenerateSections(existing as DspackDocument, generate(), { restoreTopLevel: ['badge'] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect((r.document as any).components.badge).toBeDefined();
    expect(r.report.components.restoredTopLevel).toEqual([{ id: 'badge' }]);
    expect(r.report.components.deletedAwaitingDecision).toEqual([]);
  });

  it('refuses unhonorable or contradictory restore intents, fail-closed with every id named', () => {
    // Already present in the document.
    const present = regenerateSections(generate(), generate(), { restoreTopLevel: ['badge'] });
    expect(present.ok).toBe(false);
    if (!present.ok) expect(present.reason).toContain("'badge'");
    // Not present in fresh extraction.
    const gone = structuredClone(generate()) as any;
    delete gone.components.badge;
    const freshWithout = structuredClone(generate()) as any;
    delete freshWithout.components.badge;
    delete freshWithout.metadata['x-bootstrap'].components.badge;
    const missing = regenerateSections(gone as DspackDocument, freshWithout as DspackDocument, { restoreTopLevel: ['badge'] });
    expect(missing.ok).toBe(false);
    // Tombstoned: two contradictory owner decisions never auto-resolve.
    const dead = structuredClone(generate()) as any;
    delete dead.components.badge;
    delete dead.metadata['x-bootstrap'].components.badge;
    dead.metadata['x-bootstrap'].doNotRediscover = ['badge'];
    const contradicted = regenerateSections(dead as DspackDocument, generate(), { restoreTopLevel: ['badge'] });
    expect(contradicted.ok).toBe(false);
    if (!contradicted.ok) expect(contradicted.reason).toContain('tombstone');
    // Malformed option shape.
    const malformed = regenerateSections(structuredClone(generate()), generate(), { restoreTopLevel: [42] } as any);
    expect(malformed.ok).toBe(false);
  });
});

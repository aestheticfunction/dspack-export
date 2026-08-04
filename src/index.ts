/**
 * Library surface of dspack-export. The CLI (src/cli.ts, the
 * `dspack-export` bin) remains the file-writing front-end; these functions
 * are the same pipeline for in-process hosts (the dspack-studio agent):
 *
 *   exportProject(configPath)          load config -> generate -> validate;
 *                                      returns the document, writes nothing
 *   regenerateSections(existing, fresh) the ledger-scoped iterative merge
 *
 * Ownership semantics (x-bootstrap ledger, refusal table, no force
 * override) are exported so consumers reason with the same primitives.
 */
import { loadConfig } from './config.js';
import { generateDocument, generatedAtFromEnv } from './generate.js';
import { validateDspack } from './emit/validate.js';
import type { DspackDocument } from './types.js';

export { loadConfig, type ExporterConfig, type ResolvedConfig } from './config.js';
export { generateDocument, generatedAtFromEnv, GENERATOR_VERSION, type GenerateResult } from './generate.js';
export {
  GENERATED_SECTIONS,
  AWAITING_AUTHORSHIP,
  LEDGER_VERSION,
  buildLedger,
  decideRegeneration,
  sectionHash,
  type BootstrapLedger,
  type RegenerationDecision,
} from './emit/bootstrap.js';
export { validateDspack } from './emit/validate.js';
export {
  regenerateSections,
  type RegenerateOptions,
  type RegenerateSectionsResult,
  type RegenerateReport,
  type ComponentReport,
  type FreshFact,
} from './regenerate.js';
export type { DspackDocument } from './types.js';

export interface ExportProjectResult {
  document: DspackDocument;
  warnings: string[];
}

/**
 * The programmatic equivalent of `dspack-export generate --config <path>`,
 * minus every filesystem write: load and resolve the config, generate, and
 * schema-validate. Throws on an invalid config or a document that fails the
 * vendored v0.4 shape gate (the same fail-fast the CLI exits 1 on).
 */
export function exportProject(configPath: string): ExportProjectResult {
  const config = loadConfig(configPath);
  const { document, warnings } = generateDocument(config, { generatedAt: generatedAtFromEnv() });
  const validation = validateDspack(document);
  if (!validation.valid) {
    throw new Error(`generated document failed dspack v0.4 schema validation: ${validation.errors.join('; ')}`);
  }
  return { document, warnings };
}

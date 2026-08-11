import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildOpenApiDocument } from '../openapi.js';

/**
 * Writes the spec to disk so it can be committed, diffed in review and fed to
 * client-SDK generators or contract tests in CI.
 */
const target = resolve(process.cwd(), process.argv[2] ?? 'openapi.json');

await writeFile(target, `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`, 'utf8');
process.stdout.write(`OpenAPI document written to ${target}\n`);

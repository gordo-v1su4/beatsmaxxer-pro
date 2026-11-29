import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { createVisualProofOutput, publishVisualProofReportPath, resolveVisualProofReportPath } from '../../../scripts/visual-proof-output';

const roots: string[] = [];
async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'bmx-proof-output-'));
  roots.push(root);
  return root;
}
afterEach(async () => {
  for (const root of roots.splice(0)) {
    if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith('bmx-proof-output-')) throw new Error('Invalid temporary cleanup target');
    await rm(root, { recursive: true, force: true });
  }
});

describe('visual proof output preservation', () => {
  it('allocates distinct runs and refuses reuse without touching prior files', async () => {
    const root = await workspace();
    const first = await createVisualProofOutput(root);
    await writeFile(join(root, first, 'report.json'), '{"failed":true}');
    const next = await createVisualProofOutput(root);
    expect(next).not.toBe(first);
    await expect(createVisualProofOutput(root, first)).rejects.toThrow();
    expect(await readFile(join(root, first, 'report.json'), 'utf8')).toBe('{"failed":true}');
  });
  it.each(['.artifacts/visual-proof', '../escape', '.artifacts/visual-proof/../../escape'])('rejects unsafe output %s', async path => {
    await expect(createVisualProofOutput(await workspace(), path)).rejects.toThrow('descendant');
  });
  it('points verification at the latest complete report including failures', async () => {
    const root = await workspace();
    const first = await createVisualProofOutput(root);
    await writeFile(join(root, first, 'report.json'), '{"passed":true}');
    await publishVisualProofReportPath(`${first}/report.json`, root);
    const next = await createVisualProofOutput(root);
    await writeFile(join(root, next, 'report.json'), '{"passed":false}');
    await publishVisualProofReportPath(`${next}/report.json`, root);
    expect(await resolveVisualProofReportPath(root)).toBe(`${next}/report.json`);
    expect(await resolveVisualProofReportPath(root, `${first}/report.json`)).toBe(`${first}/report.json`);
    expect(await readFile(join(root, first, 'report.json'), 'utf8')).toBe('{"passed":true}');
  });
  it('keeps legacy verification and rejects corrupt or escaping pointers', async () => {
    const root = await workspace();
    expect(await resolveVisualProofReportPath(root)).toBe('.artifacts/visual-proof/report.json');
    const output = await createVisualProofOutput(root);
    await writeFile(join(root, output, 'report.json'), 'truncated');
    await expect(publishVisualProofReportPath(`${output}/report.json`, root)).rejects.toThrow();
    await writeFile(join(root, '.artifacts/visual-proof/latest-report.json'), '{"report":"../escape.json"}');
    await expect(resolveVisualProofReportPath(root)).rejects.toThrow('descendant');
  });
});

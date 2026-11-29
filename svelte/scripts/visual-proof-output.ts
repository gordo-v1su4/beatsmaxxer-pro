import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

const PROOF_DIRECTORY = '.artifacts/visual-proof';

function proofRelativePath(root: string, path: string) {
  const absolute = resolve(root, path);
  const child = relative(resolve(root, PROOF_DIRECTORY), absolute);
  if (!child || child.startsWith('..') || isAbsolute(child)) throw new Error('Proof output must be a descendant of .artifacts/visual-proof');
  return relative(root, absolute).split(sep).join('/');
}

/** An existing directory is evidence. Refuse to reuse or delete it. */
export async function createVisualProofOutput(root = process.cwd(), requested?: string) {
  const path = proofRelativePath(root, requested ?? `${PROOF_DIRECTORY}/capture-${Date.now()}-${randomUUID()}`);
  await mkdir(dirname(resolve(root, path)), { recursive: true });
  await mkdir(resolve(root, path));
  return path;
}

export async function publishVisualProofReportPath(path: string, root = process.cwd()) {
  const report = proofRelativePath(root, path);
  // Publish only a complete readable report. Failed reports also become latest:
  // the pointer must not hide a newer failure behind an older successful run.
  JSON.parse(await readFile(resolve(root, report), 'utf8'));
  await writeFile(resolve(root, PROOF_DIRECTORY, 'latest-report.json'), JSON.stringify({ report }));
}

export async function resolveVisualProofReportPath(root = process.cwd(), requested?: string) {
  if (requested) return requested;
  let pointer: string;
  try { pointer = await readFile(resolve(root, PROOF_DIRECTORY, 'latest-report.json'), 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return `${PROOF_DIRECTORY}/report.json`;
    throw error;
  }
  return proofRelativePath(root, JSON.parse(pointer).report);
}

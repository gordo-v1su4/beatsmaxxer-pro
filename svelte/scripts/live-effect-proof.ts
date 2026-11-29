import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { parsePngMetrics, pixelDifferenceRatio } from './visual-proof-verification';

import { evaluateLiveEffectPasses, type LiveEffectPass } from '../src/lib/qa/liveEffectProof';
export { evaluateLiveEffectPasses, type LiveEffectPass, type LiveEffectRow } from '../src/lib/qa/liveEffectProof';

export async function verifyLiveEffectPasses(
  passes: LiveEffectPass[], moduleId: string, root: string, artifactDirectory: string
) {
  const result = evaluateLiveEffectPasses(passes, moduleId);
  const blockers = [...result.blockers];
  const directory = resolve(root, artifactDirectory);
  const images: Array<{ before: string; after: string; sourcePts: number; difference: number }> = [];
  for (const pair of result.pairs) {
    try {
      const paths = [pair.before, pair.after].map(path => {
        const absolute = resolve(root, path), child = relative(directory, absolute);
        if (!child || child.startsWith('..') || isAbsolute(child)) throw new Error('image escapes artifact directory');
        return absolute;
      });
      const [before, after] = await Promise.all(paths.map(async path => parsePngMetrics(await readFile(path))));
      if (!before || !after || before.width !== after.width || before.height !== after.height ||
          before.nonBlackPixelRatio <= 0.01 || after.nonBlackPixelRatio <= 0.01) throw new Error('invalid or black matched images');
      images.push({ ...pair, difference: pixelDifferenceRatio(before, after) });
    } catch (error) { blockers.push(`invalid live image pair at ${pair.sourcePts}: ${String(error)}`); }
  }
  if (images.filter(image => image.difference > 0.001).length < 3) blockers.push('fewer than three materially changed live image pairs');
  return { passed: blockers.length === 0, blockers, images };
}

if (import.meta.main) {
  const [reportPath, moduleId] = process.argv.slice(2);
  if (!reportPath || !moduleId) throw new Error('Usage: bun scripts/live-effect-proof.ts <capture.json> <module-id>');
  const capture = JSON.parse(await readFile(reportPath, 'utf8')) as { passes: LiveEffectPass[]; errors?: string[] };
  const result = await verifyLiveEffectPasses(capture.passes, moduleId, process.cwd(), dirname(reportPath));
  if (capture.errors?.length) result.blockers.push(...capture.errors.map(error => `captured runtime error: ${error}`));
  result.passed = result.blockers.length === 0;
  console.log(JSON.stringify(result, null, 2));
  if (!result.passed) throw new Error(`Live effect proof failed (${result.blockers.length} blockers)`);
}

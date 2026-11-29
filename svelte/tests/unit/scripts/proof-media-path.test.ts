import { afterEach, expect, test } from 'vitest';
import { resolve } from 'node:path';
import { resolveProofMediaPath } from '../../../scripts/visual-proof-verification';

const original=process.env.TEST_MEDIA_ROOT;
afterEach(()=>{if(original===undefined)delete process.env.TEST_MEDIA_ROOT;else process.env.TEST_MEDIA_ROOT=original;});

test('uses the configured read-only media root without remapping unrelated proof files',()=>{
  const root=resolve('example/svelte'), external=resolve('external-media');
  process.env.TEST_MEDIA_ROOT=external;
  expect(resolveProofMediaPath('../test_media/redline/clip.mp4',root)).toBe(resolve(external,'redline/clip.mp4'));
  expect(resolveProofMediaPath('.artifacts/proof.png',root)).toBe(resolve(root,'.artifacts/proof.png'));
  expect(resolveProofMediaPath('../test_media/../private.json',root)).toBe(resolve(root,'../private.json'));
});

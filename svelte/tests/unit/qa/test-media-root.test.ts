import path from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { defaultRepoRoot, redlineTestMediaRoot } from '$lib/qa/testMediaRoot';

describe('redlineTestMediaRoot', () => {
  const repoRoot = path.resolve('/tmp/beatsmaxxer-pro');

  beforeEach(() => {
    vi.stubEnv('TEST_MEDIA_ROOT', undefined);
    vi.stubEnv('BMX_TEST_MEDIA_ROOT', undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  test('defaults to repoRoot/test_media', () => {
    expect(redlineTestMediaRoot(repoRoot)).toBe(path.resolve(repoRoot, 'test_media'));
  });

  test('honors TEST_MEDIA_ROOT override', () => {
    const mediaRoot = path.resolve('/Volumes/RedlineBundle');
    process.env.TEST_MEDIA_ROOT = mediaRoot;
    expect(redlineTestMediaRoot(repoRoot)).toBe(mediaRoot);
  });

  test('defaultRepoRoot resolves parent of svelte cwd', () => {
    const projectRoot = path.resolve('/Users/me/beatsmaxxer-pro');
    expect(defaultRepoRoot(path.join(projectRoot, 'svelte'))).toBe(projectRoot);
  });
});

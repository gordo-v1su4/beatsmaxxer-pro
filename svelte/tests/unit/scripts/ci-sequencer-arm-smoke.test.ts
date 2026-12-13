import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const script = readFileSync(
  new URL('../../../scripts/ci-sequencer-arm-smoke.sh', import.meta.url),
  'utf8',
);

describe('ci-sequencer-arm-smoke.sh (#25 CDP bundle)', () => {
  test('runs issue #25 QA autoload gates in order', () => {
    const cloudSmoke = script.indexOf('verify-cloud-smoke-runner.ts');
    const cut = script.indexOf('verify-sequencer-cut-runner.ts');
    const loop = script.indexOf('verify-sequencer-loop-runner.ts');
    const trigger = script.indexOf('verify-trigger-commit-runner.ts');
    const rec = script.indexOf('verify-arrangement-rec-runner.ts');
    const passed = script.indexOf('ci-sequencer-arm-smoke PASSED');

    for (const idx of [cloudSmoke, cut, loop, trigger, rec, passed]) {
      expect(idx).toBeGreaterThan(-1);
    }
    expect(cloudSmoke).toBeLessThan(cut);
    expect(cut).toBeLessThan(loop);
    expect(loop).toBeLessThan(trigger);
    expect(trigger).toBeLessThan(rec);
    expect(rec).toBeLessThan(passed);
  });

  test('uses ARM and loop-region QA URL params', () => {
    expect(script).toContain('qaSequencerArm=1');
    expect(script).toContain('qaLoopRegion=1');
    expect(script).toContain('qaAutoplay=1');
    expect(script).toContain('qaManifest=cloud');
    const start = script.indexOf('qaAutoplay=0');
    expect(start).toBeGreaterThan(script.indexOf('verify-cloud-smoke-runner.ts'));
    expect(start).toBeLessThan(script.indexOf('verify-sequencer-cut-runner.ts'));
  });

  test('runs a Chrome window under an X server on Linux CI', () => {
    const workflow = readFileSync(
      new URL('../../../../.github/workflows/ci.yml', import.meta.url),
      'utf8',
    );
    expect(workflow).toContain("BMX_CI_SWIFTSHADER: '1'");
    expect(workflow).toMatch(/xvfb-run .*bash scripts\/ci-sequencer-arm-smoke\.sh/);
    expect(script).toContain('export HEADLESS=0');
    expect(script).not.toContain('HEADLESS=1');
    expect(script).toContain('ensure_dev_server');
    expect(script).toContain('ensure-cloud-qa-media.sh');
  });

  test('retries only recognized Chromium/WebGPU infrastructure failures', () => {
    expect(script).toContain('CDP_INFRA_MAX_ATTEMPTS:-3');
    expect(script).toContain('A valid external Instance reference no longer exists');
    expect(script).toContain('Internal Vulkan error');
    expect(script).toContain('Exiting GPU process due to errors during initialization');
    expect(script).toContain('cleanup_stale_test_chrome');
    expect(script).toContain('^[1-9][0-9]*$');
    expect(script).toContain("falling back to 3");
    expect(script).not.toContain('Timed out waiting|');
  });
});

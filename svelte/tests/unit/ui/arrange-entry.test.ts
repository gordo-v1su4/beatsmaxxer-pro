import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

const source = (path: string) => readFileSync(resolve('src/lib', path), 'utf8');

describe('arrangement sequencer entry', () => {
  test('puts ARRANGE on the top bar as its own control, not inside VIEW', () => {
    const topBar = source('components/TopBar.svelte');
    expect(topBar).toContain("mode: 'arrange'");
    expect(topBar).toMatch(/class="workspace-tabs"[\s\S]*?mode\.toUpperCase\(\)[\s\S]*?chooseWorkspace\(mode\)/);
    expect(topBar.indexOf('class="workspace-tabs"')).toBeLessThan(topBar.indexOf('id="view"'));
  });

  test('lets the arrangement screen return to perform without hunting the top bar', () => {
    const arrange = source('components/ArrangeView.svelte');
    expect(arrange).toContain("openWorkspace('perform', $transportDisplay.playing)");
    expect(arrange).toContain('>PERFORM</button>');
  });

  test('paints section splits across cut lanes after removing MIDI and audio lanes', () => {
    const arrange = source('components/ArrangeView.svelte');
    expect(arrange).toContain('arr-section-abs');
    expect(arrange).toContain('sectionOverlay');
    expect(arrange).toContain('arr-sec-split');
    expect(arrange.match(/\{@render sectionOverlay\(\)\}/g)?.length).toBe(1);
    expect(arrange).not.toContain('arr-row-module-midi');
    expect(arrange).not.toContain('>LOAD MIDI STEMS</button>');
  });
});

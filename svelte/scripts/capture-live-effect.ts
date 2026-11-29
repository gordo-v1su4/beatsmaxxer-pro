import { mkdir } from 'node:fs/promises';
import { dispatchVisibleButtonClick, evalPage, type CdpSession } from './cdp';
import type { LiveEffectPass, LiveEffectRow } from '../src/lib/qa/liveEffectProof';

/** Captures real PLAY twice. Canvas readback disturbs cadence; these samples
 * prove effect pixels on a resident source, never dropped-frame performance. */
export async function captureLiveEffectComparison(session: CdpSession, itemId: string, directory: string) {
  await mkdir(directory, { recursive: true });
  const passes: LiveEffectPass[] = [];
  const configurations: Array<{ moduleId: string; currentSrc: string; params: Record<string, number> }> = [];
  try {
    for (const label of ['dry', 'wet'] as const) {
      const configuration = await evalPage<typeof configurations[number]>(session, `(async () => {
        const qa = window.__BMX_QA__;
        qa.stopTransport();
        const state = await qa.${label === 'dry' ? 'prepareVisualProofBaseline' : 'applyVisualProofItem'}(${JSON.stringify(itemId)});
        qa.getEngine().audioEngine.seek(0);
        return { moduleId: state.moduleId, currentSrc: state.currentSrc, params: state.params };
      })()`, 15_000);
      if (!configuration) throw new Error(`Missing ${label} configuration for ${itemId}`);
      configurations.push(configuration);
      await evalPage(session, `(() => {
        const qa = window.__BMX_QA__, canvas = document.querySelector('[data-canvas-id="pgm"]');
        if (!canvas) throw new Error('Live effect PGM canvas missing');
        const started = performance.now(), rows = [], seen = new Set();
        window.__BMX_LIVE_EFFECT_CAPTURE__ = new Promise((resolve, reject) => {
          let firstTransport;
          const sample = () => {
            try {
              if (performance.now() - started > 30000) throw new Error('Live effect PLAY timed out');
              const s = qa.snapshot(), audio = qa.realAudioSnapshot(), render = s.render.pgm;
              if (s.playing) {
                firstTransport ??= audio.transportSeconds;
                const row = structuredClone({ playing: s.playing, transport: audio.transportSeconds,
                  contextTime: audio.contextCurrentTime, sourceKind: audio.sourceKind,
                  tempoRate: audio.tempoRate, pitchSemitones: audio.pitchSemitones,
                  resident: qa.readVisualProofLiveClip()?.residentFrame, render });
                if (render.renderedThisFrame === true && !seen.has(render.sourceFramePts)) {
                  row.image = canvas.toDataURL('image/png');
                  seen.add(render.sourceFramePts);
                }
                rows.push(row);
                if (audio.transportSeconds - firstTransport >= 3) return resolve(rows);
              }
              requestAnimationFrame(sample);
            } catch (error) { reject(error); }
          };
          requestAnimationFrame(sample);
        });
        // Keep a timeout rejection handled even if the visible gesture fails.
        window.__BMX_LIVE_EFFECT_CAPTURE__.catch(() => {});
        return true;
      })()`);
      await dispatchVisibleButtonClick(session, 'PLAY');
      const rows = await evalPage<Array<LiveEffectRow & { image?: string }>>(
        session, 'window.__BMX_LIVE_EFFECT_CAPTURE__', 35_000, `live ${label} effect playback: ${itemId}`
      );
      if (!rows) throw new Error(`Missing ${label} live observations`);
      await evalPage(session, 'window.__BMX_QA__.stopTransport()');
      for (const [index, row] of rows.entries()) {
        if (row.image) {
          row.framePath = `${directory}/${label}-${index}.png`;
          await Bun.write(row.framePath, Buffer.from(row.image.split(',')[1]!, 'base64'));
          delete row.image;
        }
      }
      passes.push({ label, rows });
    }
    return { passes, configurations };
  } finally {
    await evalPage(session, 'window.__BMX_QA__.stopTransport()').catch(() => null);
  }
}

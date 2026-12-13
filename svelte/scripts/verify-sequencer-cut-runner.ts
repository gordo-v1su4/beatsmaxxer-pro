import {
  dispatchUserGesture,
  evalPage,
  navigateAndReady,
  waitForArmedClips,
  withChrome
} from './cdp.ts';

const QA_URL =
  process.env.QA_URL ?? 'http://127.0.0.1:5174/?qa=1&qaAutoplay=1&qaSequencerArm=1';
const CLIP_WAIT_MS = Number(process.env.CLIP_WAIT_MS ?? 45_000);

await withChrome('verify-sequencer-cut', 9612, async (session) => {
  await navigateAndReady(session, QA_URL);
  await waitForArmedClips(session, CLIP_WAIT_MS);

  for (let attempt = 0; attempt < 3; attempt++) {
    await dispatchUserGesture(session);
    await evalPage(session, `window.__BMX_QA__?.startTransport?.()`, 25_000);
    const playing = await evalPage<boolean>(
      session,
      'window.__BMX_QA__?.snapshot?.()?.playing',
      10_000
    );
    if (playing) break;
    await Bun.sleep(500);
  }
  await evalPage(session, `window.__BMX_QA__?.waitForPlaying?.(20000)`, 25_000);

  // A cold software Vulkan pipeline can take longer than the entire
  // eight-second fixture to compile. The gate still requires a real cut.
  const durationMs = process.env.BMX_CI_SWIFTSHADER === '1' ? 180_000 : 20_000;
  const nudge = (await evalPage(
    session,
    `window.__BMX_QA__?.exerciseQaArmedSequencerCut?.({ durationMs: ${durationMs}, pollMs: 200 })`,
    Math.max(90_000, durationMs + 10_000)
  )) as {
    stepMoved?: boolean;
    pgmMoved?: boolean;
    pgmCutCount?: number;
    before?: { arrangementCutCount?: number; playing?: boolean; pgmModule?: string };
    after?: { arrangementCutCount?: number; playing?: boolean; pgmModule?: string };
    cutLatency?: { count?: number };
  } | null;

  const stepMoved = Boolean(nudge?.stepMoved);
  const pgmMoved = Boolean(nudge?.pgmMoved);
  const pgmCutCount = nudge?.pgmCutCount ?? nudge?.cutLatency?.count ?? 0;
  const cutCount = nudge?.after?.arrangementCutCount ?? nudge?.before?.arrangementCutCount ?? 0;
  const pgmCutObserved = pgmMoved || pgmCutCount > 0;
  const transportDeltaSeconds =
    (nudge as { transportDeltaSeconds?: number } | null)?.transportDeltaSeconds ??
    ((nudge?.after as { transportSeconds?: number } | undefined)?.transportSeconds ?? 0) -
      ((nudge?.before as { transportSeconds?: number } | undefined)?.transportSeconds ?? 0);
  const sequencerActive = stepMoved || transportDeltaSeconds > 0.75;

  const report = {
    passed: cutCount > 0 && sequencerActive && pgmCutObserved,
    stepMoved,
    pgmMoved,
    pgmCutCount,
    cutCount,
    nudge
  };

  session.close();
  if (!report.passed) {
    throw new Error(`Sequencer cut gate failed: ${JSON.stringify(report)}`);
  }
  console.log(
    'verify-sequencer-cut PASSED',
    `cuts=${cutCount}`,
    `stepMoved=${stepMoved}`,
    `pgmMoved=${pgmMoved}`,
    `pgmCutCount=${pgmCutCount}`
  );
});

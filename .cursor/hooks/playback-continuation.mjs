import { execFileSync } from 'node:child_process';

export function continuation(input, openIssues) {
  if (input.status !== 'completed') return {};
  const order = [24, 25, 26, 63, 57];
  const next = order.find(number => openIssues.has(number));
  if (!next) return {};
  return {
    followup_message: `Continue the active Beatsmaxxer playback ticket in its owning thread. The next open ticket is #${next}. Read docs/agents/playback-progression.md and the live issue before acting. The native beatsmaxxer-playback workflow alone launches successors. After legitimate completion, submit only the verified receipt required by that procedure, finish the turn and stop editing. Do not launch a successor or another workflow run. A pending owner listening decision or explicit stop holds progression.`
  };
}

if (import.meta.main) {
  try {
    const input = JSON.parse(await Bun.stdin.text());
    if (input.status !== 'completed') {
      console.log('{}');
    } else {
      const remote = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8', windowsHide: true }).trim();
      if (!/[:/]gordo-v1su4\/beatsmaxxer-pro(?:\.git)?$/.test(remote)) throw new Error('Different repository');
      const states = [24, 25, 26, 63, 57].map(number => {
        const state = execFileSync('gh', ['issue', 'view', String(number), '--repo', 'gordo-v1su4/beatsmaxxer-pro', '--json', 'state'],
          { encoding: 'utf8', windowsHide: true, timeout: 5000 });
        return [number, JSON.parse(state).state];
      });
      console.log(JSON.stringify(continuation(input, new Set(states.filter(([, state]) => state === 'OPEN').map(([number]) => number)))));
    }
  } catch (error) {
    console.error(`Playback continuation could not read its state. ${error.message}`);
    console.log('{}');
  }
}

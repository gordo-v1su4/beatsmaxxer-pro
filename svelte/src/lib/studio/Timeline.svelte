<script lang="ts">
  import { audioEngine } from '$lib/audio';
  import { analysisBeatGrid } from '$lib/stores/triggerLane';
  import { shotPosters } from './shotPosters';
  import { arrangementLoopRegion } from '$lib/stores/arrangement';
  import { transportDisplay } from '$lib/stores/transportDisplay';
  import { viewportZoomFactor, zoomViewportAround, type TimelineViewport } from '$lib/arrangement/timelineScale';
  import { nearest, transitionSpans, type Edit } from './score';
  import { draft, patchCue } from './session';
  import { panWindow } from './wave';
  import SongWave from './SongWave.svelte';

  let { edit, focus, choose, arrangementView }: {
    edit: Edit;
    focus: number;
    choose: (i: number, seek?: boolean) => void;
    arrangementView?: TimelineViewport;
  } = $props();

  const length = $derived($transportDisplay.duration || 1);
  const song = $derived({ durationSeconds: length });
  const loop = $derived($arrangementLoopRegion);
  let framed = $state<TimelineViewport | null>(null);
  let region: HTMLDivElement;
  let pixels = $state(0);
  const view = $derived(arrangementView ?? framed ?? { startSeconds: 0, endSeconds: length });
  const start = $derived(view.startSeconds);
  const end = $derived(view.endSeconds);
  const width = $derived(Math.max(.001, end - start));
  const factor = $derived(viewportZoomFactor(view, song));
  const time = $derived($transportDisplay.time);
  const x = (t: number) => 100 * (t - start) / width;
  const lanes = [
    ['Cuts', 'Pic', '#7edacb'], ['Motion', 'Spd', '#65d9c4'],
    ['Effects', 'FX', '#bc9afa'], ['Transitions', 'Trn', '#f3b870']
  ];
  const posters = $derived($shotPosters);
  const cells = $derived.by(() => {
    const shots = new Map(edit.shots.map(s => [s.slot, s]));
    return edit.cues.flatMap((cue, i) => {
      const until = edit.cues[i + 1]?.at ?? length;
      if (cue.at >= end || until <= start) return [];
      const shot = shots.get(cue.slot);
      const left = Math.max(0, x(cue.at));
      const size = Math.min(100, x(until)) - left;
      return [{
        i, cue, left, size, color: shot?.color ?? lanes[0][2],
        titles: [shot?.name ?? 'S' + cue.slot, cue.motion, cue.look, cue.transition],
        fixed: !!$draft || cue.locked || edit.parts[cue.section].locked || cue.at === edit.parts[cue.section].start
      }];
    });
  });
  const previews = $derived(edit.cues.flatMap((cue, i) =>
    transitionSpans(edit, i).filter(span => span.start < end && span.end > start)
      .map(span => {
        const left = Math.max(0, x(span.start));
        return { i, slot: cue.slot, left, size: Math.min(100, x(span.end)) - left,
          at: span.start, until: span.end, transition: cue.transition };
      })
  ));

  // Loop auditions frame the exact passage. Manually zooming out keeps the
  // loop active so the operator can check where it sits in the full song.
  $effect(() => {
    if (!arrangementView) framed = loop ? { ...loop } : null;
  });
  $effect(() => {
    if (arrangementView || !framed || !$transportDisplay.playing || drag) return;
    if (time < start - .01 || time >= end) {
      const next = panWindow(view, length, time - start - width * .12);
      if (Math.abs(next.startSeconds - start) > .001) framed = next;
    }
  });

  function at(clientX: number) {
    const rect = region.getBoundingClientRect();
    return Math.max(start, Math.min(end, start + (clientX - rect.left) / rect.width * width));
  }
  function zoom(by: number, anchor = time >= start && time < end ? time : (start + end) / 2) {
    const next = zoomViewportAround(view, song, by, anchor);
    framed = next.endSeconds - next.startSeconds >= length - .001 ? null : next;
  }
  function wheel(e: WheelEvent) {
    if (arrangementView) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      zoom(e.deltaY < 0 ? 1.35 : 1 / 1.35, at(e.clientX));
    } else if (framed && (e.deltaX || e.shiftKey)) {
      e.preventDefault();
      framed = panWindow(view, length, (e.deltaX || e.deltaY) * width / region.getBoundingClientRect().width);
    }
  }
  function seek(t: number) {
    if (loop && (t < loop.startSeconds || t >= loop.endSeconds)) arrangementLoopRegion.set(null);
    const index = edit.cues.findLastIndex(c => c.at <= t + 1 / 44100);
    choose(Math.max(index, 0), false);
    audioEngine.seek(t);
  }

  let drag = $state<{ index: number; origin: number; target: number | null } | null>(null);
  function move(e: PointerEvent) {
    if (!drag) return;
    const i = drag.index;
    const t = nearest($analysisBeatGrid, at(e.clientX), edit.beat * .51);
    drag.target = Math.abs(e.clientX - drag.origin) >= 4 && !cells.find(c => c.i === i)?.fixed &&
      t > (edit.cues[i - 1]?.at ?? 0) && t < (edit.cues[i + 1]?.at ?? length)
      ? t : null;
  }
  function release(e: PointerEvent) {
    if (!drag) return;
    move(e);
    const { index, target } = drag;
    drag = null;
    if (target !== null && target !== edit.cues[index].at) {
      patchCue(index, { at: target, reason: 'Hand placed on grid' });
      choose(index, false);
      audioEngine.seek(target);
    } else choose(index);
  }
</script>

<div class="timeline" class:arranged={!!arrangementView} onwheel={wheel}>
  {#if !arrangementView}
    <div class="overview">
      <div class="chapters" role="group" aria-label="Song sections">
        {#each edit.parts as part, i (part.start)}
          <button type="button" title={part.name + ' · ' + part.scene}
            aria-label={'Jump to ' + part.name} aria-pressed={focus >= 0 && edit.cues[focus]?.section === i}
            style:flex-grow={part.end - part.start} onclick={() => seek(part.start)}>
            {part.name}
          </button>
        {/each}
      </div>
      <div class="zoom" role="group" aria-label="Edit timeline zoom">
        {#if loop}<button type="button" onclick={() => framed = {...loop}} title="Frame the active loop">Loop</button>{/if}
        <button type="button" aria-label="Zoom out of edit" disabled={factor <= 1} onclick={() => zoom(1/1.6)}>−</button>
        <button type="button" class="fit" aria-label="Fit song" title="Fit song · Ctrl or ⌘ + scroll to zoom" onclick={() => framed = null}>{factor <= 1 ? 'Fit' : factor.toFixed(1)+'×'}</button>
        <button type="button" aria-label="Zoom into edit" disabled={factor >= 64} onclick={() => zoom(1.6)}>+</button>
      </div>
    </div>
  {/if}
  <div class="scale" aria-hidden="true">
    {#if !arrangementView}<span class="music">Mus</span>{/if}
    {#each lanes as lane (lane[0])}<span title={lane[0]}>{lane[1]}</span>{/each}
  </div>
  <div class="region" bind:this={region} bind:clientWidth={pixels}>
    {#if !arrangementView}<div class="music"><SongWave {start} {end} ruler onseek={seek}/></div>{/if}
    {#each lanes as lane, l (lane[0])}
      <div class="lane" role="group" aria-label={lane[0]}>
        {#each cells as cell (cell.i)}
          {@const {i, cue} = cell}
          {@const title = cell.titles[l]}
          {@const w = pixels * cell.size / 100}
          <button type="button" aria-label={lane[0]+' '+(i+1)+' · '+title}
            class:focus={focus===i} class:fixed={cell.fixed}
            class:empty={l > 0 && ['Normal','Clean','Cut'].includes(title)}
            style:left={cell.left+'%'} style:width={cell.size+'%'}
            style:--c={l === 0 ? cell.color : lane[2]} title={title+' · '+cue.at.toFixed(3)+'s · '+cue.reason}
            onpointerdown={e => {
              if (e.button !== 0 || !e.isPrimary) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag = { index: i, origin: e.clientX, target: null };
            }}
            onpointermove={move} onpointerup={release} onpointercancel={() => drag = null}
            onclick={e => { if (!e.detail) choose(i); }}>
            {#if l === 0 && posters[cue.slot] && w >= 12}
              <img src={posters[cue.slot] ?? ''} alt="" draggable="false"/>
            {/if}
            {#if w >= 26 || cue.locked}
              <span>{cue.locked ? '◆ ' : ''}{l === 0 && w < 78 ? 'S'+cue.slot : w >= 14 + title.length * 6 ? title : ''}</span>
            {/if}
          </button>
        {/each}
        {#if l === 0 || l === 3}
          {#each previews as peek (peek.i+':'+peek.at)}
            {#if l===3 || peek.transition==='Intercut'}
            <i class="pre-roll" class:picture={l === 0} class:jump={peek.transition==='Jump cut'}
              style:left={peek.left+'%'} style:width={peek.size+'%'} aria-hidden="true">
              {#if l === 0 && posters[peek.slot]}
                <img src={posters[peek.slot] ?? ''} alt="" draggable="false"/>
              {/if}
            </i>
            {/if}
          {/each}
        {/if}
      </div>
    {/each}
    {#if time >= start && time <= end}<i class="needle" style:left={x(time)+'%'}></i>{/if}
    {#if drag?.target != null}<i class="needle guide" style:left={x(drag.target)+'%'}></i>{/if}
  </div>
</div>

<style>
  .timeline{--head:14px;--music:70px;--pic:46px;--row:27px;display:grid;grid-template-columns:var(--head) minmax(0,1fr);gap:3px 4px;font:10px var(--font-ui);color:#a6b5bb;min-width:0;user-select:none;padding:4px 0}
  :global(.focus-edit) .timeline{--music:96px;--pic:66px;--row:32px}
  .arranged{--pic:38px;--row:25px;padding-left:calc(var(--arr-gutter-w) + var(--arr-inset) - var(--head) - 6px);padding-right:calc(var(--arr-inset) - 8px)}
  .overview{grid-column:1/-1;display:flex;gap:8px;min-width:0}
  .chapters,.zoom{display:flex;gap:2px;min-width:0}
  .chapters{flex:1}
  button{font:inherit;border:0;outline-offset:-1px;cursor:pointer;color:inherit;white-space:nowrap;text-transform:uppercase;letter-spacing:.05em}
  .overview button{min-width:0;padding:0 4px;height:22px;background:linear-gradient(#1e2225,#171a1d);box-shadow:var(--control-shadow);border:1px solid var(--control-hairline);border-radius:var(--control-radius)}
  .overview button:hover:enabled{color:#d6eae8;background:#222a2d}
  .overview button:disabled{opacity:.42;cursor:default}
  .chapters button{flex-basis:0;overflow:hidden;text-overflow:ellipsis;text-align:left;font-size:9px}
  .chapters button[aria-pressed=true]{color:var(--control-selected-ink);background:var(--control-selected);border-color:transparent;box-shadow:var(--control-selected-shadow)}
  .zoom button{min-width:23px;font:500 11px/1 var(--font-ui);display:inline-flex;align-items:center;justify-content:center}
  .zoom .fit{min-width:46px;font-size:10px}
  .scale,.region{display:grid;grid-auto-rows:var(--row);gap:3px}
  .music{height:var(--music)}
  .scale,.region{grid-template-rows:var(--music) var(--pic)}
  .arranged .scale,.arranged .region{grid-template-rows:var(--pic)}
  .scale span{display:flex;align-items:center;justify-content:center;writing-mode:vertical-rl;transform:rotate(180deg);font-size:9px;letter-spacing:.06em;white-space:nowrap}
  .region{position:relative;overflow:hidden;min-width:0;grid-template-columns:minmax(0,1fr)}
  .lane{position:relative;background:#0b1013;overflow:hidden;border-radius:2px}
  .lane button{position:absolute;inset-block:0;border-right:1px solid rgb(0 0 0 / 50%);border-radius:var(--control-radius);background:color-mix(in srgb,var(--c) 21%,#131a20);color:color-mix(in srgb,var(--c),white 40%);text-align:left;font-size:10px;padding:0;overflow:hidden;touch-action:none;cursor:grab}
  .lane .fixed{cursor:pointer}
  .lane span{display:block;position:relative;overflow:hidden;text-overflow:ellipsis;padding:0 4px;pointer-events:none}
  .lane img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:.57;pointer-events:none}
  .lane img+span{position:absolute;left:2px;top:3px;max-width:calc(100% - 3px);background:#080c10bb;padding:1px 3px;border-radius:2px;color:#e5eaed;font:10px var(--font-mono)}
  .lane .empty{background:#1a2025;color:#8e9ba5}
  .lane .focus::after,.lane button:hover::after{content:'';position:absolute;inset:0;background:rgb(201 225 233 / 9%);border-radius:var(--control-radius);pointer-events:none}
  .lane .focus::after{background:rgb(93 220 197 / 12%);box-shadow:inset 0 -2px 0 #78e5d0a8}
  .lane .focus img,.lane button:hover img{opacity:1}
  .needle{background:#efb66a;opacity:.76;position:absolute;top:calc(var(--music) + 2px);bottom:0;width:1px;pointer-events:none}
  .arranged .needle{top:0}
  .guide{background:#90f1d4;opacity:1}
  .pre-roll{position:absolute;bottom:0;height:4px;background:#f0bb79;pointer-events:none;overflow:hidden}
  .pre-roll.picture{height:100%;background:#203d46;border-bottom:2px solid #f0bb79}
  .pre-roll.jump{border-left:2px solid #13171a;height:6px}
  .pre-roll img{opacity:.9}
</style>

<script lang="ts">
  import { onDestroy } from 'svelte';
  import { audioEngine } from '$lib/audio';
  import { triggerStrip } from './triggerStrip';
  import { transportDisplay } from '$lib/stores/transportDisplay';
  import { analysisBeatGrid } from '$lib/stores/triggerLane';
  import { waveColumns, waveform } from './wave';

  let { start, end, ruler = false, onseek }: {
    start: number;
    end: number;
    ruler?: boolean;
    onseek?: (seconds: number) => void;
  } = $props();

  const span = $derived(Math.max(0.001, end - start));
  const duration = $derived($transportDisplay.duration);
  const time = $derived($transportDisplay.time);
  let canvas = $state<HTMLCanvasElement>();
  let width = $state(0);
  let height = $state(0);
  let scrub = $state<number | null>(null);
  const position = $derived(scrub ?? time);
  const pct = $derived(100 * Math.max(0, Math.min(1, (position - start) / span)));
  let pending = 0;

  function timecode(t: number) {
    return Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  }

  // Coalesce pointer events on high-polling mice. Always commit the release
  // position, even if it falls between two animation frames.
  function seek(t: number, final: boolean) {
    scrub = Math.min(duration, t);
    if (final) {
      if (pending) cancelAnimationFrame(pending);
      if (onseek) onseek(scrub);
      else audioEngine.seek(scrub);
      pending = 0;
      scrub = null;
    } else if (!pending) {
      pending = requestAnimationFrame(() => {
        pending = 0;
        if (scrub !== null) audioEngine.seek(scrub);
      });
    }
  }
  function cancelScrub() {
    cancelAnimationFrame(pending);
    pending = 0;
    scrub = null;
  }
  onDestroy(cancelScrub);

  // Static surface. The playhead and dimmer below move without resampling
  // audio, re-painting the curve or touching the WebGPU program texture.
  $effect(() => {
    const c = canvas;
    if (!c || width < 2 || height < 2) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 16384 / width);
    c.width = Math.round(width * ratio);
    c.height = Math.round(height * ratio);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    const top = ruler ? 18 : 0;
    const mid = top + (height - top) / 2;
    const reach = Math.max(1, mid - top - 4);
    const levels = waveColumns($waveform, start, end, width);
    ctx.fillStyle = 'rgb(155 176 180 / 18%)';
    ctx.fillRect(0, mid, width, 1);
    const path = new Path2D();
    for (let x = 0; x < width; x++) {
      const y = mid - levels[x] * reach;
      if (x === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
      path.lineTo(x + 1, y);
    }
    for (let x = width - 1; x >= 0; x--) {
      const y = mid + levels[x] * reach;
      path.lineTo(x + 1, y);
      path.lineTo(x, y);
    }
    path.closePath();
    const gradient = ctx.createLinearGradient(0, 0, width, 0);
    gradient.addColorStop(0, '#386e67');
    gradient.addColorStop(0.5, '#4c958a');
    gradient.addColorStop(1, '#65b2aa');
    ctx.fillStyle = gradient;
    ctx.fill(path);
    ctx.strokeStyle = 'rgb(237 255 254 / 12%)';
    ctx.lineWidth = 1;
    ctx.stroke(path);

    // Keep time and beat marks off the waveform. Trigger hits have their
    // own three-pixel strip and repeated notes on one pixel draw once.
    if (ruler) {
      ctx.fillStyle = '#0c0e10';
      ctx.fillRect(0, 0, width, top);
      const spacing = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
        .find(n => n * width / span >= 70) ?? 900;
      ctx.font = '500 10px ' + getComputedStyle(c).fontFamily;
      for (let t = Math.ceil(start / spacing) * spacing; t < end; t += spacing) {
        const x = Math.round((t - start) / span * width);
        const label = timecode(t) + (spacing < 1 ? (t % 1).toFixed(2).slice(1) : '');
        ctx.fillStyle = '#9aa9b2';
        if (x + ctx.measureText(label).width + 5 < width) ctx.fillText(label, x + 4, 10);
        ctx.fillStyle = '#6d7e85';
        ctx.fillRect(x, top - 9, 1, 8);
      }
      $analysisBeatGrid.forEach((t, i) => {
        if (t < start || t >= end) return;
        const major = i % 4 === 0;
        ctx.fillStyle = major ? '#778589' : '#3d474c';
        ctx.fillRect(Math.floor((t - start) / span * width), top - (major ? 6 : 4), 1, major ? 5 : 3);
      });
    }
    ctx.fillStyle = $triggerStrip.color;
    const size = $triggerStrip.lane ? 4 : 3;
    let last = -1;
    for (const t of $triggerStrip.times) {
      if (t < start || t >= end) continue;
      const x = Math.floor((t - start) / span * width);
      if (x === last) continue;
      last = x;
      ctx.fillRect(x, height - size, 1, size);
    }
  });
</script>

<div class="song-wave" class:ruler style:--played={pct+'%'}>
  <canvas aria-hidden="true" bind:this={canvas} bind:clientWidth={width} bind:clientHeight={height}></canvas>
  <i class="dim"></i>
  {#if position >= start && position <= end}
    <i class="scan"></i>
    {#if ruler}<i class="tab"></i>{/if}
  {/if}
  <input type="range" aria-label="Seek song" aria-valuetext={timecode(position)}
    title={'Drag to scrub · marks follow '+$triggerStrip.label} min={start} max={end} step="any" value={Math.max(start, Math.min(end, position))}
    disabled={!duration} oninput={e => seek(e.currentTarget.valueAsNumber, false)}
    onchange={e => seek(e.currentTarget.valueAsNumber, true)} onpointercancel={cancelScrub} />
</div>

<style>
  .song-wave{--top:0px;position:relative;height:100%;overflow:hidden;isolation:isolate;border-radius:3px;background:linear-gradient(#12181a,#090d0e 50%,#12181a)}
  .ruler{--top:18px}
  canvas,input{position:absolute;inset:0;width:100%;height:100%;margin:0;padding:0;border:0}
  input{opacity:0;cursor:ew-resize;appearance:none;touch-action:none}
  input::-webkit-slider-thumb{appearance:none;width:1px;height:100%}
  input::-moz-range-thumb{width:1px;height:100%}
  .song-wave:has(input:focus-visible){outline:1px solid #77d6c5;outline-offset:-1px}
  i{position:absolute;pointer-events:none;top:var(--top);bottom:0}
  .dim{left:0;width:100%;background:#0a0e10;opacity:.52;transform:translateX(var(--played))}
  .scan{left:clamp(0px,calc(var(--played) - 1px),100% - 2px);width:2px;background:#6cecd5;mix-blend-mode:color-dodge}
  .tab{top:0;left:clamp(0px,calc(var(--played) - 4.5px),100% - 9px);width:9px;height:12px;border-radius:2px 2px 0 0;background:#efb66a;clip-path:polygon(0 0,100% 0,100% 62%,50% 100%,0 62%)}
</style>

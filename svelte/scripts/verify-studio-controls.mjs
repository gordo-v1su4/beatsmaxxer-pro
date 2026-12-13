// Exercise the desktop controls in a visible Chrome window. No headless fallback.
import assert from 'node:assert/strict';
import { openStudio, foreground } from './visible-redline.mjs';

const { browser, page, load } = await openStudio();
const url = process.env.DEV_URL ?? 'http://localhost:5174/';
const dir = '.artifacts/music-video/qa';
const button = name => page.getByRole('button',{ name, exact:true }).first();
const label = name => page.getByLabel(name,{ exact:true }).first();
const click = name => button(name).click();
const errors = [];
page.on('pageerror',error=>errors.push(error.message));

async function assertMatteControls(view) {
  await click(view);
  await page.waitForTimeout(300);
  await foreground(page);
  const audit = await page.locator('.app-shell').evaluate(shell => {
    const font = getComputedStyle(shell).fontFamily;
    const keys = [...shell.querySelectorAll('button,select,[role="tab"]')].filter(k=>k.offsetWidth && k.offsetHeight);
    const issues = [];
    for (const k of keys) {
      const s = getComputedStyle(k);
      const key = k.getAttribute('aria-label') || k.title || k.innerText.slice(0,36);
      if (font !== s.fontFamily) issues.push([key,'font',s.fontFamily]);
      if (k.matches(':disabled')) continue;
      if (k.matches('[aria-pressed=true],[aria-selected=true],[data-active=true],.active,.is-active')) {
        for (const side of ['Top','Bottom','Left','Right']) {
          const color = s['border'+side+'Color'];
          if (parseFloat(s['border'+side+'Width'])>0 && color.startsWith('rgb(')) issues.push([key,side,color]);
        }
      }
    }
    return { count:keys.length, issues };
  });
  assert(audit.count > 12);
  assert.deepEqual(audit.issues,[],view+' '+JSON.stringify(audit.issues));
  console.log(view,audit.count,'controls checked');
}

async function checkOrder(view, initial) {
  await assertMatteControls(view);
  const order = label('Clip order');
  const rand = page.locator('[data-bmx-pgm-rail] .rail-key.random');
  await order.selectOption(initial);
  await rand.click();
  assert.equal(await order.inputValue(),'random');
  assert.equal(await rand.getAttribute('aria-pressed'),'true');
  const box = await rand.evaluate(e=>{
    const range = new Range();
    range.selectNodeContents(e);
    const t = range.getBoundingClientRect(), b = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return {dx:t.x+t.width/2-b.x-b.width/2,dy:t.y+t.height/2-b.y-b.height/2,
      border:parseFloat(s.borderTopWidth), color:s.backgroundColor};
  });
  assert(Math.abs(box.dx)<1 && Math.abs(box.dy)<1 && !box.border && box.color!=='rgba(0, 0, 0, 0)',JSON.stringify(box));
  await rand.click();
  assert.equal(await order.inputValue(),'hold');
  assert.equal(await rand.getAttribute('aria-pressed'),'false');
}

async function checkRamps() {
  const sizes = [[1140,760],[1440,900],[1920,1080]];
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(350);
    const shapes = page.locator('.shape-bank button');
    const count = await shapes.count();
    assert(count>=16);
    for (let i=0;i<count;i++) {
      await shapes.nth(i).click();
      assert.equal(await shapes.nth(i).getAttribute('aria-pressed'),'true',await shapes.nth(i).innerText());
      assert.equal(await page.locator('.shape-bank button[aria-pressed=true]').count(),1);
    }
    await label('Ramp shape COSINE').click();
    const clipped = await page.locator('.shape-bank').evaluate(e=>
      e.scrollWidth>e.clientWidth+1 || [...e.children].some(k=>k.scrollWidth>k.clientWidth+1));
    assert(!clipped,'Ramp names clipped at '+width);
    await page.locator('.timing-panel').screenshot({path:dir+'/timing-controls-'+width+'.png'});
    console.log(width,count,'ramp choices');
  }
  const cosine = label('Ramp shape COSINE');
  const h = page.locator('.curve-canvas g[role=button]').nth(1);
  const r = await h.boundingBox();
  await page.mouse.move(r.x+r.width/2,r.y+r.height/2);
  await page.mouse.down();
  await page.mouse.move(r.x+r.width/2+60,r.y+r.height/2+20,{steps:4});
  await page.mouse.up();
  await page.locator('.shape-bank button[aria-pressed=true]').waitFor({state:'detached'});
  await page.keyboard.press('ControlOrMeta+z');
  await page.locator('.shape-bank button[aria-pressed=true]').waitFor();
  assert.equal(await cosine.getAttribute('aria-pressed'),'true');
}

async function checkPausedMonitor() {
  // A fresh monitor used to stay black after Perform until the next song tick.
  // Read the composited pixels inside the picture, away from the PGM tag.
  await click('PERFORM');
  await button('PLAY').waitFor();
  await click('ARRANGE');
  const screen = page.locator('.am-screen');
  await screen.waitFor();
  await page.waitForTimeout(300);
  const shot = await screen.screenshot({path:dir+'/paused-arrange.png'});
  const range = await page.evaluate(async bytes=>{
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:'image/png'}));
    const ctx = new OffscreenCanvas(32,18).getContext('2d');
    ctx.drawImage(image,0,0,32,18);
    image.close();
    const values = ctx.getImageData(4,6,24,10).data.filter((_,i)=>i%4!==3);
    return Math.max(...values)-Math.min(...values);
  },Array.from(shot));
  assert(range>24,'Arrange opened on a blank program picture while stopped');
  assert(await button('PLAY').isVisible());
  console.log('Stopped program visible in Arrange · RGB range',range);
}

async function checkSentinel() {
  const panel = page.locator('#sentinel-panel');
  await click('Sentinel');
  const first = label('MIDI input 1 source');
  await first.waitFor();
  assert(await panel.getByText(/OSC output requires the desktop app/).isVisible());
  const choices = await first.locator('option').evaluateAll(items=>items.map(e=>e.value).filter(Boolean));
  assert(choices.length >= 3);
  const original = await first.inputValue();
  const swap = choices.find(x=>x!==original);
  await first.selectOption(swap);
  await page.keyboard.press('Escape');
  assert(!await panel.isVisible());
  assert(await button('Sentinel').evaluate(e=>document.activeElement===e));
  await click('PERFORM');
  await click('Sentinel');
  await first.waitFor();
  assert.equal(await first.inputValue(),swap);
  await panel.getByRole('button',{name:/Auto-map/i}).click();
  assert.equal(await first.inputValue(),original);
  await page.screenshot({path:dir+'/sentinel-routes.jpg',type:'jpeg',quality:94});
  await click('Close Sentinel');
}

try {
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.getByRole('region',{name:'Beatsmaxxer Pro, loading'}).waitFor({state:'hidden'});
  await click('TIMING');
  await label('Timing trigger source').selectOption('pgm');
  await checkOrder('TIMING','hold');
  await checkOrder('PERFORM','linear');
  await assertMatteControls('ARRANGE');
  await click('TIMING');
  await checkRamps();
  await page.setViewportSize({width:1140,height:575});
  await load();
  await checkSentinel();
  await checkPausedMonitor();
  await foreground(page);
  assert.deepEqual(errors,[]);
  console.log('PASS · centered RAND, clip order, matte controls, ramp choice and undo, Sentinel persistence');
} catch (error) {
  await page.screenshot({path:dir+'/control-error.jpg',type:'jpeg',quality:94});
  throw error;
} finally {
  await browser.close();
}

// Run against the built static site with a fresh, foreground Chrome profile.
// Local prepared media required. No Vite source imports or engine overrides.
import {openStudio,foreground} from './visible-redline.mjs';
import assert from 'node:assert/strict';

const url=process.env.DEV_URL;
assert(url,'Set DEV_URL to the local web preview.');
const {browser,page}=await openStudio();
const clip='.artifacts/music-video/prepared/09-Eyes.mp4';
const errors=[],models=[],wasm=[];
const button=name=>page.getByRole('button',{name,exact:typeof name==='string'}).first();
const label=name=>page.getByLabel(name,{exact:true}).first();
const click=name=>button(name).click();
page.on('pageerror',error=>errors.push(error.message));
page.on('console',m=>{if(/validation error|device lost|uncaptured error/i.test(m.text()))errors.push(m.text().slice(0,180))});
page.on('request',r=>{
  const at=new URL(r.url());
  if(at.hostname==='huggingface.co'&&at.pathname.endsWith('.onnx'))models.push(at.pathname.split('/')[2]);
  if(at.pathname.endsWith('.wasm')&&at.pathname.includes('ort-wasm'))wasm.push(at.pathname);
  if(r.method()==='POST')errors.push('Unexpected upload during local preparation');
});
async function openClip(){
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await button('WORKFLOW').waitFor();
  await page.getByRole('region',{name:'Beatsmaxxer Pro, loading'}).waitFor({state:'hidden'});
  await foreground(page);
  const [picker]=await Promise.all([page.waitForEvent('filechooser'),click(/^CLIPS\b/i)]);
  await picker.setFiles(clip);
  await button(/^CLIPS\s*1\//i).waitFor();
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.innerText.trim()==='PLAY'&&!b.disabled),null,{timeout:60000});
  await label('Add output effect').selectOption('titanium');
  await label('TITANIUM Response').press('Home');
  await label('TITANIUM amount').press('End');
  await label('TITANIUM mix').press('End');
}
const pass=page.locator('.output-fx .pass').first();
const region=label('TITANIUM area');
async function ready(kind){
  await page.waitForFunction(()=>{
    const el=document.querySelector('.output-fx .pass');
    return el?.innerText.includes('1/1 ready')||el?.classList.contains('error');
  },null,{timeout:90000});
  const message=await pass.innerText();
  console.log(message);
  assert(message.includes('1/1 ready'),kind+' '+message);
  return message;
}

try {
  await openClip();
  const clean=await page.evaluate(()=>performance.getEntriesByType('resource')
    .filter(r=>/ort-wasm|\.onnx/.test(r.name)).length);
  assert.equal(clean,0);
  assert.equal(models.length,0);
  assert.equal(wasm.length,0);
  await region.selectOption('person');
  await button('Prepare person for S0').waitFor();
  assert.deepEqual(models,[]);
  assert.deepEqual(wasm,[]);
  await click('Prepare person for S0');
  await ready('person');
  await region.selectOption('near');
  await button('Prepare depth for S0').waitFor();
  await click('Prepare depth for S0');
  await ready('depth');
  assert.deepEqual(models,['modnet','depth-anything-v2-small']);
  assert(wasm.length);
  const before=wasm.length;
  await openClip();
  for(const key of ['background','far']){
    await region.selectOption(key);
    assert.match(await ready(key),/Restored/);
  }
  assert.equal(models.length,2);
  assert.equal(wasm.length,before);
  await page.screenshot({path:'.artifacts/music-video/qa/production-maps.jpg',type:'jpeg',quality:94});
  await foreground(page);
  assert.deepEqual(errors,[]);
  console.log('PASS · explicit preparation, no upload, cold and cached production paths');
} catch(error) {
  await page.screenshot({path:'.artifacts/music-video/qa/production-error.jpg',type:'jpeg',quality:94});
  console.error(errors);
  throw error;
} finally { await browser.close(); }

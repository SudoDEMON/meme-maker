'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');
const { fixture, brightBounds } = require('./helpers.cjs');

async function fill(page, selector, value) {
  await page.$eval(selector, (el, text) => {
    el.value=text;
    el.dispatchEvent(new Event('input',{bubbles:true}));
  },value);
}

async function libraryFixture(t, count = 2) {
  const f = await fixture();
  t.after(() => f.close());
  const browser = await puppeteer.launch({headless:true,args:['--no-sandbox']});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(f.url);
  for (const name of ['A.mp4','B.mp4','C.mp4'].slice(0,count)) {
    const input = path.join(f.root,name);
    fs.copyFileSync(f.input,input);
    await fill(page,'#sourceInput',input);
    await page.click('#addSourceForm button');
  }
  await page.waitForFunction(() => [...document.querySelectorAll('.asset-select small')].every(el => el.textContent.includes('1280')));
  return {f,page};
}
const assetControl = (name, control = 'input') => `.asset-card:has(strong[title="${name}"]) ${control}`;
const selectedNames = page => page.$$eval('.asset-select input:checked', els => els.map(el => el.nextElementSibling.querySelector('strong').textContent));
const integrationOptions = {skip:process.platform === 'win32' ? 'Integration fixtures require Unix-native Node.' : false};
const combinedNames = page => page.$$eval('.source-summary li', els => els.map(el => el.textContent));

test('editor source agrees across Edit, radio, dropdown and section switches', integrationOptions, async t => {
  const {page} = await libraryFixture(t);
  const assertEditor = async name => {
    assert.equal(await page.$eval('#editorSource', el => el.selectedOptions[0].textContent), name);
    assert.deepEqual(await selectedNames(page), [name]);
    assert.deepEqual(await page.$$eval('.asset-card.selected strong', els => els.map(el => el.textContent)), [name]);
  };
  assert.deepEqual(await selectedNames(page), ['B.mp4']);
  await page.click(assetControl('A.mp4', '[data-edit]'));
  await assertEditor('A.mp4');
  await page.click(assetControl('B.mp4'));
  await assertEditor('B.mp4');
  const a = await page.$eval(assetControl('A.mp4'), el => el.value);
  const b = await page.$eval(assetControl('B.mp4'), el => el.value);
  await page.select('#editorSource', a);
  await assertEditor('A.mp4');
  assert.equal(await page.$eval('#editorSource', el => el === document.activeElement), true);
  await page.click('nav [data-section="tools"]');
  assert.deepEqual(await selectedNames(page), ['B.mp4']);
  await page.click('[data-operation="combine"]');
  await page.click(assetControl('A.mp4'));
  await page.click('[aria-label="Move A.mp4 earlier"]');
  assert.deepEqual(await combinedNames(page), ['A.mp4','B.mp4']);
  await page.click('nav [data-section="editor"]');
  await assertEditor('A.mp4');
  await page.select('#editorSource', b);
  await assertEditor('B.mp4');
  await page.reload();
  await page.waitForSelector('#editorSource');
  await assertEditor('B.mp4');
  await page.click('nav [data-section="tools"]');
  assert.deepEqual(await combinedNames(page), ['A.mp4','B.mp4']);
});

test('library keyboard focus survives consecutive selection and reordering at boundaries', integrationOptions, async t => {
  const {page} = await libraryFixture(t,3);
  const assertFocus = async selector => assert.equal(await page.$eval(selector, el => el === document.activeElement), true, `focus: ${selector}`);
  await page.click('[data-operation="combine"]');
  await page.focus(assetControl('A.mp4'));
  for (const expected of [['C.mp4','A.mp4'],['C.mp4'],['C.mp4','A.mp4']]) {
    await page.keyboard.press('Space');
    await assertFocus(assetControl('A.mp4'));
    assert.deepEqual(await combinedNames(page), expected);
  }
  await page.focus(assetControl('B.mp4'));
  await page.keyboard.press('Space');
  await assertFocus(assetControl('B.mp4'));
  await page.focus('[aria-label="Move B.mp4 earlier"]');
  for (const [key, order, direction] of [
    ['Enter',['C.mp4','B.mp4','A.mp4'],'earlier'],
    ['Enter',['B.mp4','C.mp4','A.mp4'],'later'],
    ['Space',['C.mp4','B.mp4','A.mp4'],'later'],
    ['Space',['C.mp4','A.mp4','B.mp4'],'earlier'],
    ['Enter',['C.mp4','B.mp4','A.mp4'],'earlier']
  ]) {
    await page.keyboard.press(key);
    assert.deepEqual(await combinedNames(page), order);
    await assertFocus(`[aria-label="Move B.mp4 ${direction}"]`);
  }
  await page.click(assetControl('A.mp4','[data-edit]'));
  await assertFocus(assetControl('A.mp4','[data-edit]'));
  await page.focus(assetControl('B.mp4'));
  await page.keyboard.press('Space');
  await assertFocus(assetControl('B.mp4'));
  await page.keyboard.press('ArrowLeft');
  await assertFocus(assetControl('A.mp4'));
  assert.deepEqual(await selectedNames(page), ['A.mp4']);
  await page.keyboard.press('ArrowRight');
  await assertFocus(assetControl('B.mp4'));
  assert.deepEqual(await selectedNames(page), ['B.mp4']);
  await page.focus(assetControl('B.mp4','[data-remove]'));
  await page.keyboard.press('Enter');
  await assertFocus(assetControl('C.mp4','[data-remove]'));
  await page.keyboard.press('Enter');
  await assertFocus(assetControl('A.mp4','[data-remove]'));
  await page.keyboard.press('Enter');
  await assertFocus('#sourceInput');
});

test('populated caption controls remain readable at mobile, tablet and desktop widths', integrationOptions, async t => {
  const {page} = await libraryFixture(t);
  await page.click(assetControl('A.mp4','[data-edit]'));
  await page.waitForFunction(() => document.querySelector('#previewStatus').textContent === 'Preview ready.');
  await fill(page,'[name="topText"]','100% READY');
  await fill(page,'[name="bottomText"]','Literal punctuation: [yes]!');
  for (const width of [320,390,768,1440]) {
    await page.setViewport({width,height:900});
    await fill(page,'[name="fontSize"]','1000');
    const layout = await page.evaluate(() => {
      const input = document.querySelector('[name="fontSize"]');
      const font = document.querySelector('[name="fontFamily"]');
      const metrics = el => {
        const css = getComputedStyle(el);
        const canvas = document.createElement('canvas').getContext('2d');
        canvas.font = css.font;
        const value = el.value;
        const text = el.tagName === 'SELECT' ? el.selectedOptions[0].textContent : value;
        const rect = el.getBoundingClientRect();
        return {value,width:rect.width,available:el.clientWidth-parseFloat(css.paddingLeft)-parseFloat(css.paddingRight)-20,
          needed:canvas.measureText(text).width,left:rect.left,right:rect.right};
      };
      return {overflow:document.documentElement.scrollWidth > innerWidth,size:metrics(input),font:metrics(font)};
    });
    assert.equal(layout.overflow, false, `${width}px: page overflow`);
    assert.equal(layout.size.value, '1000');
    for (const control of [layout.size,layout.font]) {
      assert.ok(control.width >= 80 && control.available >= control.needed, `${width}px: unreadable control ${JSON.stringify(control)}`);
      assert.ok(control.left >= 0 && control.right <= width);
    }
    if (process.env.MM_TEST_EVIDENCE_DIR) {
      fs.mkdirSync(process.env.MM_TEST_EVIDENCE_DIR,{recursive:true});
      await page.$eval('.editor-controls', el => el.scrollIntoView({block:'center'}));
      await page.screenshot({path:path.join(process.env.MM_TEST_EVIDENCE_DIR,`caption-controls-${width}.png`)});
      await fill(page,'[name="fontSize"]','50');
      await page.screenshot({path:path.join(process.env.MM_TEST_EVIDENCE_DIR,`editor-${width}.png`),fullPage:true});
    }
  }
});

test('plain HTTP supports links, uploads, completed outputs, and restored library IDs', {skip:process.platform === 'win32' ? 'Integration fixtures require Unix-native Node.' : false}, async t => {
  const f=await fixture();
  t.after(()=>f.close());
  const browser=await puppeteer.launch({headless:true,args:['--no-sandbox','--no-proxy-server','--host-resolver-rules=MAP meme-maker.test 127.0.0.1']});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.goto(f.url.replace('127.0.0.1','meme-maker.test'));
  await page.waitForSelector('#mediaForm');
  assert.equal(await page.evaluate(()=>isSecureContext),false);
  assert.equal(await page.evaluate(()=>typeof crypto.randomUUID),'undefined');

  await fill(page,'#sourceInput','https://example.test/remote.mp4');
  await page.click('#addSourceForm button');
  await page.waitForFunction(()=>document.querySelector('.asset-select strong')?.textContent==='Remote fixture');
  await (await page.$('#mediaUpload')).uploadFile(f.input);
  await page.waitForFunction(()=>document.querySelector('#libraryStatus').textContent==='Added input.mp4');
  await fill(page,'#mediaForm [name="output"]','http-output');
  await page.click('#mediaForm [data-run]');
  await page.waitForFunction(()=>document.querySelector('#resultTitle').textContent==='Ready to save');
  await page.waitForFunction(()=>document.querySelectorAll('.asset-card').length===3);
  await page.waitForSelector('#savedOutputs li[data-path="videos/http-output.mp4"]');
  await page.click('nav [data-section="media"]');
  await page.waitForSelector('#savedOutputs li[data-path="videos/http-output.mp4"]', { visible: true });
  const ids=await page.$$eval('.asset-card',els=>els.map(el=>el.dataset.asset));
  assert.equal(new Set(ids).size,3);
  assert.ok(ids.every(Boolean));
  // Restoring Media with a populated library and a completed job only reads metadata.
  const requests = [];
  page.on('request', req => requests.push(new URL(req.url()).pathname));
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('#mediaPanel', { visible: true });
  assert.deepEqual(requests.filter(url => url.startsWith('/files/') || url === '/api/source-info'), []);
  await page.click('nav [data-section="tools"]');
  await page.waitForSelector('#mediaForm', { visible: true });
  await page.click('#resultPreview button');
  await page.waitForSelector('#resultPreview video');
  assert.equal(await page.$eval('#downloadLink', el => el.pathname), '/download/videos/http-output.mp4');
  assert.deepEqual(await page.$$eval('.asset-card',els=>els.map(el=>el.dataset.asset)),ids);
  await fill(page,'#sourceInput',f.input);
  await page.click('#addSourceForm button');
  const restoredIds=await page.$$eval('.asset-card',els=>els.map(el=>el.dataset.asset));
  assert.equal(restoredIds.length,4);
  assert.equal(new Set(restoredIds).size,4);
  assert.deepEqual(errors,[]);
});

test('tools and editor browser workflows', {skip:process.platform === 'win32' ? 'Integration fixtures require Unix-native Node.' : false}, async t => {
  const f=await fixture();
  t.after(()=>f.close());
  const browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.setViewport({width:1280,height:900});
  await page.goto(f.url);
  await page.waitForSelector('#mediaForm');

  await t.test('duration inspection never overwrites a trim or steals field focus',async()=>{
    await page.evaluate(()=>{
      const original=window.fetch;
      window.fetch=async(url,opts)=>{
        const response=await original(url,opts);
        if(url==='/api/source-info') {
          await new Promise(resolve=>{window.releaseMetadata=resolve;});
        }
        return response;
      };
      window.restoreFetch=()=>{window.fetch=original;};
    });
    await fill(page,'#sourceInput',f.input);
    await page.click('#addSourceForm button');
    await page.waitForFunction(()=>typeof window.releaseMetadata==='function');
    await page.click('.trim-settings summary');
    await fill(page,'#mediaForm [name="end"]','0:00.25');
    await page.focus('#mediaForm [name="end"]');
    await page.evaluate(()=>{window.releaseMetadata();window.restoreFetch();});
    await page.waitForFunction(()=>document.querySelector('.asset-select small').textContent.includes('1280'));
    assert.equal(await page.$eval('#mediaForm [name="end"]',el=>el.value),'0:00.25');
    assert.equal(await page.evaluate(()=>document.activeElement.name),'end');
  });
  await t.test('captions, crop, and export settings survive navigation and refresh',async()=>{
    await page.click('nav [data-section="editor"]');
    await page.waitForFunction(()=>document.querySelector('#previewStatus')?.textContent==='Preview ready.');
    assert.ok(await page.$eval('#editorCanvas',el=>el.getBoundingClientRect().top<600));
    await fill(page,'#editorForm [name="topText"]','KEEP THIS CAPTION');
    await fill(page,'#editorForm [name="width"]','640');
    await page.focus('[data-crop="e"]');
    await page.keyboard.press('ArrowLeft');
    const crop=await page.$eval('#cropSummary',el=>el.textContent);
    await page.click('nav [data-section="tools"]');
    assert.equal(await page.$eval('#mediaForm [name="end"]',el=>el.value),'0:00.25');
    await page.click('nav [data-section="editor"]');
    await page.waitForFunction(()=>document.querySelector('#previewStatus')?.textContent==='Preview ready.');
    assert.equal(await page.$eval('[name="topText"]',el=>el.value),'KEEP THIS CAPTION');
    assert.equal(await page.$eval('[name="width"]',el=>el.value),'640');
    assert.equal(await page.$eval('#cropSummary',el=>el.textContent),crop);
    await page.reload();
    await page.waitForFunction(()=>document.querySelector('#previewStatus')?.textContent==='Preview ready.');
    assert.equal(await page.$eval('[name="topText"]',el=>el.value),'KEEP THIS CAPTION');
    assert.equal(await page.$eval('#cropSummary',el=>el.textContent),crop);
  });
  await t.test('completed output opens in the editor without another upload',async()=>{
    let uploads=0;
    const count=request=>{if(request.url().includes('/api/uploads'))uploads++;};
    page.on('request',count);
    await fill(page,'#editorForm [name="output"]','browser-caption');
    await page.click('#editorForm [data-run]');
    await page.waitForFunction(()=>document.querySelector('#resultTitle').textContent==='Ready to save');
    assert.equal(await page.$eval('#jobDetails',el=>el.open),false);
    assert.ok(await page.$('#resultPreview video'));
    const bounds=brightBounds(path.join(f.root,'videos/browser-caption.mp4'),640);
    assert.ok(Math.abs((bounds.minX+bounds.maxX)/2-320)<8, `Classic caption should stay centered: ${JSON.stringify(bounds)}`);
    await page.click('#editOutputButton');
    await page.waitForFunction(()=>document.querySelector('#editorSource').selectedOptions[0].textContent==='browser-caption.mp4' && document.querySelector('#previewStatus').textContent==='Preview ready.');
    assert.equal(uploads,0);
    await page.waitForFunction(()=>!document.querySelector('[data-editor-action="play"]').disabled);
    await page.click('[data-editor-action="play"]');
    await page.waitForFunction(()=>document.querySelector('#editorVideo').currentTime>0);
    await page.click('[data-editor-action="play"]');
    page.off('request',count);
  });
  await t.test('combine uses multiple uploaded files in the chosen order',async()=>{
    await page.click('nav [data-section="tools"]');
    await page.click('[data-operation="combine"]');
    const second=path.join(f.root,'second.mp4');
    fs.copyFileSync(f.input,second);
    await (await page.$('#mediaUpload')).uploadFile(second);
    await page.waitForFunction(()=>document.querySelector('#libraryStatus').textContent==='Added second.mp4');
    const selectedBefore=await page.$$eval('.source-summary li',els=>els.map(el=>el.textContent));
    assert.deepEqual(selectedBefore,['input.mp4','second.mp4']);
    await page.click('[aria-label="Move second.mp4 earlier"]');
    assert.deepEqual(await page.$$eval('.source-summary li',els=>els.map(el=>el.textContent)),['second.mp4','input.mp4']);
    await fill(page,'#mediaForm [name="output"]','browser-combined');
    await page.click('#mediaForm [data-run]');
    await page.waitForFunction(()=>document.querySelector('#resultTitle').textContent==='Ready to save' && document.querySelector('#jobMessage').textContent==='browser-combined.mp4');
  });
  await t.test('extract and replace audio use the shared media library',async()=>{
    await page.click('[data-operation="extract"]');
    await fill(page,'#mediaForm [name="output"]','browser-audio');
    await page.click('#mediaForm [data-run]');
    await page.waitForFunction(()=>document.querySelector('#resultTitle').textContent==='Ready to save' && document.querySelector('#jobMessage').textContent==='browser-audio.mp3');
    assert.ok(await page.$('#resultPreview audio'));
    await page.click('[data-operation="audio"]');
    await page.click('.asset-card:first-child .asset-select strong');
    assert.equal(await page.$eval('.source-summary strong',el=>el.textContent),'input.mp4');
    const audioId=await page.$eval('#mediaForm [name="audioId"]',el=>[...el.options].find(option=>option.textContent==='browser-audio.mp3').value);
    await page.select('#mediaForm [name="audioId"]',audioId);
    await fill(page,'#mediaForm [name="output"]','browser-new-audio');
    await page.click('#mediaForm [data-run]');
    await page.waitForFunction(()=>document.querySelector('#resultTitle').textContent==='Ready to save' && document.querySelector('#jobMessage').textContent==='browser-new-audio.mp4');
    assert.ok(await page.$('#resultPreview video'));
  });
  await t.test('an obsolete remote frame cannot replace the latest scrub position',async()=>{
    await page.click('[data-operation="convert"]');
    await fill(page,'#sourceInput','https://example.test/remote.mp4');
    await page.click('#addSourceForm button');
    await page.waitForFunction(()=>[...document.querySelectorAll('.asset-select strong')].some(el=>el.textContent==='Remote fixture'));
    // Open the remote asset directly, preserving the prior editor draft until this choice.
    await page.click('.asset-card:last-child [data-edit]');
    await page.waitForFunction(()=>document.querySelector('#previewStatus').textContent.includes('Frame preview ready'));
    await page.evaluate(()=>{
      const original=window.fetch;
      window.fetch=async(url,opts)=>{
        const response=await original(url,opts);
        if(url==='/api/preview-frame') {
          const time=Number(JSON.parse(opts.body).time);
          // Buffer the response before abort, mimicking a response already delivered.
          const buffered=new Response(await response.text(),{status:response.status,headers:response.headers});
          if(time<.3) await new Promise(resolve=>{window.releaseOldFrame=resolve;});
          else window.newFrameReceived=true;
          return buffered;
        }
        return response;
      };
      window.restoreFetch=()=>{window.fetch=original;};
    });
    await fill(page,'#previewTime','2');
    await page.waitForFunction(()=>typeof window.releaseOldFrame==='function');
    await fill(page,'#previewTime','7');
    await page.waitForFunction(()=>window.newFrameReceived && document.querySelector('#previewStatus').textContent.includes('Frame preview ready'));
    const latestImage=await page.$eval('#editorPreview',el=>el.src);
    await page.evaluate(async()=>{
      window.releaseOldFrame();window.restoreFetch();
      // Wait for queued promise continuations, without timing the network.
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    });
    assert.equal(await page.$eval('#previewTime',el=>el.value),'7');
    assert.equal(await page.$eval('#editorPreview',el=>el.src),latestImage);
  });
  await t.test('a disconnected event stream keeps Run locked and the real job cancellable',async()=>{
    fs.writeFileSync(path.join(f.root,'mememaker.sh'),"#!/usr/bin/env bash\ntrap 'exit 143' TERM INT\nsleep 30\n");
    await page.evaluate(()=>{
      window.originalEvents=window.EventSource;
      window.EventSource=class extends window.EventSource {
        constructor(...args) { super(...args); window.activeStream=this; }
      };
    });
    await page.click('#editorForm [data-run]');
    await page.waitForFunction(()=>window.activeStream && document.querySelector('#resultTitle').textContent==='Processing…');
    await page.evaluate(()=>window.activeStream.dispatchEvent(new Event('error')));
    assert.equal(await page.$eval('#resultTitle',el=>el.textContent),'Reconnecting…');
    assert.equal(await page.$eval('#editorForm [data-run]',el=>el.disabled),true);
    assert.equal(await page.$eval('#cancelButton',el=>el.hidden),false);
    await page.click('#cancelButton');
    await page.waitForFunction(()=>document.querySelector('#resultTitle').textContent==='Cancelled');
    assert.equal(await page.$eval('#editorForm [data-run]',el=>el.disabled),false);
    await page.evaluate(()=>{window.EventSource=window.originalEvents;});
  });
  await t.test('mobile layout stays within the viewport',async()=>{
    await page.setViewport({width:390,height:844});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    assert.deepEqual(errors,[]);
  });
});

test('media selection survives clicks, keyboard input, and refresh', {skip:process.platform === 'win32' ? 'Integration fixtures require Unix-native Node.' : false}, async t => {
  const f=await fixture();
  t.after(()=>f.close());
  const browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const second=path.join(f.root,'second.mp4');
  fs.copyFileSync(f.input,second);
  await page.goto(f.url);
  await page.waitForSelector('#mediaForm');
  for(const source of [f.input,second]) {
    await fill(page,'#sourceInput',source);
    await page.click('#addSourceForm button');
  }
  await page.click('[data-operation="audio"]');
  const selected=()=>page.$$eval('.asset-select input:checked',els=>els.map(el=>el.nextElementSibling.querySelector('strong').textContent));
  assert.deepEqual(await selected(),['second.mp4']);

  await page.click('.asset-card:first-child input');
  assert.deepEqual(await selected(),['input.mp4']);
  assert.equal(await page.$eval('.source-summary strong',el=>el.textContent),'input.mp4');
  await page.click('.asset-card:last-child .asset-select strong');
  assert.deepEqual(await selected(),['second.mp4']);
  assert.equal(await page.$eval('.source-summary strong',el=>el.textContent),'second.mp4');

  await page.focus('.asset-card:first-child input');
  await page.keyboard.press('Space');
  assert.deepEqual(await selected(),['input.mp4']);
  await page.reload();
  await page.waitForSelector('#mediaForm');
  assert.deepEqual(await selected(),['input.mp4']);
  assert.equal(await page.$eval('.source-summary strong',el=>el.textContent),'input.mp4');

  await page.click('[data-operation="combine"]');
  await page.click('.asset-card:last-child .asset-select strong');
  assert.deepEqual(await selected(),['input.mp4','second.mp4']);
  assert.deepEqual(await page.$$eval('.source-summary li',els=>els.map(el=>el.textContent)),['input.mp4','second.mp4']);
  await page.click('.asset-card:first-child input');
  assert.deepEqual(await selected(),['second.mp4']);
  assert.deepEqual(await page.$$eval('.source-summary li',els=>els.map(el=>el.textContent)),['second.mp4']);
});

test('job timing shows elapsed time, estimates and steps through refresh and completion', {skip:process.platform === 'win32' ? 'Integration fixtures require Unix-native Node.' : false}, async t => {
  const f=await fixture();
  t.after(()=>f.close());
  const browser=await puppeteer.launch({headless:true,args:['--no-sandbox']});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  await page.evaluateOnNewDocument(input=>{
    window.testNow=Date.parse('2026-09-15T12:02:05Z');
    Date.now=()=>window.testNow;
    window.testProgress={ remainingSeconds:45, percent:25, updatedAt:new Date(window.testNow).toISOString(), steps:[
      {id:'download',label:'Download media',status:'complete'},
      {id:'encode',label:'Convert to WEBM',status:'running'}
    ] };
    window.testJob={id:'timing-test',status:'running',startedAt:'2026-09-15T12:00:00Z',progress:window.testProgress,outputPath:input,fileUrl:'/files/input.mp4',downloadUrl:'/download/input.mp4'};
    const originalFetch=window.fetch;
    window.fetch=(url,options)=>{
      if(url==='/api/jobs' || url==='/api/jobs/timing-test') return Promise.resolve(new Response(JSON.stringify(window.testJob),{status:options?.method==='POST'?201:200,headers:{'content-type':'application/json'}}));
      return originalFetch(url,options);
    };
    window.EventSource=class extends EventTarget {
      constructor() { super(); window.testStream=this; }
      set onerror(handler) { this.addEventListener('error',handler); }
      close() {}
    };
  },f.input);
  await page.goto(f.url);
  await page.waitForSelector('#mediaForm');
  assert.equal(await page.$eval('#jobTiming',el=>el.hidden),true);
  await fill(page,'#sourceInput',f.input);
  await page.click('#addSourceForm button');
  await page.click('#mediaForm [data-run]');
  await page.waitForFunction(()=>window.testStream && document.querySelector('#jobElapsed').textContent==='2:05');
  assert.equal(await page.$eval('#jobEstimate',el=>el.textContent),'About 0:45');
  assert.deepEqual(await page.$$eval('#jobSteps li',els=>els.map(el=>el.dataset.status)),['complete','running']);
  await page.evaluate(()=>{window.testNow+=2000;});
  await page.waitForFunction(()=>document.querySelector('#jobElapsed').textContent==='2:07');
  await page.evaluate(()=>window.testStream.dispatchEvent(new Event('error')));
  assert.equal(await page.$eval('#jobEstimate',el=>el.textContent),'Reconnecting…');
  assert.equal(await page.$eval('#mediaForm [data-run]',el=>el.disabled),true);

  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#jobElapsed').textContent==='2:05' && document.querySelector('#jobEstimate').textContent==='About 0:45');
  assert.deepEqual(await page.$$eval('#jobSteps li',els=>els.map(el=>el.dataset.status)),['complete','running']);
  await page.evaluate(()=>{window.testNow+=15000;});
  await page.waitForFunction(()=>document.querySelector('#jobEstimate').textContent==='Estimating…');
  assert.equal(await page.$eval('#jobProgress',el=>el.hasAttribute('value')),false);

  await page.setViewport({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.evaluate(()=>{
    const progress={...window.testProgress,updatedAt:new Date(window.testNow).toISOString(),steps:window.testProgress.steps.map(step=>({...step,status:'complete'}))};
    window.testStream.dispatchEvent(new MessageEvent('done',{data:JSON.stringify({...window.testJob,status:'complete',finishedAt:'2026-09-15T12:02:10Z',progress})}));
  });
  await page.waitForFunction(()=>document.querySelector('#resultTitle').textContent==='Ready to save');
  assert.equal(await page.$eval('#jobElapsed',el=>el.textContent),'2:10');
  assert.equal(await page.$eval('#jobEstimateRow',el=>el.hidden),true);
  assert.deepEqual(await page.$$eval('#jobSteps li',els=>els.map(el=>el.dataset.status)),['complete','complete']);
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#jobElapsed').textContent==='2:10');
  assert.equal(await page.$eval('#jobEstimateRow',el=>el.hidden),true);
  assert.deepEqual(errors,[]);
});

test('Media tab browses saved files on demand and opens them in Tools and Editor over LAN HTTP', integrationOptions, async t => {
  const f = await fixture();
  t.after(() => f.close());
  fs.mkdirSync(path.join(f.root, 'videos', 'archive'), { recursive: true });
  fs.mkdirSync(path.join(f.root, 'Audio'));
  fs.copyFileSync(f.input, path.join(f.root, 'videos/archive/old.mp4'));
  fs.writeFileSync(path.join(f.root, 'Audio/sting.mp3'), 'fixture');
  const browser = await puppeteer.launch({ headless: true, args: [
    '--no-sandbox', '--no-proxy-server', '--host-resolver-rules=MAP meme-maker.test 127.0.0.1'
  ] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const requests = [];
  page.on('request', req => requests.push(new URL(req.url()).pathname));
  await page.goto(f.url.replace('127.0.0.1', 'meme-maker.test'), { waitUntil: 'networkidle0' });
  const video = '#savedOutputs [data-path="videos/archive/old.mp4"]';
  const audio = '#savedOutputs [data-path="Audio/sting.mp3"]';
  const players = '#savedOutputs :is(img,video,audio)';
  const count = selector => page.$$eval(selector, elements => elements.length);
  const visit = section => page.click(`nav [data-section="${section}"]`);
  async function assertSection(title) {
    assert.equal(await page.$eval('h1', el => el.textContent), title);
    assert.equal(await page.$eval('nav [aria-current="page"]', el => el.textContent), title);
    for (const [selector, visible] of [
      ['#toolsPanel', title === 'Tools'], ['#editorPanel', title === 'Editor'],
      ['#mediaPanel', title === 'Media'], ['.result-panel', title !== 'Media'], ['.library', true]
    ]) {
      assert.equal(await page.$eval(selector, el => el.getClientRects().length > 0), visible, selector);
    }
  }
  assert.deepEqual(await page.$$eval('nav button', els => els.map(el => el.textContent)), ['Tools', 'Editor', 'Media']);
  await assertSection('Tools');
  await visit('editor');
  await assertSection('Editor');
  assert.ok(!requests.includes('/api/outputs'));
  await visit('media');
  await assertSection('Media');
  await page.waitForSelector(video, { visible: true });
  await page.waitForNetworkIdle();
  assert.equal(await page.evaluate(() => isSecureContext), false);
  assert.ok(!(await count(players)));
  assert.ok(!requests.some(url => url.startsWith('/files/') || url === '/api/source-info'));
  assert.match(await page.$eval('#outputSummary', el => el.textContent), /^2 saved files · [\d.]+ KiB$/);
  await fill(page, '#outputSearch', 'ARCHIVE/');
  assert.equal(await count('#savedOutputs li'), 1);
  await page.click('[data-kind="audio"]');
  assert.equal(await count('#savedOutputs li'), 0);
  await fill(page, '#outputSearch', '');
  await page.waitForSelector(audio);
  assert.equal(await count(video), 0);
  await page.click('[data-kind="all"]');
  await page.click(video + ' [data-preview]');
  await page.waitForSelector(video + ' video[controls][preload="metadata"]');
  const firstPlayer = await page.$(video + ' video');
  await page.click(audio + ' [data-preview]');
  assert.equal(await firstPlayer.evaluate(el => !el.isConnected && !el.hasAttribute('src')), true);
  assert.equal(await count(players), 1);
  await page.click(audio + ' [data-preview]');
  assert.equal(await count(players), 0);
  fs.mkdirSync(path.join(f.root, 'frames'));
  for (let i = 0; i < 12; i++) fs.writeFileSync(path.join(f.root, `frames/frame-${i}.png`), 'fixture');
  await page.click('#refreshOutputs');
  await page.waitForSelector('#savedOutputs [data-path="frames/frame-11.png"]', { visible: true });
  assert.ok(await page.$eval('#savedOutputs', el => el.clientHeight > innerHeight && el.clientHeight === el.scrollHeight));
  await page.click(video + ' [data-add]');
  await page.waitForFunction(() => document.querySelector('.asset-select small')?.textContent.includes('1280'));
  assert.ok(requests.includes('/api/source-info'));
  await assertSection('Media');
  await page.click(audio + ' [data-preview]');
  const audioPlayer = await page.$(audio + ' audio');
  await page.click('.asset-card [data-convert]');
  await assertSection('Tools');
  assert.equal(await page.$eval('.source-summary strong', el => el.textContent), 'old.mp4');
  assert.equal(await audioPlayer.evaluate(el => !el.isConnected && !el.hasAttribute('src')), true);
  await visit('media');
  assert.equal(await count(players), 0);
  await page.click(video + ' [data-preview]');
  const videoPlayer = await page.$(video + ' video');
  await page.click('.asset-card [data-edit]');
  await assertSection('Editor');
  assert.equal(await videoPlayer.evaluate(el => !el.isConnected && !el.hasAttribute('src')), true);
  assert.equal(await page.$eval('#editorSource', el => el.selectedOptions[0].textContent), 'old.mp4');
});

test('workspace restores Media, migrates the old tools tab and defaults invalid sections to Tools', integrationOptions, async t => {
  const { page } = await libraryFixture(t, 1);
  await fill(page, '#mediaForm [name="output"]', 'keep-this-draft');
  const seed = async (key, section) => {
    await page.evaluate(({ key, section }) => {
      const workspace = JSON.parse(sessionStorage.getItem('meme-maker-workspace-v3'));
      sessionStorage.removeItem('meme-maker-workspace-v3');
      sessionStorage.setItem(key, JSON.stringify({ ...workspace, section }));
    }, { key, section });
    await page.reload();
    await page.waitForSelector('nav [aria-current="page"]');
  };
  for (const [key, section] of [['meme-maker-workspace-v2', 'media'], ['meme-maker-workspace-v3', 'unknown']]) {
    await seed(key, section);
    await page.waitForSelector('#mediaForm', { visible: true });
    assert.equal(await page.$eval('h1', el => el.textContent), 'Tools');
    assert.equal(await page.$eval('#mediaForm [name="output"]', el => el.value), 'keep-this-draft');
    assert.equal(await page.$eval('.source-summary strong', el => el.textContent), 'A.mp4');
  }
  await page.click('nav [data-section="media"]');
  await page.reload();
  await page.waitForSelector('#mediaPanel', { visible: true });
  assert.equal(await page.$eval('h1', el => el.textContent), 'Media');
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { fixture, waitFor, brightBounds, probeVideo, rotatedFixture } = require('./helpers.cjs');

test('media server regressions', {skip:process.platform === 'win32' ? 'Integration fixtures require Unix-native Node.' : false}, async t => {
  const f = await fixture();
  t.after(() => f.close());
  await t.test('literal punctuation and expansion expressions render in both captions', async () => {
    for (const [index, text, control] of [
      [0, '100% READY: [yes], "it\'s" \\ OK!', '100 READY: [yes], "it\'s" \\ OK!'],
      [1, '%{n}', '0']
    ]) {
      const bounds = [];
      for (const [variant, caption] of [['literal', text], ['control', control]]) {
        const job = await f.job('meme-editor', { input:f.input, format:'mp4', output:`punctuation-${index}-${variant}`,
          topText:caption, bottomText:caption, topX:'40', topY:'40', bottomX:'40', bottomY:'400', fontSize:'40', width:'1280' });
        const output = path.join(f.root, job.outputPath);
        assert.equal(probeVideo(output).codec_name, 'h264');
        execFileSync('ffmpeg', ['-v','error','-xerror','-i',output,'-f','null','-']);
        const lines = [];
        for (const [line, y] of [['top', 0], ['bottom', 360]]) {
          const image = path.join(f.root, `${index}-${variant}-${line}.png`);
          execFileSync('ffmpeg', ['-v','error','-i',output,'-vf',`crop=1280:360:0:${y}`,'-frames:v','1','-update','1',image]);
          const pixels = brightBounds(image, 1280);
          assert.ok(pixels.count > 100 && pixels.minY >= 38 && pixels.maxY < 100, `${line}: ${JSON.stringify(pixels)}`);
          lines.push(pixels);
        }
        bounds.push(lines);
      }
      for (let line = 0; line < 2; line++) {
        assert.ok(bounds[0][line].maxX > bounds[1][line].maxX + 15, 'literal percent/expression glyphs must remain visible, not disappear or expand');
        assert.ok(bounds[0][line].count > bounds[1][line].count + 100);
      }
    }
  });
  await t.test('display rotation uses the same coordinates for metadata, previews, crops and exports', async t => {
    for (const rotation of [0, 90, 180, 270]) await t.test(`${rotation} degree display rotation`, async () => {
      const input = rotatedFixture(f.root, rotation);
      const [width, height] = rotation % 180 ? [720,1280] : [1280,720];
      const metadata = await f.post('/api/source-info', {source:input});
      assert.deepEqual([metadata.width, metadata.height], [width,height]);
      const preview = await f.post('/api/preview-frame', {input});
      const previewPath = path.join(f.root, preview.path);
      const previewStream = probeVideo(previewPath);
      assert.deepEqual([previewStream.width, previewStream.height], [width,height]);
      const [markerX, markerY, markerW, markerH] = {
        0:[100,50,200,100], 90:[50,980,100,200], 180:[980,570,200,100], 270:[570,100,100,200]
      }[rotation];
      const expected = brightBounds(previewPath, width);
      assert.ok(Math.abs(expected.minX-markerX)<2 && Math.abs(expected.minY-markerY)<2, JSON.stringify(expected));
      assert.ok(Math.abs(expected.maxX-(markerX+markerW-1))<2 && Math.abs(expected.maxY-(markerY+markerH-1))<2);
      for (const crop of [{x:0,y:0,w:width,h:height}, {x:40,y:20,w:width-80,h:height-40}]) {
        const job = await f.job('meme-editor', {input, format:'mp4', output:`rotation-${rotation}-${crop.x}`,
          cropX:String(crop.x), cropY:String(crop.y), cropWidth:String(crop.w), cropHeight:String(crop.h), width:String(crop.w/2)});
        const output = path.join(f.root, job.outputPath);
        const stream = probeVideo(output);
        assert.deepEqual([stream.width, stream.height], [crop.w/2,crop.h/2]);
        assert.ok(!stream.side_data_list?.some(data => data.rotation), 'export must not rotate a second time');
        execFileSync('ffmpeg', ['-v','error','-xerror','-i',output,'-f','null','-']);
        const actual = brightBounds(output, crop.w/2);
        assert.ok(Math.abs(actual.minX-(markerX-crop.x)/2)<2 && Math.abs(actual.minY-(markerY-crop.y)/2)<2, JSON.stringify(actual));
        assert.ok(actual.count > markerW*markerH/5);
      }
      for (const crop of [{cropX:'1',cropY:'0',cropWidth:String(width),cropHeight:String(height)},
        {cropX:'0',cropY:'1',cropWidth:String(width),cropHeight:String(height)},
        ...(rotation % 180 ? [{cropX:'0',cropY:'0',cropWidth:'1280',cropHeight:'720'}] : [])]) {
        await assert.rejects(f.post('/api/jobs', {action:'meme-editor', fields:{input,...crop}}), /Crop area/);
      }
    });
  });
  await t.test('large remote metadata keeps format fallbacks without fragment lists', async () => {
    const info = await f.post('/api/source-info', { source:'https://example.test/large-metadata' });
    assert.equal(info.title, 'Remote "quoted" fixture — ✓');
    assert.equal(info.defaultStem, 'fixture');
    assert.equal(info.duration, 2);
    assert.equal(info.width, 1920);
    assert.equal(info.height, 1080);
    assert.equal(info.fps, 30);
    assert.equal(info.frameCount, 60);
  });
  await t.test('remote metadata accepts missing formats and still bounds unexpected output', async () => {
    const info = await f.post('/api/source-info', { source:'https://example.test/no-formats' });
    assert.equal(info.width, 1280);
    assert.equal(info.height, 720);
    assert.equal(info.fps, 10);
    await assert.rejects(f.post('/api/source-info', { source:'https://example.test/oversized-output' }), /too much metadata/);
  });
  await t.test('remote caption export downloads, prepares, and encodes distinct temporary files', async () => {
    const job = await f.job('meme-editor', {
      input:'https://example.test/remote.mp4', format:'webm', output:'remote-caption',
      topText:'REMOTE WEBM', fontSize:'64', width:'320', outputStart:'', outputEnd:''
    });
    assert.ok(brightBounds(path.join(f.root, job.outputPath), 320).count > 100, 'remote export contains its caption');
    const metadata = await f.post('/api/source-info', { source:job.outputPath });
    assert.ok(metadata.duration >= 1.9 && metadata.duration < 2.2);
    const download = await fetch(f.url + job.downloadUrl);
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), fs.readFileSync(path.join(f.root, job.outputPath)));
  });
  await t.test('omitted boundaries preserve full exports and zero-length editor ranges are rejected', async () => {
    for (const [action, fields] of [
      ['download-convert', { source:f.input, format:'mp4' }],
      ['text-to-media', { source:f.input, format:'webm', topText:'FULL CLIP', width:'320' }],
      ['audio-to-video', { source:f.input, audio:f.input, format:'mp4' }],
      ['meme-editor', { input:f.input, format:'webm', width:'320', topText:'FULL CLIP' }]
    ]) {
      const job = await f.job(action, { ...fields, output:`default-${action}` });
      const metadata = await f.post('/api/source-info', { source:job.outputPath });
      assert.ok(metadata.duration >= 1.9 && metadata.duration < 2.2, `${action}: ${metadata.duration}`);
    }
    await assert.rejects(f.post('/api/jobs', { action:'meme-editor', fields:{ input:f.input, outputEnd:'0' } }), /before/);
    await assert.rejects(f.post('/api/jobs', { action:'download-convert', fields:{ source:f.input, end:'0' } }), /before/);
  });
  await t.test('resize and crop preserve the visible caption position', async () => {
    const fields = { input:f.input, topText:'HELLO', bottomText:'', topX:'960', topY:'400', bottomX:'0', bottomY:'0', fontSize:'48', width:'640', format:'mp4', output:'resized' };
    const resized = await f.job('meme-editor', fields);
    const bounds = brightBounds(path.join(f.root, resized.outputPath),640);
    assert.ok(bounds.count>100, 'caption must be visible after shrinking the video');
    assert.ok(bounds.minX>=475 && bounds.minX<490, JSON.stringify(bounds));
    assert.ok(bounds.minY>=195 && bounds.minY<215, JSON.stringify(bounds));
    const cropped = await f.job('meme-editor', {...fields, cropX:'800', cropY:'200', cropWidth:'480', cropHeight:'480', width:'240',output:'cropped'});
    const cropBounds = brightBounds(path.join(f.root,cropped.outputPath),240);
    assert.ok(cropBounds.count>100);
    assert.ok(cropBounds.minX>=75 && cropBounds.minX<90,JSON.stringify(cropBounds));
    assert.ok(cropBounds.minY>=95 && cropBounds.minY<115,JSON.stringify(cropBounds));
  });
  await t.test('blank captions export crop-only media in source coordinates', async () => {
    for (const format of ['webm', 'mp4', 'gif']) {
      const job = await f.job('meme-editor', {
        input:f.input, topText:'', bottomText:'', topX:'62', topY:'698',
        bottomX:'960', bottomY:'1015', fontSize:'80', fontFamily:'sans-serif',
        bold:true, cropX:'0', cropY:'306', cropWidth:'558', cropHeight:'414',
        width:'720', format, output:`crop-only-${format}`
      });
      const output = path.join(f.root, job.outputPath);
      const probe = JSON.parse(execFileSync('ffprobe', ['-v','error',
        '-show_entries','stream=codec_type,codec_name,width,height',
        '-show_entries','format=duration','-of','json',output], {encoding:'utf8'}));
      const video = probe.streams.find(stream => stream.codec_type === 'video');
      assert.equal(video.width,720);
      assert.equal(video.height,534);
      assert.ok(Number(probe.format.duration)>=1.9);
      if (format !== 'gif') assert.ok(probe.streams.some(stream => stream.codec_type === 'audio'));
      execFileSync('ffmpeg', ['-v','error','-i',output,'-f','null','-']);
    }
  });
  await t.test('slow metadata leaves the server responsive and is reused for export', async () => {
    const source='https://example.test/slow.mp4';
    const probing=f.post('/api/jobs',{action:'meme-editor',fields:{input:source,cropWidth:'99999',cropHeight:'99999'}}).catch(error=>error);
    await waitFor(()=>fs.existsSync(f.marker),'slow probe start');
    let finished=false;
    probing.then(()=>{finished=true;});
    const health=await fetch(`${f.url}/api/health`);
    assert.equal(health.status,200);
    assert.equal(finished,false,'health must respond before the slow probe completes');
    assert.match((await probing).message,/Crop area/);
    await f.post('/api/source-info',{source});
    // Invalid crop stops before creating a remote download but must reuse metadata.
    await assert.rejects(f.post('/api/jobs',{action:'meme-editor',fields:{input:source,cropWidth:'99999',cropHeight:'99999'}}),/Crop area/);
    assert.equal(fs.readFileSync(f.probeLog,'utf8').split('\n').filter(line=>line===source).length,1);
  });
  await t.test('playback supports byte ranges and only registered files', async () => {
    const metadata=await f.post('/api/source-info',{source:f.input});
    const original=fs.readFileSync(f.input);
    const partial=await fetch(f.url+metadata.fileUrl,{headers:{range:'bytes=10-29'}});
    assert.equal(partial.status,206);
    assert.equal(partial.headers.get('content-range'),`bytes 10-29/${original.length}`);
    assert.deepEqual(Buffer.from(await partial.arrayBuffer()),original.subarray(10,30));
    const bad=await fetch(f.url+metadata.fileUrl,{headers:{range:`bytes=${original.length}-`}});
    assert.equal(bad.status,416);
    assert.equal((await fetch(f.url+'/files/web.js')).status,404);
  });
  await t.test('aborted preview requests terminate their download process', async () => {
    const controller=new AbortController();
    const pending=fetch(f.url+'/api/preview-frame',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({input:'https://example.test/cancel-preview.mp4',time:'0'}),signal:controller.signal});
    // Attach rejection handling before aborting to avoid an unhandled rejection.
    const cancelled=assert.rejects(pending,/abort/i);
    await waitFor(()=>fs.existsSync(f.previewMarker),'preview child start');
    const pid=Number(fs.readFileSync(f.previewMarker,'utf8'));
    controller.abort();
    await cancelled;
    await waitFor(()=>{try{process.kill(pid,0);return false;}catch{return true;}},'preview child exit');
  });
});

test('job timing and step progress survive status requests and event reconnection', {skip:process.platform === 'win32' ? 'Integration fixtures require Unix-native Node.' : false}, async () => {
  const f = await fixture();
  let active;
  try {
    const completed = await f.job('download-convert', { source:f.input, start:'0', end:'1', format:'mp4', output:'timing-complete' });
    assert.ok(Date.parse(completed.finishedAt) >= Date.parse(completed.startedAt));
    assert.deepEqual(completed.progress.steps.map(step => step.status), ['complete']);

    fs.writeFileSync(path.join(f.root, 'convert.sh'), `#!/usr/bin/env bash
trap 'exit 143' TERM INT
printf "Input #0, mov, from 'input.mp4':\\n  Duration: 00:00:02.00, start: 0.000000\\nOutput #0, webm, to 'videos/timed.webm':\\nframe=5 time=00:00:00.50 speed=0.25x\\r" >&2
sleep 30
`);
    active = await f.post('/api/jobs', { action:'download-convert', fields:{ source:f.input, start:'0', end:'1', format:'webm', output:'timed' } });
    assert.ok(Number.isFinite(Date.parse(active.startedAt)));
    const current = await waitFor(async () => {
      const job = await (await fetch(`${f.url}/api/jobs/${active.id}`)).json();
      return job.progress?.remainingSeconds === 2 ? job : null;
    }, 'render estimate');
    assert.equal(current.progress.percent, 50);
    assert.equal(current.progress.steps[0].status, 'running');
    const response = await fetch(`${f.url}/api/jobs/${active.id}/events`);
    const reader = response.body.getReader();
    let events = '';
    try {
      while (!events.includes('event: snapshot\n')) {
        const { value, done } = await reader.read();
        if (done) break;
        events += new TextDecoder().decode(value);
      }
    } finally { await reader.cancel(); }
    const snapshot = JSON.parse(events.match(/event: snapshot\ndata: (.*)\n/)[1]);
    assert.equal(snapshot.startedAt, active.startedAt);
    assert.equal(snapshot.progress.remainingSeconds, 2);
    await f.post(`/api/jobs/${active.id}/cancel`, {});
    const cancelled = await waitFor(async () => {
      const job = await (await fetch(`${f.url}/api/jobs/${active.id}`)).json();
      return job.status === 'cancelled' ? job : null;
    }, 'cancelled timing job');
    assert.deepEqual(cancelled.progress.steps.map(step => step.status), ['cancelled']);
    assert.ok(Date.parse(cancelled.finishedAt) >= Date.parse(cancelled.startedAt));
    active = null;
  } finally {
    if (active) {
      await f.post(`/api/jobs/${active.id}/cancel`, {});
      await waitFor(async () => (await (await fetch(`${f.url}/api/jobs/${active.id}`)).json()).status !== 'running', 'test process cleanup');
    }
    await f.close();
  }
});

test('saved outputs are discoverable and playable on a fresh server', {skip: process.platform === 'win32'}, async t => {
  const f = await fixture();
  t.after(() => f.close());
  const saved = [
    ['gifs/archive/loop.GIF', 'gif'],
    ['Audio/sets/sting.mp3', 'audio'],
    ['videos/highlights/café #1.mp4', 'video'],
    ['frames/poster.png', 'image']
  ];
  function write(rel, data) {
    const filename = path.join(f.root, rel);
    fs.mkdirSync(path.dirname(filename), { recursive: true });
    fs.writeFileSync(filename, data);
    return filename;
  }
  const content = 'fixture media bytes';
  for (const [index, [rel]] of saved.entries()) {
    const filename = write(rel, content);
    fs.utimesSync(filename, 1700000000, 1700000000 - index);
  }
  const excluded = ['package.json', '.git/HEAD', 'videos/notes.txt', 'videos/.hidden.mp4',
    'gifs/.hidden/clip.gif', '.web-uploads/private.mp4', 'outside/private.mp4'];
  for (const rel of excluded) write(rel, 'private');
  const links = {
    'videos/escaped.mp4': '../outside/private.mp4', 'Audio/out': '../outside',
    'gifs/other-root': '../videos', 'videos/hidden.mp4': '.hidden.mp4',
    'videos/disguised.mp4': 'notes.txt', 'videos/cycle': '.', 'videos/missing.mp4': 'gone.mp4'
  };
  for (const [rel, target] of Object.entries(links)) fs.symlinkSync(target, path.join(f.root, rel));

  await t.test('both file routes work before listing, source inspection or registration', async () => {
    const urlPath = '/videos/highlights/caf%C3%A9%20%231.mp4';
    for (const prefix of ['/files', '/download']) {
      const response = await fetch(f.url + prefix + urlPath);
      assert.equal(response.status, 200);
      assert.equal(await response.text(), content);
      assert.equal(response.headers.get('content-type'), 'video/mp4');
      if (prefix === '/download') assert.match(response.headers.get('content-disposition'), /attachment;.*caf%C3%A9%20%231.mp4/);
      const head = await fetch(f.url + prefix + urlPath, { method: 'HEAD' });
      assert.equal(head.status, 200);
      assert.equal(head.headers.get('content-length'), String(content.length));
      assert.equal(await head.text(), '');
      const range = await fetch(f.url + prefix + '/Audio/sets/sting.mp3', { headers: { range: 'bytes=2-5' } });
      assert.equal(range.status, 206);
      assert.equal(range.headers.get('content-range'), `bytes 2-5/${content.length}`);
      assert.equal(await range.text(), content.slice(2, 6));
    }
  });

  await t.test('lists only visible media, newest first, with complete metadata', async () => {
    const response = await fetch(f.url + '/api/outputs');
    assert.equal(response.status, 200);
    const { items } = await response.json();
    assert.deepEqual(items, saved.map(([rel, kind]) => {
      const name = path.posix.basename(rel);
      const stat = fs.statSync(path.join(f.root, rel));
      const urlPath = rel.split('/').map(encodeURIComponent).join('/');
      return { path: rel, name, directory: path.posix.dirname(rel), kind,
        ext: path.extname(name).slice(1).toLowerCase(), size: stat.size, mtimeMs: stat.mtimeMs,
        modifiedAt: stat.mtime.toISOString(), fileUrl: '/files/' + urlPath, downloadUrl: '/download/' + urlPath };
    }));
  });

  await t.test('both routes deny traversal, hidden paths, non-media and escaped links', async () => {
    // Pass raw paths so client-side URL normalization cannot mask a server regression.
    const http = require('node:http');
    const denied = [...excluded, 'web.js', 'videos/escaped.mp4', 'Audio/out/private.mp4',
      'videos/hidden.mp4', 'videos/disguised.mp4', 'gifs/other-root/highlights/caf%C3%A9%20%231.mp4',
      '../meme-maker/package.json', '%2e%2e/api/outputs', 'videos/../gifs/archive/loop.GIF',
      'videos%2f..%2fgifs/archive/loop.GIF', 'videos%5c..%5cpackage.json', 'frames'];
    for (const prefix of ['/files/', '/download/']) {
      for (const rel of denied) {
        const status = await new Promise((resolve, reject) => {
          http.get(f.url, { path: prefix + rel }, res => {
            res.resume();
            resolve(res.statusCode);
          }).on('error', reject);
        });
        assert.ok([403, 404].includes(status), `${prefix}${rel} returned ${status}`);
      }
    }
  });

  await t.test('refresh reflects filesystem changes, including a redirected or missing root', async () => {
    fs.renameSync(path.join(f.root, 'frames'), path.join(f.root, 'old-frames'));
    fs.symlinkSync('old-frames', path.join(f.root, 'frames'));
    fs.symlinkSync('archive/loop.GIF', path.join(f.root, 'gifs/alias.gif'));
    const list = async () => (await (await fetch(f.url + '/api/outputs')).json()).items.map(item => item.path);
    const paths = await list();
    assert.ok(paths.includes('gifs/alias.gif'));
    assert.ok(!paths.includes('frames/poster.png'));
    assert.equal((await fetch(f.url + '/files/frames/poster.png')).status, 404);
    fs.unlinkSync(path.join(f.root, 'frames'));
    assert.deepEqual(await list(), paths);
  });
});

import { state, newAssetId, assetById, isVideo, editAsset, persist, escapeHtml as h, formatTime } from './state.js';
import { post, upload } from './api.js';
import { MediaTools } from './media-tools.js';
import { MemeEditor } from './editor.js';
import { SavedOutputs } from './outputs.js';
import { JobClient } from './jobs.js';

const tabs = document.querySelectorAll('nav [data-section]');
const toolsPanel = document.querySelector('#toolsPanel');
const mediaPanel = document.querySelector('#mediaPanel');
const resultPanel = document.querySelector('.result-panel');
const editorPanel = document.querySelector('#editorPanel');
const list = document.querySelector('#assetList');
const inspecting = new WeakSet();
const libraryStatus = document.querySelector('#libraryStatus');
const outputs = new SavedOutputs(addSource);
const jobs = new JobClient(job => {
  addResult(job);
  outputs.refresh();
}, job => {
  const asset = addResult(job);
  openEditor(asset);
});
const run = (action, fields) => jobs.run(action, fields);
const tools = new MediaTools(toolsPanel, run, changed);
const editor = new MemeEditor(editorPanel, run, changed);

function changed(render = true) {
  persist();
  if (render) renderLibrary();
  jobs.syncButtons();
}
function addResult(job) {
  let asset = state.assets.find(item => item.path === job.outputPath);
  if (!asset) {
    asset = { id: newAssetId(), path: job.outputPath, name: job.outputPath.split('/').pop(), fileUrl: job.fileUrl };
    state.assets.push(asset);
  } else { asset.fileUrl = job.fileUrl; delete asset.info; }
  inspect(asset);
  renderLibrary();
  editor.updateSources();
  persist();
  return asset;
}
function openEditor(asset) {
  if (!isVideo(asset)) return;
  editAsset(asset);
  renderSection();
}
function renderSection() {
  const section = state.section;
  document.body.dataset.section = section;
  for (const button of tabs) {
    if (button.dataset.section === section) {
      button.setAttribute('aria-current', 'page');
      document.querySelector('#sectionTitle').textContent = button.textContent;
    } else button.removeAttribute('aria-current');
  }
  document.querySelector('#sectionDescription').textContent = {
    tools: 'Download, convert, or combine media.',
    editor: 'Trim a clip, crop the frame, and add captions.',
    media: 'Browse saved files and add them to Your media.'
  }[section];
  toolsPanel.hidden = section !== 'tools';
  editorPanel.hidden = section !== 'editor';
  mediaPanel.hidden = section !== 'media';
  resultPanel.hidden = section === 'media';
  if (mediaPanel.hidden) outputs.closePreview();
  else outputs.load();
  if (resultPanel.hidden) resultPanel.querySelector('video, audio')?.pause();
  if (editorPanel.hidden) editor.deactivate();
  else editor.render();
  if (!toolsPanel.hidden) tools.render();
  renderLibrary();
  jobs.syncButtons();
  persist();
}
function describeAsset(asset) {
  const info = asset.info;
  if (asset.error) return asset.error;
  if (info) {
    return [info.duration ? formatTime(info.duration) : '', info.width ? `${info.width} × ${info.height}` : 'Audio']
      .filter(Boolean).join(' · ');
  }
  if (/\.html?$/i.test(asset.path)) return 'HTML animation';
  return inspecting.has(asset) ? 'Inspecting…' : 'Ready to use';
}
function renderLibrary() {
  const active = document.activeElement;
  const focusedCard = active.closest('[data-asset]');
  const focus = list.contains(active) && focusedCard ? {
    id: focusedCard.dataset.asset,
    index: [...list.children].indexOf(focusedCard),
    action: active.matches('[data-move]') ? `[data-move="${active.dataset.move}"]`
      : ['[data-edit]', '[data-convert]', '[data-remove]'].find(selector => active.matches(selector)) || '[name="selectedAsset"]'
  } : null;
  const editing = state.section === 'editor';
  const combining = !editing && state.operation === 'combine';
  const ordered = combining ? [...state.selectedIds.map(assetById).filter(Boolean), ...state.assets.filter(asset => !state.selectedIds.includes(asset.id))] : state.assets;
  list.innerHTML = ordered.map(asset => {
    const selected = editing ? state.editor.sourceId === asset.id : state.selectedIds.includes(asset.id);
    const description = describeAsset(asset);
    return `<li class="asset-card ${selected ? 'selected' : ''}" data-asset="${h(asset.id)}">
      <label class="asset-select"><input type="${combining ? 'checkbox' : 'radio'}" name="selectedAsset" value="${h(asset.id)}" ${selected ? 'checked' : ''} ${editing && !isVideo(asset) ? 'disabled' : ''}><span><strong title="${h(asset.name)}">${h(asset.name)}</strong><small class="${asset.error ? 'error' : ''}">${h(description)}</small></span></label>
      <div class="asset-actions">
        ${isVideo(asset) ? `<button type="button" data-edit="${h(asset.id)}" class="text-button">Edit →</button>` : ''}
        ${state.section === 'media' ? `<button type="button" data-convert="${h(asset.id)}" class="text-button">Convert →</button>` : ''}
        ${combining && selected ? `<span class="reorder-actions"><button type="button" data-move="-1" aria-label="Move ${h(asset.name)} earlier" ${state.selectedIds.indexOf(asset.id) === 0 ? 'disabled' : ''}>↑</button><button type="button" data-move="1" aria-label="Move ${h(asset.name)} later" ${state.selectedIds.indexOf(asset.id) === state.selectedIds.length - 1 ? 'disabled' : ''}>↓</button></span>` : ''}
        <button type="button" class="text-button remove-asset" data-remove="${h(asset.id)}" aria-label="Remove ${h(asset.name)} from library">×</button>
      </div>
    </li>`;
  }).join('');
  document.querySelector('#assetCount').textContent = state.assets.length;
  document.querySelector('#libraryEmpty').hidden = state.assets.length > 0;
  if (focus) {
    const card = list.querySelector(`[data-asset="${CSS.escape(focus.id)}"]`) || list.children[Math.min(focus.index, list.children.length - 1)];
    // At a reorder boundary, keep the same asset and offer the remaining move.
    // Removing a card falls back to its next neighbour (or the preceding last card).
    const target = card?.querySelector(`${focus.action}:not(:disabled)`) || card?.querySelector('[data-move]:not(:disabled)') || card?.querySelector('input:not(:disabled), button:not(:disabled)') || document.querySelector('#sourceInput');
    target.focus({ preventScroll: true });
  }
}
async function inspect(asset) {
  if (/\.html?$/i.test(asset.path) || inspecting.has(asset)) return;
  inspecting.add(asset);
  try {
    const info = await post('/api/source-info', { source: asset.path });
    if (!state.assets.includes(asset)) return;
    asset.info = info;
    if (info.kind === 'remote' && info.title) asset.name = info.title;
    asset.fileUrl = info.fileUrl || asset.fileUrl;
    asset.error = '';
  } catch (err) {
    if (!state.assets.includes(asset)) return;
    asset.error = err.message.split('\n').pop();
  } finally {
    inspecting.delete(asset);
  }
  // Updating this asset never writes values into a draft or another source's fields.
  const card = list.querySelector(`[data-asset="${CSS.escape(asset.id)}"]`);
  if (card) {
    card.querySelector('strong').textContent = asset.name;
    card.querySelector('strong').title = asset.name;
    card.querySelector('small').textContent = describeAsset(asset);
    card.querySelector('small').classList.toggle('error', Boolean(asset.error));
  }
  if (state.section === 'tools') tools.updateSourceInfo();
  editor.updateSources();
  changed(false);
}
function addSource(path, name, fileUrl) {
  let asset = state.assets.find(item => item.path === path);
  if (!asset) {
    asset = { id: newAssetId(), path, name: name || path.split('/').pop() || path, fileUrl };
    state.assets.push(asset);
  }
  if (state.operation === 'combine' && state.section !== 'editor') {
    if (!state.selectedIds.includes(asset.id)) state.selectedIds.push(asset.id);
  } else if (state.section !== 'editor') state.selectedIds = [asset.id];
  inspect(asset);
  renderLibrary();
  if (state.section === 'tools') tools.render();
  editor.updateSources();
  if (state.section === 'editor' && !state.editor.sourceId && isVideo(asset)) openEditor(asset);
  changed(false);
  return asset;
}
// A reload can interrupt inspection. Resume it when the selected source is used.
toolsPanel.addEventListener('focusin', () => {
  const asset = assetById(state.selectedIds[0]);
  if (asset && !asset.info && !asset.error) inspect(asset);
});
let uploadsInFlight = 0;
async function addFiles(files) {
  for (const file of files) {
    uploadsInFlight += 1;
    libraryStatus.textContent = `Uploading ${file.name}…`;
    try {
      const result = await upload(file);
      addSource(result.path, file.name, result.fileUrl);
      libraryStatus.textContent = `Added ${file.name}`;
    } catch (err) { libraryStatus.textContent = err.message; }
    finally { uploadsInFlight -= 1; }
  }
}

tabs.forEach(button => button.addEventListener('click', () => {
  if (state.section === button.dataset.section) return;
  state.section = button.dataset.section;
  if (state.section === 'editor' && !state.editor.sourceId) {
    const asset = state.selectedIds.map(assetById).find(isVideo) || state.assets.find(isVideo);
    if (asset) editAsset(asset);
  }
  renderSection();
}));
document.querySelector('.brand').addEventListener('click', event => { event.preventDefault(); state.section = 'tools'; renderSection(); });
document.querySelector('#addSourceForm').addEventListener('submit', event => {
  event.preventDefault();
  const input = document.querySelector('#sourceInput');
  const value = input.value.trim();
  if (value) { addSource(value); input.value = ''; }
});
document.querySelector('#mediaUpload').addEventListener('change', event => {
  addFiles(Array.from(event.target.files));
  event.target.value = '';
});
const dropZone = document.querySelector('#dropZone');
for (const type of ['dragenter','dragover']) dropZone.addEventListener(type, event => { event.preventDefault(); dropZone.classList.add('dragging'); });
for (const type of ['dragleave','drop']) dropZone.addEventListener(type, event => {
  event.preventDefault(); dropZone.classList.remove('dragging');
  if (type === 'drop') addFiles(Array.from(event.dataTransfer.files));
});
list.addEventListener('change', event => {
  if (!event.target.matches('[name="selectedAsset"]')) return;
  const id = event.target.value;
  if (state.section === 'editor') {
    openEditor(assetById(id));
  } else if (state.operation === 'combine') {
    if (event.target.checked) state.selectedIds.push(id);
    else state.selectedIds = state.selectedIds.filter(item => item !== id);
  } else {
    state.selectedIds = [id];
  }
  if (state.section === 'tools') tools.render();
  changed();
});
list.addEventListener('click', event => {
  // Keep selection inputs attached until their change event reaches the list.
  // Rebuilding here interrupts radio/checkbox changes and label activation.
  if (!event.target.closest('[data-edit], [data-convert], [data-move], [data-remove]')) return;
  const convert = event.target.closest('[data-convert]');
  if (convert) {
    state.selectedIds = [convert.dataset.convert];
    state.operation = 'convert';
    state.section = 'tools';
    renderSection();
    return;
  }
  const edit = event.target.closest('[data-edit]');
  if (edit) openEditor(assetById(edit.dataset.edit));
  const move = event.target.closest('[data-move]');
  if (move) {
    const id = move.closest('[data-asset]').dataset.asset;
    const index = state.selectedIds.indexOf(id);
    const next = index + Number(move.dataset.move);
    if (next >= 0 && next < state.selectedIds.length) [state.selectedIds[index], state.selectedIds[next]] = [state.selectedIds[next], state.selectedIds[index]];
    if (state.section === 'tools') tools.render();
  }
  const remove = event.target.closest('[data-remove]');
  if (remove) {
    const id = remove.dataset.remove;
    state.assets = state.assets.filter(asset => asset.id !== id);
    state.selectedIds = state.selectedIds.filter(value => value !== id);
    if (state.editor.sourceId === id) {
      state.editor.sourceId = '';
      if (state.section === 'editor') editor.render();
    }
    editor.updateSources();
    if (state.section === 'tools') tools.render();
  }
  changed();
});
window.addEventListener('beforeunload', event => {
  if (uploadsInFlight) { event.preventDefault(); event.returnValue = ''; }
});
async function health() {
  try {
    const response = await fetch('/api/health');
    if (!response.ok) throw new Error('Unavailable');
    document.querySelector('#serverStatus').textContent = '● Local server ready';
  } catch { document.querySelector('#serverStatus').textContent = 'Server unavailable'; }
}
renderSection();
health();

import { fetchOutputs } from './api.js';
import { escapeHtml as h } from './state.js';

const labels = { video: 'Video', gif: 'GIF', audio: 'Audio', image: 'Image' };
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function formatSize(bytes) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let index = 0;
  while (bytes >= 1024 && index < units.length - 1) {
    bytes /= 1024;
    index++;
  }
  return `${Number(bytes.toFixed(1))} ${units[index]}`;
}

export class SavedOutputs {
  constructor(addSource) {
    this.items = [];
    this.kind = 'all';
    this.request = 0;
    this.list = document.querySelector('#savedOutputs');
    this.search = document.querySelector('#outputSearch');
    this.summary = document.querySelector('#outputSummary');
    this.notice = document.querySelector('#outputNotice');
    this.search.addEventListener('input', () => this.render());
    document.querySelector('#refreshOutputs').addEventListener('click', () => this.refresh());
    const buttons = document.querySelectorAll('#mediaPanel [data-kind]');
    for (const button of buttons) button.addEventListener('click', () => {
      this.kind = button.dataset.kind;
      for (const tab of buttons) tab.setAttribute('aria-pressed', String(tab === button));
      this.render();
    });
    this.list.addEventListener('click', event => {
      const button = event.target.closest('button');
      if (!button) return;
      const row = button.closest('li');
      const item = this.items.find(entry => entry.path === row.dataset.path);
      if (button.hasAttribute('data-preview')) this.togglePreview(row, button, item);
      else {
        addSource(item.path, item.name, item.fileUrl);
        this.notice.textContent = `Added ${item.name} to Your media.`;
      }
    });
  }

  load() {
    if (this.request === 0) this.refresh();
  }

  async refresh() {
    const request = ++this.request;
    this.list.setAttribute('aria-busy', 'true');
    try {
      const items = await fetchOutputs();
      if (request !== this.request) return;
      this.items = items;
      this.notice.textContent = '';
      this.render();
    } catch (err) {
      if (request === this.request) {
        if (!this.items.length) this.summary.textContent = '';
        this.notice.textContent = `${err.message} Try Refresh again.`;
      }
    } finally {
      if (request === this.request) this.list.removeAttribute('aria-busy');
    }
  }

  render() {
    this.closePreview();
    const query = this.search.value.trim().toLowerCase();
    const matches = this.items.filter(item =>
      (this.kind === 'all' || item.kind === this.kind) && item.path.toLowerCase().includes(query));
    const bytes = matches.reduce((sum, item) => sum + item.size, 0);
    const count = matches.length === this.items.length ? matches.length : `${matches.length} of ${this.items.length}`;
    this.summary.textContent = `${count} saved ${this.items.length === 1 ? 'file' : 'files'} · ${formatSize(bytes)}`;
    this.list.innerHTML = matches.map(item => `
      <li data-path="${h(item.path)}">
        <div class="saved-name"><strong>${h(item.name)}</strong><small>${h(item.directory)}/</small></div>
        <div class="saved-meta">${labels[item.kind]} · ${formatSize(item.size)} · <time datetime="${h(item.modifiedAt)}">${h(dateFormat.format(item.mtimeMs))}</time></div>
        <div class="saved-actions">
          <button type="button" class="text-button" data-preview aria-expanded="false">Preview</button>
          <button type="button" class="text-button" data-add>Add to Your media</button>
          <a class="text-button" href="${h(item.fileUrl)}" target="_blank" rel="noopener">Open</a>
          <a class="text-button" href="${h(item.downloadUrl)}" download>Download</a>
        </div>
      </li>`).join('');
  }

  closePreview() {
    if (!this.preview) return;
    const { player, button } = this.preview;
    player.removeAttribute('src');
    if (player instanceof HTMLMediaElement) player.load();
    player.remove();
    button.textContent = 'Preview';
    button.setAttribute('aria-expanded', 'false');
    this.preview = null;
  }

  togglePreview(row, button, item) {
    const closing = this.preview?.button === button;
    this.closePreview();
    if (closing) return;
    const tag = ['gif', 'image'].includes(item.kind) ? 'img' : item.kind;
    const player = document.createElement(tag);
    if (tag === 'img') player.alt = item.name;
    else {
      player.controls = true;
      player.preload = 'metadata';
      if (tag === 'video') player.playsInline = true;
    }
    player.src = item.fileUrl;
    row.append(player);
    button.textContent = 'Close preview';
    button.setAttribute('aria-expanded', 'true');
    this.preview = { player, button };
  }
}

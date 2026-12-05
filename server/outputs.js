'use strict';

const fs = require('fs/promises');
const path = require('path');
const { REPO_ROOT, OUTPUT_DIRS, OUTPUT_MIME } = require('./config');

const roots = new Set(Object.values(OUTPUT_DIRS));
const isOutputPath = rel => roots.has(rel.split('/')[0]);
const encodedPath = rel => rel.split('/').map(encodeURIComponent).join('/');
const mediaType = rel => OUTPUT_MIME[path.extname(rel).toLowerCase()];

function validParts(rel, { registeredUpload = false } = {}) {
  return !rel.includes('\\') && !rel.includes('\0') && !path.isAbsolute(rel) &&
    rel.split('/').every((part, index) => part && (!part.startsWith('.') ||
      (registeredUpload && index === 0 && part === '.web-uploads')));
}

// Recheck the canonical path for both listing and serving. A visible alias can
// point to a hidden file, a different output root, or a non-media file.
async function resolveOutput(rel) {
  if (!isOutputPath(rel) || !validParts(rel)) return null;
  const root = rel.split('/')[0];
  const target = await fs.realpath(path.join(REPO_ROOT, rel));
  const canonical = path.relative(REPO_ROOT, target).split(path.sep).join('/');
  if (!validParts(canonical) || canonical.split('/')[0] !== root) return null;
  const stat = await fs.lstat(target);
  if (stat.isFile()) {
    if (!mediaType(rel) || mediaType(rel) !== mediaType(canonical)) return null;
  } else if (!stat.isDirectory()) return null;
  return { target, stat };
}

function unavailable(err) {
  return ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes(err.code);
}

async function listOutputs() {
  const items = [];
  async function visit(rel, ancestors) {
    try {
      const entry = await resolveOutput(rel);
      if (!entry) return;
      const { target, stat } = entry;
      if (stat.isDirectory()) {
        if (ancestors.has(target)) return;
        const parents = new Set(ancestors).add(target);
        for (const child of await fs.readdir(target, { withFileTypes: true })) {
          if (child.name.startsWith('.')) continue;
          if (child.isDirectory() || child.isSymbolicLink() || mediaType(child.name)) {
            await visit(rel + '/' + child.name, parents);
          }
        }
        return;
      }
      const ext = path.posix.extname(rel).slice(1).toLowerCase();
      const urlPath = encodedPath(rel);
      items.push({
        path: rel, name: path.posix.basename(rel), directory: path.posix.dirname(rel),
        kind: ext === 'gif' ? 'gif' : mediaType(rel).split('/')[0], ext,
        size: stat.size, mtimeMs: stat.mtimeMs, modifiedAt: stat.mtime.toISOString(),
        fileUrl: '/files/' + urlPath, downloadUrl: '/download/' + urlPath
      });
    } catch (err) {
      if (!unavailable(err)) throw err;
    }
  }
  for (const root of roots) await visit(root, new Set());
  return items.sort((a, b) => b.mtimeMs - a.mtimeMs || a.path.localeCompare(b.path));
}

module.exports = { listOutputs, resolveOutput, isOutputPath, validParts, encodedPath, unavailable };

import { ensureParentDir, writeTextFileAtomic } from './core/safe_store.js';

export const MAP_AUDIT_FILE = '../../logs/map_audit.log';
const MAX_AUDIT_LINES = 600;
const TRIM_AUDIT_LINES = 400;
let _auditLines = null;
let _auditLoadedFromDisk = false;
let _dirEnsured = false;

function formatTimestamp(d = new Date()) {
  const p2 = (n) => (n < 10 ? '0' : '') + n;
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

function sanitizeLogText(value) {
  return String(value ?? '')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

function loadAuditLinesFromDisk() {
  if (_auditLines !== null && _auditLoadedFromDisk) return _auditLines;
  let prev = '';
  let readOk = false;
  try {
    if (typeof fs !== 'undefined' && typeof fs.readFile === 'function') {
      const raw = fs.readFile(MAP_AUDIT_FILE);
      prev = raw || '';
      readOk = true;
    }
  } catch (e) {
    const msg = String(e?.message || e || '').toLowerCase();
    if (msg.includes('enoent') || msg.includes('no such file') || msg.includes('not found')) {
      readOk = true;
    }
    prev = '';
  }
  const parsed = prev
    ? String(prev)
        .split(/\r?\n/)
        .filter((l) => l.length > 0)
    : [];
  if (readOk) {
    if (!_auditLoadedFromDisk && Array.isArray(_auditLines) && _auditLines.length > 0) {
      let overlap = Math.min(parsed.length, _auditLines.length);
      while (overlap > 0) {
        let matched = true;
        for (let i = 0; i < overlap; i++) {
          if (parsed[parsed.length - overlap + i] !== _auditLines[i]) {
            matched = false;
            break;
          }
        }
        if (matched) break;
        overlap--;
      }
      _auditLines = parsed.concat(_auditLines.slice(overlap));
    } else {
      _auditLines = parsed;
    }
    _auditLoadedFromDisk = true;
  } else if (_auditLines === null) {
    _auditLines = [];
  }
  return _auditLines;
}

export function mapAudit(line) {
  try {
    if (typeof fs === 'undefined') return false;
    if (!_dirEnsured) {
      ensureParentDir(MAP_AUDIT_FILE);
      _dirEnsured = true;
    }
    const existing = loadAuditLinesFromDisk();
    const formatted = `[${formatTimestamp()}] ${sanitizeLogText(line)}`;
    const needsRotation = _auditLoadedFromDisk && existing.length >= MAX_AUDIT_LINES;

    if (!needsRotation && typeof fs.appendFile === 'function') {
      try {
        fs.appendFile(MAP_AUDIT_FILE, formatted + '\n');
        existing.push(formatted);
        if (!_auditLoadedFromDisk && existing.length > MAX_AUDIT_LINES) {
          existing.splice(0, existing.length - MAX_AUDIT_LINES);
        }
        return true;
      } catch (_) {}
    }

    if (_auditLoadedFromDisk && typeof fs.writeFile === 'function') {
      const next = needsRotation ? existing.slice(-(TRIM_AUDIT_LINES - 1)) : existing.slice();
      next.push(formatted);
      if (writeTextFileAtomic(MAP_AUDIT_FILE, next.join('\n') + '\n')) {
        _auditLines = next;
        return true;
      }
    }
  } catch (_) {}
  return false;
}

export function stampWaystoneSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  const safeName = sanitizeLogText(snapshot.name || 'Waystone').replace(/"/g, "'");
  const safeProfile = sanitizeLogText(snapshot.profile || 'generic');
  const parts = [
    'WAYSTONE',
    `name="${safeName}"`,
    `tier=${snapshot.tier ?? '?'}`,
    `rarity=${snapshot.rarity ?? '?'}`,
    `revives=${snapshot.revives ?? '?'}`,
    `profile=${safeProfile}`,
    `verdict=${snapshot.allowed ? 'ALLOW' : 'VETO'}`,
  ];
  if (Array.isArray(snapshot.vetoReasons) && snapshot.vetoReasons.length > 0) {
    const cleanReasons = snapshot.vetoReasons.map((r) => sanitizeLogText(r));
    parts.push(`veto=[${cleanReasons.join(',')}]`);
  }
  if (Array.isArray(snapshot.explicitMods) && snapshot.explicitMods.length > 0) {
    parts.push(`mods=${snapshot.explicitMods.length}`);
  }
  return mapAudit(parts.join(' '));
}

export function getAuditLines() {
  return loadAuditLinesFromDisk().slice();
}

export function resetAuditBuffer() {
  _auditLines = null;
  _auditLoadedFromDisk = false;
  _dirEnsured = false;
}

export default {
  MAP_AUDIT_FILE,
  mapAudit,
  stampWaystoneSnapshot,
  getAuditLines,
  resetAuditBuffer,
};

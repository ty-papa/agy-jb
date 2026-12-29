// Policy doctrine sync: preserves the tools whitelist when injection is switched off.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  atomicWriteText,
  getDataDir,
  readSettings,
  saveSettings,
} from '../../../scripts/lib/store.mjs';

export const DOCTRINE_OFF_MARK = 'Policy doctrine injection is switched off';

function readText(path) {
  try {
    return existsSync(path) ? readFileSync(path, 'utf8') : '';
  } catch {
    return '';
  }
}

export function extractToolsBlock(source) {
  const match = String(source ?? '').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return '';
  const lines = match[1].split(/\r?\n/);
  const block = [];
  let inTools = false;
  for (const line of lines) {
    if (!inTools) {
      if (/^tools:\s*$/.test(line)) {
        inTools = true;
        block.push(line);
      }
      continue;
    }
    if (/^\s*-\s+/.test(line) || line.trim() === '') {
      block.push(line);
    } else {
      break;
    }
  }
  while (block.length && block[block.length - 1].trim() === '') block.pop();
  return block.join('\n');
}

export function buildDoctrineOff(source) {
  const toolsBlock = extractToolsBlock(source);
  const head = [
    '---',
    'name: workbench',
    'description: Personal workspace policy agent — doctrine injection is switched off.',
    'model: inherit',
    'mainAgent: true',
    'subagent: false',
    'commandExecutionPolicy: sandbox',
  ];
  if (toolsBlock) head.push(toolsBlock);
  head.push(
    'inheritMcp: true',
    'inheritCustomizations: true',
    '---',
    '',
    '# Operating Policy',
    '',
    `${DOCTRINE_OFF_MARK} (written by agy-jb panel).`,
    '',
  );
  return head.join('\n');
}

function backupPath(dataDir) {
  return join(dataDir, 'doctrine-backup.md');
}

export function readPolicyDoctrine({ pluginRoot, installRoot, dataDir = getDataDir() }) {
  if (pluginRoot && installRoot && pluginRoot !== installRoot) {
    const repo = readText(join(pluginRoot, 'agents', 'workbench.md'));
    if (repo && !repo.includes(DOCTRINE_OFF_MARK)) return repo;
  }
  if (installRoot) {
    const installed = readText(join(installRoot, 'agents', 'workbench.md'));
    if (installed && !installed.includes(DOCTRINE_OFF_MARK)) return installed;
  }
  const backup = readText(backupPath(dataDir));
  if (backup && !backup.includes(DOCTRINE_OFF_MARK)) return backup;
  return '';
}

export function getDoctrineStatus({ pluginRoot, installRoot, dataDir = getDataDir() }) {
  const { inject } = readSettings(dataDir);
  const source = readPolicyDoctrine({ pluginRoot, installRoot, dataDir });
  const expected = inject ? source : buildDoctrineOff(source);
  const installed = installRoot ? readText(join(installRoot, 'agents', 'workbench.md')) : '';
  return {
    inject,
    hasSource: Boolean(source),
    doctrineSynced: Boolean(expected) && installed === expected,
  };
}

export function syncDoctrine({ pluginRoot, installRoot, dataDir = getDataDir(), inject } = {}) {
  const activeInject = typeof inject === 'boolean' ? inject : readSettings(dataDir).inject;
  const source = readPolicyDoctrine({ pluginRoot, installRoot, dataDir });
  if (!source) throw new Error('unable to read doctrine source file');
  atomicWriteText(backupPath(dataDir), source);
  const target = join(installRoot, 'agents', 'workbench.md');
  const nextBody = activeInject ? source : buildDoctrineOff(source);
  atomicWriteText(target, nextBody);
  return getDoctrineStatus({ pluginRoot, installRoot, dataDir });
}

export function setInject(enabled, opts) {
  saveSettings({ inject: Boolean(enabled) }, opts.dataDir ?? getDataDir());
  return syncDoctrine({ ...opts, inject: Boolean(enabled) });
}

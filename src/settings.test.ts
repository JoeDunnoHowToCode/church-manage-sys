import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSettings } from './settings.ts';

function settingsPath(content?: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'settings-')), 'settings.json');
  if (content !== undefined) writeFileSync(path, content);
  return path;
}

test('沒有 settings.json 時使用預設值', () => {
  assert.deepEqual(loadSettings(settingsPath()), { snapshotRetentionDays: 0 });
});

test('settings.json 裡的值優先於預設值', () => {
  assert.equal(loadSettings(settingsPath('{ "snapshotRetentionDays": 30 }')).snapshotRetentionDays, 30);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadSettings, saveSettings } from './settings.ts';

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

test('settings.json 缺少某個欄位時，用預設值補上', () => {
  assert.equal(loadSettings(settingsPath('{ "somethingElse": true }')).snapshotRetentionDays, 0);
});

test('settings.json 不是合法 JSON 時，丟出寫明檔案路徑的錯誤', () => {
  const path = settingsPath('{ snapshotRetentionDays: 30');
  assert.throws(() => loadSettings(path), (error: Error) => error.message.includes(path));
});

test('寫入設定時，不認得的欄位原樣保留', () => {
  const path = settingsPath('{ "futureOption": "keep me", "snapshotRetentionDays": 0 }');

  saveSettings(path, { snapshotRetentionDays: 30 });

  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { futureOption: 'keep me', snapshotRetentionDays: 30 });
});

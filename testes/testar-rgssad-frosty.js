'use strict';
/* Regressão Frosty Leaves (RPG Maker XP): Game.rgssad é onde mora todo
   o texto — não pode sair BAIXA/encrypted=false/0 strings, a proteção
   não é 'aberto' e Game.ini não é JSON. Fixture sintética em tmp. */
const fs = require('fs'); const os = require('os'); const path = require('path');
const assert = require('assert');
const { scanGame } = require('../src/scanner');
(async function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'frosty-rgssad-'));
  fs.writeFileSync(path.join(dir, 'Game.rgssad'),
    Buffer.concat([Buffer.from('RGSSAD\x00\x01', 'latin1'), Buffer.alloc(4096, 0x5a)]));
  fs.writeFileSync(path.join(dir, 'RGSS103J.dll'), Buffer.alloc(1024, 0));
  fs.writeFileSync(path.join(dir, 'Game.ini'), '[Game]\nLibrary=RGSS103J.dll\nScripts=Data\\Scripts.rxdata\nTitle=Fake\n');
  const r = await scanGame(dir);
  assert.strictEqual(r.engine.name, 'RPG Maker');
  assert.strictEqual(r.engine.backend, 'XP');
  assert.strictEqual(r.engine.protection.level, 'parcial', JSON.stringify(r.engine.protection));
  const arc = r.candidates.find(function (c) { return c.rel === 'Game.rgssad'; });
  assert.ok(arc, 'candidato Game.rgssad existe');
  assert.strictEqual(arc.category, 'ALTA');
  assert.strictEqual(arc.encrypted, true);
  assert.ok(/RGSSAD/.test(arc.format || ''), 'format=' + arc.format);
  assert.strictEqual(arc.estStrings, null);
  assert.deepStrictEqual(arc.samples, []);
  const ini = r.candidates.find(function (c) { return c.rel === 'Game.ini'; });
  assert.ok(!/JSON/.test(ini.format || ''), 'Game.ini format=' + ini.format);
  console.log('PASS rgssad-frosty: XP, arquivo ALTA criptografado, proteção parcial, INI não é JSON');
})().catch(function (e) { console.error('FAIL', e.message); process.exit(1); });

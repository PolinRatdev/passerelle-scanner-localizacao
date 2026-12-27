'use strict';
/* Regressão FL1 (Floral Aroma in the Shrine, RPG Maker XP): languages: []
   sem nota lia como "jogo sem línguas" — o texto mora no .rgssad
   criptografado, então [] é "não lido sem desempacotar". Fixture em tmp. */
const fs = require('fs'); const os = require('os'); const path = require('path');
const assert = require('assert');
const { scanGame } = require('../src/scanner');
(async function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'floral-rgssad-'));
  fs.writeFileSync(path.join(dir, 'Game.rgssad'),
    Buffer.concat([Buffer.from('RGSSAD\x00\x01', 'latin1'), Buffer.alloc(4096, 0x5a)]));
  fs.writeFileSync(path.join(dir, 'RGSS103J.dll'), Buffer.alloc(1024, 0));
  const r = await scanGame(dir);
  assert.strictEqual(r.engine.backend, 'XP');
  assert.deepStrictEqual(r.languages, []);
  assert.ok(/não determináveis sem desempacotar/.test(r.languagesNote || ''),
    'languagesNote=' + r.languagesNote);
  console.log('PASS rgssad-floral FL1: languages [] com nota "não lido sem desempacotar"');
})().catch(function (e) { console.error('FAIL', e.message); process.exit(1); });

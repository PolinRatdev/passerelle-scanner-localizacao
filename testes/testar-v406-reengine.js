'use strict';
/* Testes SF1/SF2 do Estudo nº 9 (Street Fighter 6 demo): RE Engine
   não tinha detector — re_chunk_000.pak (KPKA) caía em
   "desconhecido" e o formatdetect chamava o .pak da Capcom de
   Unreal legado, recomendando repak/FModel. Fixtures sintéticas;
   nenhum texto de jogo.
   Uso: node testes/testar-v406-reengine.js (sai 1 se falhar) */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const detectors = require('../src/detectors');
const formatdetect = require('../src/formatdetect');
const gamedetect = require('../src/gamedetect');
const scanner = require('../src/scanner');

let total = 0, passed = 0;
function check(name, fn) {
  total++;
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}
function tmpGame(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sf-re-'));
  Object.keys(files).forEach(function (rel) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, files[rel]);
  });
  return dir;
}
function kpkaPak(entryCount, version) {
  const buf = Buffer.alloc(16 + entryCount * 48 + 64);
  buf.write('KPKA', 0, 'latin1');
  buf.writeUInt32LE(version == null ? 4 : version, 4);
  buf.writeUInt32LE(entryCount, 8);
  buf.writeUInt32LE(0x45a3f3bb, 12);
  return buf;
}

check('SF1: re_chunk_000.pak KPKA detecta RE Engine com certeza', function () {
  const dir = tmpGame({ 're_chunk_000.pak': kpkaPak(10), 'Jogo.exe': Buffer.from('MZ') });
  const r = detectors.detect(dir);
  assert.strictEqual(r.winner.id, 're-engine');
  assert.strictEqual(r.confidence, 'certeza');
  assert.strictEqual(r.winner.backend, 'PAK RE Engine (KPKA v4)');
  assert.strictEqual(r.winner.version, null); // versão do contêiner != versão do motor
  assert.strictEqual(r.protection.level, 'parcial');
  const g = gamedetect.detectGameEngine(dir);
  assert.strictEqual(g.engine, 'RE Engine (Capcom)');
  const locs = gamedetect.findTextLocations(dir, g.engine);
  assert.strictEqual(locs.length, 1);
  assert.strictEqual(locs[0].kind, 're-pak');
});

check('SF1: magia KPKA prova mesmo sem nome re_chunk', function () {
  const dir = tmpGame({ 'dados.pak': kpkaPak(3) });
  const r = detectors.detect(dir);
  assert.strictEqual(r.winner.id, 're-engine');
  assert.strictEqual(r.winner.definitive, true);
});

check('SF1: nome re_chunk sem magia não vira certeza', function () {
  const dir = tmpGame({ 're_chunk_000.pak': Buffer.from('lixo sem magia nenhuma......') });
  const r = detectors.detect(dir);
  assert.ok(!r.winner || r.confidence !== 'certeza', JSON.stringify(r.confidence));
  if (r.winner && r.winner.id === 're-engine') {
    assert.ok(r.winner.warnings.length > 0);
  }
});

check('SF2: formatdetect não chama .pak KPKA de Unreal', function () {
  const dir = tmpGame({
    're_chunk_000.pak': kpkaPak(10),
    're_chunk_000.pak.patch_001.pak': kpkaPak(2)
  });
  const r = formatdetect.detectFolder(dir);
  assert.strictEqual(r.containers.pak, 2);
  assert.strictEqual(r.containers.reEnginePak, 2);
  assert.strictEqual(r.route.kind, 're-engine-pak');
  assert.ok(!/repak ou FModel/.test(r.route.steps.join(' ')), r.route.steps.join(' '));
  const one = formatdetect.classifyUassetFile(path.join(dir, 're_chunk_000.pak'));
  assert.strictEqual(one.format, 'nao-uasset');
  assert.ok(/RE Engine/.test(one.reason) && /NÃO é Unreal/.test(one.reason), one.reason);
});

check('SF2: .pak sem KPKA segue rota Unreal legada', function () {
  const dir = tmpGame({ 'Jogo-Windows.pak': Buffer.alloc(1024) });
  const r = formatdetect.detectFolder(dir);
  assert.strictEqual(r.containers.reEnginePak, 0);
  assert.strictEqual(r.route.kind, 'none');
  assert.ok(/Unreal/.test(r.route.steps.join(' ')));
});


check('SF3: detectMagic KPKA não vira AES/ilegível', function () {
  const m = scanner.detectMagic(kpkaPak(2), Buffer.alloc(0), '.pak');
  assert.strictEqual(m.format, 'PAK RE Engine (KPKA)');
  assert.ok(!/AES/.test(m.note), m.note);
});

(async function () {
  total++;
  try {
    const dir = tmpGame({ 're_chunk_000.pak': kpkaPak(10), 'Jogo.exe': Buffer.from('MZ') });
    const r = await scanner.scanGame(dir);
    assert.strictEqual(r.engine.id, 're-engine');
    const types = r.risks.map(function (x) { return x.type; });
    assert.ok(types.indexOf('criptografia') === -1, types.join(','));
    assert.ok(types.indexOf('sem-pipeline') === -1, types.join(','));
    assert.ok(types.indexOf('linguas-embutidas') !== -1, types.join(','));
    const pak = r.candidates.find(function (c) { return c.rel === 're_chunk_000.pak'; });
    assert.strictEqual(pak.format, 'PAK RE Engine (KPKA)');
    assert.ok(!pak.encrypted);
    assert.ok(/RE Engine/.test(r.toSend[0].why), r.toSend[0].why);
    assert.strictEqual(r.effort.unknown, true); // esforço honesto: desconhecido até extrair
    passed++; console.log('  PASS SF3/SF5: scanGame RE Engine sem AES/sem-pipeline, esforço honesto');
  } catch (e) { console.log('  FAIL SF3/SF5 scanGame — ' + e.message); }
  console.log('testar-v406-reengine: ' + passed + '/' + total + ' PASS');
  process.exit(passed === total ? 0 : 1);
})();

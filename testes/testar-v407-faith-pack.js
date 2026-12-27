'use strict';
/* Testes FF1–FF5 do Estudo nº 10 (Final Fantasy XVI demo): a Faith
   Engine (Square Enix) não tinha detector — os .pac PACK em data/
   caíam em "desconhecido", o formatdetect ignorava os pacotes, o
   findTextLocations vinha vazio e o scan chamava tudo de BAIXA sem
   formato, com risco falso de sem-pipeline e languages [] ao lado de
   14 pacotes de texto nomeados por língua. Fixtures sintéticas;
   nenhum texto de jogo.
   Uso: node testes/testar-v407-faith-pack.js (sai 1 se falhar) */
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-faith-'));
  Object.keys(files).forEach(function (rel) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, files[rel]);
  });
  return dir;
}
/* .pac PACK sintético com header coerente: magia + headerSize +
   numFiles + packSize == tamanho do arquivo e índice de 56 B/arquivo
   dentro do header (a validação estrutural do detector FF1). */
function faithPac(entryCount) {
  const headerSize = 0x400 + entryCount * 56;
  const buf = Buffer.alloc(headerSize + 256);
  buf.write('PACK', 0, 'latin1');
  buf.writeUInt32LE(headerSize, 4);
  buf.writeUInt32LE(entryCount, 8);
  buf.writeBigUInt64LE(BigInt(buf.length), 16);
  return buf;
}
function faithGame() {
  return tmpGame({
    'ffxvi_demo.exe': Buffer.from('MZ'),
    'data/0000.pac': faithPac(10),
    'data/0001.en.pac': faithPac(329),
    'data/0001.pb.pac': faithPac(329),
    'data/0002.en.pac': faithPac(20)
  });
}

check('FF1: .pac PACK em data/ detecta Faith Engine com certeza', function () {
  const dir = faithGame();
  const r = detectors.detect(dir);
  assert.strictEqual(r.winner.id, 'faith-engine');
  assert.strictEqual(r.confidence, 'certeza');
  assert.strictEqual(r.winner.definitive, true);
  assert.strictEqual(r.winner.backend, 'PAC Faith Engine (PACK/GDeflate)');
  assert.strictEqual(r.winner.version, null); // contêiner != versão do motor
  assert.strictEqual(r.protection.level, 'parcial');
  assert.deepStrictEqual(
    r.winner.paths.textPacs.map(function (x) { return x.code; }).sort(),
    ['en', 'pb']);
  assert.deepStrictEqual(
    r.winner.paths.voicePacs.map(function (x) { return x.code; }),
    ['en']);
  assert.ok(r.winner.warnings.some(function (w) {
    return /presente não é língua traduzida/.test(w);
  }), r.winner.warnings.join(' | '));
  const g = gamedetect.detectGameEngine(dir);
  assert.strictEqual(g.engine, 'Faith Engine (Square Enix)');
  const locs = gamedetect.findTextLocations(dir, g.engine);
  assert.strictEqual(locs.length, 2);
  assert.ok(locs.every(function (l) { return l.kind === 'faith-pac'; }));
  assert.ok(locs.some(function (l) { return /0001\.pb\.pac$/.test(l.path); }));
});

check('FF1: magia PACK prova mesmo sem layout data/NNNN', function () {
  const dir = tmpGame({ 'dados.pac': faithPac(3) });
  const r = detectors.detect(dir);
  assert.strictEqual(r.winner.id, 'faith-engine');
  assert.strictEqual(r.winner.definitive, true);
});

check('FF1: nome data/NNNN.pac sem magia não vira certeza', function () {
  const dir = tmpGame({
    'data/0001.pb.pac': Buffer.from('lixo sem magia nenhuma......')
  });
  const r = detectors.detect(dir);
  assert.ok(!r.winner || r.confidence !== 'certeza', JSON.stringify(r.confidence));
  if (r.winner && r.winner.id === 'faith-engine') {
    assert.ok(r.winner.warnings.length > 0);
  }
});

check('FF2: formatdetect conta .pac PACK e não chama de Unreal', function () {
  const dir = faithGame();
  const r = formatdetect.detectFolder(dir);
  assert.strictEqual(r.containers.faithPac, 4);
  assert.strictEqual(r.containers.pac, 4);
  assert.strictEqual(r.route.kind, 'faith-pac');
  assert.ok(!/repak ou FModel/.test(r.route.steps.join(' ')), r.route.steps.join(' '));
  const one = formatdetect.classifyUassetFile(path.join(dir, 'data/0001.pb.pac'));
  assert.strictEqual(one.format, 'nao-uasset');
  assert.ok(/Faith Engine/.test(one.reason) && /NÃO é Unreal/.test(one.reason), one.reason);
});

check('FF3: detectMagic PACK não vira AES/ilegível', function () {
  const m = scanner.detectMagic(faithPac(2), Buffer.alloc(0), '.pac');
  assert.strictEqual(m.format, 'PAC Faith Engine (PACK)');
  assert.ok(!/AES/.test(m.note), m.note);
});

(async function () {
  total++;
  try {
    const dir = faithGame();
    const r = await scanner.scanGame(dir);
    assert.strictEqual(r.engine.id, 'faith-engine');
    const types = r.risks.map(function (x) { return x.type; });
    assert.ok(types.indexOf('criptografia') === -1, types.join(','));
    assert.ok(types.indexOf('sem-pipeline') === -1, types.join(','));
    assert.ok(types.indexOf('linguas-embutidas') !== -1, types.join(','));
    const pb = r.candidates.find(function (c) { return c.rel === 'data/0001.pb.pac'; });
    assert.strictEqual(pb.format, 'PAC Faith Engine (PACK)');
    assert.strictEqual(pb.category, 'MÉDIA');
    assert.strictEqual(pb.estStrings, null); // não contável sem extrair
    assert.ok(!pb.encrypted);
    const codes = r.languages.map(function (l) { return l.code; }).sort();
    assert.deepStrictEqual(codes, ['en', 'pt-BR']);
    const pt = r.languages.find(function (l) { return l.code === 'pt-BR'; });
    assert.strictEqual(pt.filled, null); // presente != traduzido
    assert.ok(/cobertura não lida/.test(pt.source), pt.source);
    assert.ok(r.toSend.some(function (s) {
      return s.rel === 'data/0001.pb.pac' && /Faith Engine/.test(s.why);
    }), JSON.stringify(r.toSend));
    assert.strictEqual(r.effort.unknown, true); // esforço honesto
    passed++; console.log('  PASS FF3/FF4/FF5: scanGame Faith sem AES/sem-pipeline, línguas declaradas sem cobertura inventada, esforço honesto');
  } catch (e) { console.log('  FAIL FF3/FF4/FF5 scanGame — ' + e.message); }
  console.log('testar-v407-faith-pack: ' + passed + '/' + total + ' PASS');
  process.exit(passed === total ? 0 : 1);
})();

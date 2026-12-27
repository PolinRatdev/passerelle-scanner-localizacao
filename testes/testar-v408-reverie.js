'use strict';
/* Testes RK1–RK2 do Estudo nº 11 (Reverie Knights Tactics: Prologue,
   demo Unity Mono): o único ALTA era StreamingAssets/GoogleDocs.json,
   config OAuth com client_secret embutido — a amostra do relatório
   exibia o segredo, o arquivo entrava na lista de envio e, como
   "texto solto", derrubava o esforço para "Pequeno, 35 strings"
   ao lado de 4.963 chaves reais dentro dos .assets.
   RK1: config com credencial vira BAIXA, sem amostra, fora de
   esforço/envio. RK2: contêiner não amostrado + texto solto abaixo
   do piso não sustenta estimativa (família do SA2, estudo nº 7).
   Fixtures sintéticas; nenhum texto/segredo de jogo.
   Uso: node testes/testar-v408-reverie.js (sai 1 se falhar) */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const scanner = require('../src/scanner');

let total = 0, passed = 0;
function check(name, fn) {
  total++;
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}
function tmpGame(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rk-reverie-'));
  Object.keys(files).forEach(function (rel) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, files[rel]);
  });
  return dir;
}
const FAKE_SECRET = 'segredo-falso-de-teste-1234';
function reverieGame() {
  return tmpGame({
    'Jogo.exe': Buffer.from('MZ'),
    'Jogo_Data/app.info': 'Estudio\nJogo',
    'Jogo_Data/globalgamemanagers': Buffer.concat([
      Buffer.from('2019.4.28f1\0'), Buffer.alloc(4096)]),
    'Jogo_Data/resources.assets': Buffer.alloc(300000, 7),
    'Jogo_Data/Managed/Assembly-CSharp.dll': Buffer.from('MZ'),
    'Jogo_Data/StreamingAssets/GoogleDocs.json': JSON.stringify({
      installed: { client_id: 'x.apps.googleusercontent.com',
        client_secret: FAKE_SECRET } })
  });
}

check('RK1: credentialReason detecta segredo e ignora texto comum', function () {
  assert.ok(scanner.credentialReason(
    '{"client_secret":"' + FAKE_SECRET + '"}'));
  assert.ok(scanner.credentialReason(
    '-----BEGIN PRIVATE KEY-----'));
  assert.strictEqual(scanner.credentialReason(
    '{"dialogo":"A senha da porta é abracadabra, viajante."}'), null);
  assert.strictEqual(scanner.credentialReason(''), null);
});

(async function () {
  total++;
  try {
    const r = await scanner.scanGame(reverieGame());
    const cred = r.candidates.find(function (c) {
      return /GoogleDocs\.json$/.test(c.rel);
    });
    assert.ok(cred, 'candidato GoogleDocs presente');
    assert.strictEqual(cred.category, 'BAIXA', cred.category);
    assert.deepStrictEqual(cred.samples, []);
    assert.ok(/credencial/.test(cred.toolNote || ''), cred.toolNote);
    assert.ok(!JSON.stringify(r).includes(FAKE_SECRET),
      'segredo vazou no relatório');
    assert.ok(!r.toSend.some(function (s) {
      return /GoogleDocs\.json$/.test(s.rel);
    }), 'credencial na lista de envio');
    // RK2: esforço honesto com contêiner por extrair
    assert.strictEqual(r.effort.unknown, true, JSON.stringify(r.effort));
    assert.strictEqual(r.effort.totalStrings, null);
    assert.ok(!/rápida/.test(r.effort.note), r.effort.note);
    passed++;
    console.log('  PASS RK1/RK2: scanGame sem vazar segredo, esforço desconhecido até extrair');
  } catch (e) { console.log('  FAIL RK1/RK2 scanGame — ' + e.message); }

  total++;
  try {
    // RK2 sem credencial: config solta pequena + contêiner grande
    const dir = tmpGame({
      'Jogo_Data/resources.assets': Buffer.alloc(300000, 7),
      'Jogo_Data/StreamingAssets/config.json':
        JSON.stringify({ volume: 1, qualidade: 'alta' }, null, 2)
    });
    const r = await scanner.scanGame(dir);
    assert.strictEqual(r.effort.unknown, true, JSON.stringify(r.effort));
    assert.strictEqual(r.effort.basis,
      'conteiner-texto-solto-insuficiente', JSON.stringify(r.effort));
    passed++;
    console.log('  PASS RK2: config solta pequena não vira esforço Pequeno com contêiner presente');
  } catch (e) { console.log('  FAIL RK2 config solta — ' + e.message); }

  console.log('testar-v408-reverie: ' + passed + '/' + total + ' PASS');
  process.exit(passed === total ? 0 : 1);
})();

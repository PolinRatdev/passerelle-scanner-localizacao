'use strict';
/* Testes v4.0.1 — itens N1/N2/N6/N9 do dogfooding do Scanner na
   demo real de um jogo comercial (20/12/2026, equipe do projeto):
   N1 Engine/CrashReportClient não é segundo jogo + veredito
      unificado caminho rápido × detect completo;
   N2 versão UE X.Y.Z, geração provável declarada (pak/TOC),
      version null sem leitura, instrução FModel/UnrealReZen;
   N6 formatdetect reconhece contêiner IoStore na pasta e
      classifyUassetFile tem guarda de extensão;
   N9 inventários declaram omissão por profundidade.
   Fixtures 100% sintéticas em /tmp — nenhum arquivo da demo.
   Uso: node testes/testar-v401-deteccao.js (sai 1 se falhar) */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const detectors = require('../src/detectors');
const gamedetect = require('../src/gamedetect');
const fd = require('../src/formatdetect');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v401-'));
let total = 0, passed = 0;
function check(name, fn) {
  total++;
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}
function w(rel, content) {
  const p = path.join(tmp, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}
/* .pak sintético: enchimento + flag 0 + magic + versão do formato. */
function fakePak(formatVersion) {
  const buf = Buffer.alloc(64);
  Buffer.from([0xE1, 0x12, 0x6F, 0x5A]).copy(buf, 56);
  buf.writeUInt32LE(formatVersion, 60);
  return buf;
}
/* .utoc sintético: magic de 16 bytes + byte de versão do TOC. */
function fakeUtoc(tocVersion) {
  const buf = Buffer.alloc(144);
  buf.write('-==--==--==--==-', 0, 'latin1');
  buf[16] = tocVersion;
  buf.writeUInt32LE(144, 20);
  return buf;
}
const NO_PARENTS = { checkParents: false };

console.log('[N1] Layout UE padrão: XYZ + Engine/CrashReportClient');
w('jogo-sintetico-iostore/XYZ/Content/Paks/XYZ-Windows.pak', fakePak(11));
w('jogo-sintetico-iostore/XYZ/Content/Paks/XYZ-Windows.utoc', fakeUtoc(5));
w('jogo-sintetico-iostore/XYZ/Content/Paks/XYZ-Windows.ucas', Buffer.alloc(64));
w('jogo-sintetico-iostore/XYZ/Content/Paks/global.utoc', fakeUtoc(5));
w('jogo-sintetico-iostore/XYZ/Content/Paks/global.ucas', Buffer.alloc(64));
w('jogo-sintetico-iostore/XYZ/Binaries/Win64/XYZ-Win64-Shipping.exe',
  Buffer.from('MZ executável sintético, sem string de versão'));
w('jogo-sintetico-iostore/Engine/Programs/CrashReportClient/Content/Paks/CrashReportClient.pak',
  fakePak(11));
w('jogo-sintetico-iostore/Engine/Programs/CrashReportClient/Binaries/Win64/CrashReportClient.exe',
  Buffer.from('MZ'));
w('jogo-sintetico-iostore/Engine/Extras/Redist/en-us/prereq.txt', 'redist');
const XYZ = path.join(tmp, 'jogo-sintetico-iostore');

check('detect completo: detectado, NÃO pasta-mãe', function () {
  const r = detectors.detect(XYZ, NO_PARENTS);
  assert.strictEqual(r.status, 'detectado', r.status + ' ' + r.message);
  assert.strictEqual(r.winner.id, 'unreal');
  assert.strictEqual(r.needsConfirmation, false);
  assert.ok(!r.subfolderHints.some(function (h) { return h.folder === 'Engine'; }),
    JSON.stringify(r.subfolderHints));
});
check('contagem de contêineres exclui o CrashReportClient (5, não 6)', function () {
  const r = detectors.detect(XYZ, NO_PARENTS);
  assert.ok(r.winner.evidence.some(function (e) {
    return /^5 contêiner\(es\) em Content\/Paks/.test(e);
  }), JSON.stringify(r.winner.evidence));
  assert.ok(r.winner.paths.paks.endsWith(path.join('XYZ', 'Content', 'Paks')),
    r.winner.paths.paks);
});
check('isNonGamePath cobre crash, Engine/Programs e Engine/Extras/Redist', function () {
  assert.strictEqual(detectors.isNonGamePath(
    'Engine/Programs/CrashReportClient/Content/Paks/CrashReportClient.pak'), true);
  assert.strictEqual(detectors.isNonGamePath('Engine/Programs/UnrealPak/x.pak'), true);
  assert.strictEqual(detectors.isNonGamePath('Engine/Extras/Redist/en-us/x.txt'), true);
  assert.strictEqual(detectors.isNonGamePath('XYZ/Content/Paks/XYZ-Windows.pak'), false);
  assert.strictEqual(detectors.isNonGamePath('Engine/Content/Paks/Jogo.pak'), false);
});
check('subpasta que só detecta via CrashReportClient não vira hint', function () {
  w('so-crash/Jogo/Content/Paks/jogo.pak', fakePak(11));
  w('so-crash/Jogo/Content/Paks/jogo.utoc', fakeUtoc(5));
  w('so-crash/Jogo/Content/Paks/jogo.ucas', Buffer.alloc(64));
  w('so-crash/Relatorios/CrashReportClient/Content/Paks/CrashReportClient.pak',
    fakePak(11));
  const r = detectors.detect(path.join(tmp, 'so-crash'), NO_PARENTS);
  assert.strictEqual(r.status, 'detectado', r.status + ' ' + r.message);
  assert.ok(!r.subfolderHints.some(function (h) { return h.folder === 'Relatorios'; }),
    JSON.stringify(r.subfolderHints));
});
check('veredito unificado: gamedetect == detectors (status/confiança/confirmação)', function () {
  const completo = detectors.detect(XYZ, NO_PARENTS);
  const rapido = gamedetect.detectGameEngine(XYZ);
  assert.strictEqual(rapido.status, completo.status);
  assert.strictEqual(rapido.confidenceLevel, completo.confidence);
  assert.strictEqual(rapido.needsConfirmation, completo.needsConfirmation);
  assert.strictEqual(rapido.engine, 'Unreal Engine');
  assert.strictEqual(rapido.backend, 'IoStore (Zen)');
  assert.ok(rapido.paths.paks.endsWith(path.join('XYZ', 'Content', 'Paks')),
    rapido.paths.paks);
});

console.log('[N2] Versão UE: leitura, provável declarada, instrução');
w('ue-xyz/Game/Content/Paks/pakchunk0.pak', fakePak(11));
w('ue-xyz/Game/Binaries/Win64/Jogo-Win64-Shipping.exe',
  Buffer.from('MZ....++UE5+Release-5.0.3....'));
check('regex captura X.Y.Z completo (5.0.3)', function () {
  const r = detectors.detect(path.join(tmp, 'ue-xyz'), NO_PARENTS);
  assert.strictEqual(r.winner.version, '5.0.3');
  assert.ok(/UE5\+Release-5\.0\.3/.test(r.winner.versionSource || ''));
  assert.strictEqual(r.winner.versionProbable, null);
});
w('ue-xy/Game/Content/Paks/pakchunk0.pak', fakePak(11));
w('ue-xy/Game/Binaries/Win64/Jogo-Win64-Shipping.exe',
  Buffer.from('MZ....++UE4+Release-4.27....'));
check('regex continua capturando X.Y (4.27)', function () {
  const r = detectors.detect(path.join(tmp, 'ue-xy'), NO_PARENTS);
  assert.strictEqual(r.winner.version, '4.27');
});
check('sem string + pak v11 + TOC v5: provável UE5.x declarado, version null', function () {
  const r = detectors.detect(XYZ, NO_PARENTS);
  assert.strictEqual(r.winner.version, null);
  assert.strictEqual(r.winner.versionSource, null);
  assert.strictEqual(r.winner.versionProbable, 'UE5.x');
  assert.ok(/TOC v5/.test(r.winner.versionProbableSource || ''),
    r.winner.versionProbableSource);
  assert.ok(/pak v11/.test(r.winner.versionProbableSource || ''),
    r.winner.versionProbableSource);
  assert.ok(r.winner.warnings.some(function (x) {
    return /provável/i.test(x) && /FModel\/UnrealReZen/.test(x);
  }), JSON.stringify(r.winner.warnings));
  const rapido = gamedetect.detectGameEngine(XYZ);
  assert.strictEqual(rapido.version, null);
  assert.strictEqual(rapido.versionProbable, 'UE5.x');
});
w('ue-so-pak11/Game/Content/Paks/pakchunk0.pak', fakePak(11));
check('só pak v11: faixa honesta UE4.26+ ou UE5.x (não afirma UE5)', function () {
  const r = detectors.detect(path.join(tmp, 'ue-so-pak11'), NO_PARENTS);
  assert.strictEqual(r.winner.version, null);
  assert.strictEqual(r.winner.versionProbable, 'UE4.26+ ou UE5.x');
  assert.ok(/não distingue UE4 de UE5/.test(r.winner.versionProbableSource || ''));
});
w('ue-toc3/Game/Content/Paks/pakchunk0.utoc', fakeUtoc(3));
w('ue-toc3/Game/Content/Paks/pakchunk0.ucas', Buffer.alloc(64));
check('TOC v3 sem pak: provável UE4.27 ou UE5 inicial', function () {
  const r = detectors.detect(path.join(tmp, 'ue-toc3'), NO_PARENTS);
  assert.strictEqual(r.winner.version, null);
  assert.strictEqual(r.winner.versionProbable, 'UE4.27 ou UE5.x inicial');
  assert.strictEqual(r.winner.backend, 'IoStore (Zen)');
});
w('ue-sem-pista/Game/Content/Paks/pakchunk0.utoc', Buffer.alloc(64));
w('ue-sem-pista/Game/Content/Paks/pakchunk0.ucas', Buffer.alloc(64));
check('sem string e sem pista: instrução explícita FModel/UnrealReZen', function () {
  const r = detectors.detect(path.join(tmp, 'ue-sem-pista'), NO_PARENTS);
  assert.strictEqual(r.winner.version, null);
  assert.strictEqual(r.winner.versionProbable, null);
  assert.strictEqual(r.winner.versionProbableSource, null);
  assert.ok(r.winner.warnings.some(function (x) {
    return /Declare a versão no FModel\/UnrealReZen/.test(x);
  }), JSON.stringify(r.winner.warnings));
});

console.log('[N6] formatdetect: contêiner na pasta + guarda de extensão');
w('trio/XYZ/Content/Paks/XYZ-Windows.pak', fakePak(11));
w('trio/XYZ/Content/Paks/XYZ-Windows.utoc', fakeUtoc(5));
w('trio/XYZ/Content/Paks/XYZ-Windows.ucas', Buffer.alloc(64));
check('pasta só com o trio: Zen/IoStore afirmado, rota FModel→UnrealReZen', function () {
  const r = fd.detectFolder(path.join(tmp, 'trio'));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.total, 0);
  assert.strictEqual(r.iostore, true);
  assert.deepStrictEqual(
    [r.containers.utoc, r.containers.ucas, r.containers.pak], [1, 1, 1]);
  assert.strictEqual(r.route.kind, 'iostore-container');
  assert.ok(/IoStore \(Zen\)/.test(r.route.title), r.route.title);
  const texto = r.route.steps.join(' ');
  assert.ok(/FModel/.test(texto) && /UnrealReZen/.test(texto), texto);
  assert.ok(!/Confira se a pasta/.test(texto), texto);
});
check('classify em .pak/.utoc/.ucas nunca diz zen: nao-uasset com motivo', function () {
  for (const rel of ['trio/XYZ/Content/Paks/XYZ-Windows.pak',
      'trio/XYZ/Content/Paks/XYZ-Windows.utoc',
      'trio/XYZ/Content/Paks/XYZ-Windows.ucas']) {
    const r = fd.classifyUassetFile(path.join(tmp, rel));
    assert.strictEqual(r.format, 'nao-uasset', rel + ' → ' + r.format);
    assert.ok(/contêiner/i.test(r.reason), r.reason);
  }
});
check('classify continua classificando .uasset/.umap de verdade', function () {
  const zen = Buffer.alloc(64);
  w('assets/Zen.uasset', zen);
  const legado = Buffer.alloc(64);
  legado.writeUInt32LE(0x9e2a83c1, 0);
  w('assets/Mapa.umap', legado);
  assert.strictEqual(fd.classifyUassetFile(path.join(tmp, 'assets/Zen.uasset')).format, 'zen');
  assert.strictEqual(fd.classifyUassetFile(path.join(tmp, 'assets/Mapa.umap')).format, 'legacy');
});
check('contêiner do CrashReportClient sozinho não afirma Zen do jogo', function () {
  w('so-crash-fmt/Engine/Programs/CrashReportClient/Content/Paks/CrashReportClient.pak',
    fakePak(11));
  const r = fd.detectFolder(path.join(tmp, 'so-crash-fmt'));
  assert.strictEqual(r.iostore, false);
  assert.strictEqual(r.containers.total, 0);
  assert.strictEqual(r.route.kind, 'none');
});

console.log('[N1/N9] Pasta vazia/inexistente e omissão por profundidade');
fs.mkdirSync(path.join(tmp, 'vazia'));
check('caminho rápido em pasta vazia: retorno honesto, sem exceção', function () {
  const d = gamedetect.detectGameEngine(path.join(tmp, 'vazia'));
  assert.strictEqual(d.status, 'desconhecido');
  assert.strictEqual(d.engine, 'Desconhecida');
  assert.strictEqual(d.needsConfirmation, true);
  assert.ok(/vazia/i.test(d.warnings.join(' ')), JSON.stringify(d.warnings));
  assert.ok(d.paths && d.paths.paks === null);
});
check('caminho rápido em pasta inexistente: retorno honesto, sem exceção', function () {
  const d = gamedetect.detectGameEngine(path.join(tmp, 'nao-existe'));
  assert.strictEqual(d.status, 'desconhecido');
  assert.strictEqual(d.detectError, 'no-folder');
  assert.strictEqual(d.confidenceLevel, 'nenhuma');
  assert.deepStrictEqual(gamedetect.findTextLocations(path.join(tmp, 'nao-existe')), []);
});
check('detectInstalledGames preserva detectError no-folder', function () {
  const r = gamedetect.detectInstalledGames([
    { appid: 1, name: 'Sumiu', installdir: 'sumiu',
      fullPath: path.join(tmp, 'nao-existe') }]);
  assert.strictEqual(r[0].engine, 'Desconhecida');
  assert.strictEqual(r[0].detectError, 'no-folder');
});
w('fundo/a/b/c/d/e/f/g/fundo.txt', 'fundo');
w('fundo/raiz.txt', 'raiz');
check('limitedInventory declara omissão por profundidade', function () {
  const inv = detectors.limitedInventory(path.join(tmp, 'fundo'));
  assert.strictEqual(inv.depthOmitted, true);
  assert.strictEqual(inv.depthLimited, true);
  assert.strictEqual(inv.truncated, false);
  assert.ok(/profundidade/.test(inv.inventoryNote || ''), inv.inventoryNote);
  assert.ok(!inv.files.some(function (f) { return /fundo\.txt$/.test(f.rel); }));
});
check('quickFileList declara omissão sem deixar de ser array', function () {
  const list = gamedetect.quickFileList(path.join(tmp, 'fundo'));
  assert.ok(Array.isArray(list));
  assert.strictEqual(list.depthOmitted, true);
  assert.strictEqual(list.depthLimited, true);
  assert.ok(/profundidade/.test(list.inventoryNote || ''), list.inventoryNote);
  assert.ok(list.some(function (f) { return f.rel === 'raiz.txt'; }));
});
check('detect() expõe inventoryNote/depthOmitted mantendo filesScanned/truncated', function () {
  const r = detectors.detect(path.join(tmp, 'fundo'), NO_PARENTS);
  assert.strictEqual(r.depthOmitted, true);
  assert.strictEqual(r.depthLimited, true);
  assert.ok(/profundidade/.test(r.inventoryNote || ''), r.inventoryNote);
  assert.strictEqual(typeof r.filesScanned, 'number');
  assert.strictEqual(r.truncated, false);
  const rapido = gamedetect.detectGameEngine(path.join(tmp, 'fundo'));
  assert.strictEqual(rapido.depthOmitted, true);
  assert.ok(/profundidade/.test(rapido.inventoryNote || ''));
});
check('inventário raso completo não inventa omissão', function () {
  const inv = detectors.limitedInventory(path.join(tmp, 'trio'));
  assert.strictEqual(inv.depthOmitted, false);
  assert.strictEqual(inv.inventoryNote, null);
});

console.log('\n' + passed + '/' + total + ' testes PASS');
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignora */ }
process.exitCode = passed === total ? 0 : 1;

'use strict';
/* Testes do registro de detectores (src/detectors.js) — v4.0.0.
   Porta os 15 testes do protótipo da pesquisa de 20/12/2026
   (pesquisa-detector-prototipo/testar-prototipo.js) e acrescenta:
   os motores novos, armadilhas de falso positivo, os 3 eixos
   (motor × invólucro × proteção), versão sempre com fonte,
   package.nw/.love pelo índice do ZIP, pasta errada (dica de pai),
   o adaptador detectEngine e o retorno enriquecido do gamedetect.
   Só Node, sem rede, sem jogo real: pastas falsas + /tmp.
   Uso: node testes/testar-detectors.js (sai com código 1 se falhar) */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const detectors = require('../src/detectors');
const { detect } = detectors;
const { detectEngine } = require('../src/scanner');
const gamedetect = require('../src/gamedetect');

const base = path.join(__dirname);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'detectors-'));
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
/* ZIP mínimo (stored, sem compressão) só para testar a leitura do
   índice central — o detector nunca extrai, então CRC não importa. */
function fakeZip(names) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const name of names) {
    const nb = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30 + nb.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(nb.length, 26);
    nb.copy(local, 30);
    locals.push(local);
    const central = Buffer.alloc(46 + nb.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(nb.length, 28);
    central.writeUInt32LE(offset, 42);
    nb.copy(central, 46);
    centrals.push(central);
    offset += local.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat(locals.concat([centralBuf, eocd]));
}
const NO_PARENTS = { checkParents: false };

console.log('[1] Jogos falsos existentes (portados do protótipo)');
for (const [dir, id] of [['jogo-falso-ue5', 'unreal'], ['jogo-falso-unity', 'unity'],
    ['jogo-falso-godot', 'godot'], ['jogo-falso-renpy', 'renpy'],
    ['jogo-falso-rpgmaker', 'rpgmaker']]) {
  check(dir + ' detecta ' + id, function () {
    const r = detect(path.join(base, dir), NO_PARENTS);
    assert.strictEqual(r.winner && r.winner.id, id,
      JSON.stringify(r.candidates.map(function (c) { return [c.id, c.score]; })));
  });
}
check('godot falso (major=0) não inventa versão e avisa', function () {
  const r = detect(path.join(base, 'jogo-falso-godot'), NO_PARENTS);
  assert.strictEqual(r.winner.version, null);
  assert.ok(r.winner.warnings.length > 0);
  assert.strictEqual(r.confidence, 'certeza', 'magic GDPC continua definitivo');
});
check('.utoc não prova UE5: backend IoStore, versão null', function () {
  const r = detect(path.join(base, 'jogo-falso-ue5'), NO_PARENTS);
  assert.strictEqual(r.winner.backend, 'IoStore (Zen)');
  assert.strictEqual(r.winner.version, null);
  assert.ok(!/UE5/.test(r.winner.version || ''));
});
check('unity: versão com fonte (globalgamemanagers), backend Mono', function () {
  const r = detect(path.join(base, 'jogo-falso-unity'), NO_PARENTS);
  assert.strictEqual(r.winner.version, '2022.3.10f1');
  assert.strictEqual(r.winner.versionSource, 'globalgamemanagers');
  assert.strictEqual(r.winner.backend, 'Mono');
});
check('rpg maker MZ sobe para alta (não mais média sempre)', function () {
  const r = detect(path.join(base, 'jogo-falso-rpgmaker'), NO_PARENTS);
  assert.strictEqual(r.confidence, 'alta');
  assert.strictEqual(r.winner.backend, 'MZ');
});

console.log('[2] Armadilhas de falso positivo (portadas + novas)');
w('armadilha/dados.pak', Buffer.from('PK\x03\x04 zip disfarçado'));
w('armadilha/data/config.json', '{"volume":5}');
w('armadilha/data/save.json', '{}');
check('.pak + data/*.json genéricos não viram motor', function () {
  const r = detect(path.join(tmp, 'armadilha'), NO_PARENTS);
  assert.ok(!r.winner || r.winner.id === 'generic-text',
    JSON.stringify(r.candidates.map(function (c) { return [c.id, c.score]; })));
  assert.strictEqual(r.needsConfirmation, true);
});
w('wrapper/package.json', '{"name":"x","main":"index.html"}');
w('wrapper/nw.dll', Buffer.alloc(64));
w('wrapper/index.html', '<html></html>');
check('NW.js é invólucro, não motor', function () {
  const r = detect(path.join(tmp, 'wrapper'), NO_PARENTS);
  assert.strictEqual(r.wrapper && r.wrapper.kind, 'NW.js');
  assert.ok(!r.winner || r.winner.id === 'generic-text');
});
w('electron/resources/app.asar', Buffer.alloc(128));
w('electron/chrome_100_percent.pak', Buffer.alloc(16));
check('Electron é invólucro, não motor (e .pak do Chromium não é Unreal)', function () {
  const r = detect(path.join(tmp, 'electron'), NO_PARENTS);
  assert.strictEqual(r.wrapper && r.wrapper.kind, 'Electron');
  assert.ok(!r.winner || r.winner.id === 'generic-text',
    JSON.stringify(r.candidates.map(function (c) { return [c.id, c.score]; })));
});
fs.mkdirSync(path.join(tmp, 'vazia'));
check('pasta vazia = desconhecido honesto', function () {
  const r = detect(path.join(tmp, 'vazia'), NO_PARENTS);
  assert.strictEqual(r.status, 'desconhecido');
  assert.strictEqual(r.winner, null);
  assert.strictEqual(r.needsConfirmation, true);
});
w('pck-sem-magic/game.pck', Buffer.from('isto não é GDPC, é só extensão'));
check('.pck sem magic GDPC não fecha Godot', function () {
  const r = detect(path.join(tmp, 'pck-sem-magic'), NO_PARENTS);
  assert.ok(r.confidence !== 'certeza' && r.confidence !== 'alta', r.confidence);
  assert.strictEqual(r.needsConfirmation, true);
});
w('json-nomes/data/Actors.json', '[]');
w('json-nomes/data/Map001.json', '{}');
w('json-nomes/data/CommonEvents.json', '[]');
check('JSONs com nomes do RPG Maker sem System.json ficam fracos', function () {
  const r = detect(path.join(tmp, 'json-nomes'), NO_PARENTS);
  assert.ok(r.confidence !== 'certeza' && r.confidence !== 'alta', r.confidence);
});
w('nw-sozinho/package.nw', fakeZip(['index.html', 'main.js']));
w('nw-sozinho/nw.dll', Buffer.alloc(64));
check('package.nw sozinho não é Construct nem RPG Maker', function () {
  const r = detect(path.join(tmp, 'nw-sozinho'), NO_PARENTS);
  assert.strictEqual(r.wrapper && r.wrapper.kind, 'NW.js');
  assert.ok(!r.winner || r.winner.id === 'generic-text',
    JSON.stringify(r.candidates.map(function (c) { return [c.id, c.score]; })));
});
w('gamejson-generico/game.json', '{"title":"jogo web qualquer"}');
check('game.json genérico não fecha neoSphere com certeza', function () {
  const r = detect(path.join(tmp, 'gamejson-generico'), NO_PARENTS);
  assert.ok(r.confidence !== 'certeza', r.confidence);
});

console.log('[3] Multi-motor e pasta-mãe (portados)');
fs.cpSync(path.join(base, 'jogo-falso-unity'), path.join(tmp, 'multi'), { recursive: true });
fs.cpSync(path.join(base, 'jogo-falso-godot', 'game.pck'), path.join(tmp, 'multi', 'game.pck'));
check('multi-motor sinalizado (Unity + Godot definitivos)', function () {
  const r = detect(path.join(tmp, 'multi'), NO_PARENTS);
  assert.strictEqual(r.status, 'multiplo', r.status + ' ' + r.confidence);
  assert.strictEqual(r.needsConfirmation, true);
});
fs.cpSync(path.join(base, 'jogo-falso-godot'), path.join(tmp, 'mae', 'JogoGodot'), { recursive: true });
fs.cpSync(path.join(base, 'jogo-falso-renpy'), path.join(tmp, 'mae', 'JogoRenpy'), { recursive: true });
check('pasta-mãe sugere as subpastas-jogo', function () {
  const r = detect(path.join(tmp, 'mae'), NO_PARENTS);
  assert.strictEqual(r.status, 'pasta-mae', r.status);
  assert.strictEqual(r.subfolderHints.length, 2, JSON.stringify(r.subfolderHints));
  assert.strictEqual(r.needsConfirmation, true);
});

console.log('[4] Motores novos da v4');
const gm = Buffer.alloc(128);
gm.write('FORM', 0); gm.write('GEN8', 8); gm[17] = 17;
gm.writeUInt32LE(2024, 60); gm.writeUInt32LE(2, 64);
w('gm/data.win', gm); w('gm/Game.exe', Buffer.from('MZ'));
check('gamemaker FORM/GEN8 com versão e fonte', function () {
  const r = detect(path.join(tmp, 'gm'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'gamemaker');
  assert.ok(/2024/.test(r.winner.version || ''));
  assert.ok(/GEN8/.test(r.winner.versionSource || ''));
});
w('vn/data/system/Config.tjs', '//cfg');
w('vn/data/scenario/first.ks', '*start\nOlá[p]');
w('vn/data.xp3', Buffer.from([0x58, 0x50, 0x33, 0x0D, 0x0A, 0x20, 0x0A, 0x1A, 0x8B, 0x67, 0x01, 0, 0, 0, 0, 0, 0, 0, 0]));
check('xp3 vence Config.tjs ambíguo (KiriKiri, não Tyrano)', function () {
  const r = detect(path.join(tmp, 'vn'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'kirikiri',
    JSON.stringify(r.candidates.map(function (c) { return [c.id, c.score]; })));
});
w('tyrano/tyrano/tyrano.js', '// tyrano');
w('tyrano/data/scenario/first.ks', '*start\nOlá[p]');
w('tyrano/data/system/Config.tjs', '//cfg');
check('tyrano com pasta tyrano/ + .ks', function () {
  const r = detect(path.join(tmp, 'tyrano'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'tyrano');
});
w('construct/c2runtime.js', '// c2');
w('construct/data.js', '{"project":[]}');
w('construct/index.html', '<html></html>');
check('construct 2 pelo c2runtime.js', function () {
  const r = detect(path.join(tmp, 'construct'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'construct');
  assert.strictEqual(r.winner.version, '2');
});
w('source/gameinfo.gi', '// source 2');
const vpk = Buffer.alloc(16);
vpk.writeUInt32LE(0x55AA1234, 0); vpk.writeUInt32LE(2, 4);
w('source/pak01_dir.vpk', vpk);
w('source/resource/gameui_english.txt', '"lang" {}');
check('source 2 por gameinfo.gi + VPK válido', function () {
  const r = detect(path.join(tmp, 'source'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'source');
  assert.strictEqual(r.winner.backend, 'Source 2');
});
w('monogame/MonoGame.Framework.dll', Buffer.alloc(32));
w('monogame/Content/sprites.xnb', Buffer.alloc(32));
check('monogame pela DLL + .xnb', function () {
  const r = detect(path.join(tmp, 'monogame'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'monogame');
  assert.strictEqual(r.winner.backend, 'MonoGame');
});
w('love/main.lua', 'function love.load() end\nfunction love.draw() love.graphics.print("oi") end');
w('love/conf.lua', 'function love.conf(t) t.version = "11.5" end');
check('LÖVE por main.lua com API + versão do conf.lua', function () {
  const r = detect(path.join(tmp, 'love'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'love');
  assert.strictEqual(r.winner.version, '11.5');
  assert.ok(/conf\.lua/.test(r.winner.versionSource || ''));
});
w('lovezip/jogo.love', fakeZip(['main.lua', 'conf.lua', 'assets/x.png']));
check('.love com main.lua na raiz do índice é LÖVE', function () {
  const r = detect(path.join(tmp, 'lovezip'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'love');
  assert.strictEqual(r.confidence, 'certeza');
});
w('lovezip-falso/jogo.love', fakeZip(['leiame.txt', 'foto.png']));
check('.love sem main.lua no índice não fecha certeza', function () {
  const r = detect(path.join(tmp, 'lovezip-falso'), NO_PARENTS);
  assert.ok(r.confidence !== 'certeza', r.confidence);
});
w('nscripter/nscript.dat', Buffer.alloc(64));
w('nscripter/arc.nsa', Buffer.alloc(64));
check('nscripter por nscript.dat', function () {
  const r = detect(path.join(tmp, 'nscripter'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'nscripter');
});
w('wolf/Data.wolf', Buffer.alloc(64));
w('wolf/GuruGuruSMF4.dll', Buffer.alloc(32));
check('wolf por .wolf + GuruGuruSMF', function () {
  const r = detect(path.join(tmp, 'wolf'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'wolf');
});
w('neosphere/game.json', JSON.stringify({ name: 'Jogo Teste', apiLevel: 3, main: 'scripts/main.js' }));
w('neosphere/scripts/main.js', '// oi');
check('neoSphere migrado: game.json conferido + apiLevel com fonte', function () {
  const r = detect(path.join(tmp, 'neosphere'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'neosphere');
  assert.strictEqual(r.winner.version, 'API 3');
  assert.ok(/game\.json/.test(r.winner.versionSource || ''));
});
w('rpgmaker-nw/package.nw', fakeZip(['www/data/System.json', 'www/data/Actors.json', 'www/data/Map001.json', 'www/index.html']));
w('rpgmaker-nw/nw.dll', Buffer.alloc(64));
check('RPG Maker MV empacotado em package.nw (índice, sem extrair)', function () {
  const r = detect(path.join(tmp, 'rpgmaker-nw'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'rpgmaker',
    JSON.stringify(r.candidates.map(function (c) { return [c.id, c.score]; })));
  assert.strictEqual(r.winner.backend, 'MV');
  assert.strictEqual(r.wrapper && r.wrapper.kind, 'NW.js');
});
w('construct-nw/package.nw', fakeZip(['c2runtime.js', 'data.js', 'index.html']));
w('construct-nw/nw.dll', Buffer.alloc(64));
check('Construct empacotado em package.nw (runtime no índice)', function () {
  const r = detect(path.join(tmp, 'construct-nw'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'construct');
});

console.log('[5] Versão com fonte e eixo proteção');
const pck = Buffer.alloc(64);
pck.write('GDPC', 0, 'latin1');
pck.writeUInt32LE(2, 4);   // formato do pacote
pck.writeUInt32LE(4, 8);   // major
pck.writeUInt32LE(2, 12);  // minor
pck.writeUInt32LE(1, 16);  // patch
w('godot-ok/game.pck', pck);
check('godot lê major/minor/patch do cabeçalho GDPC', function () {
  const r = detect(path.join(tmp, 'godot-ok'), NO_PARENTS);
  assert.strictEqual(r.winner.version, '4.2.1');
  assert.ok(/GDPC/.test(r.winner.versionSource || ''));
});
const pckEnc = Buffer.from(pck);
pckEnc.writeUInt32LE(1, 20); // flag: diretório criptografado
w('godot-enc/game.pck', pckEnc);
check('godot com diretório criptografado marca o eixo proteção', function () {
  const r = detect(path.join(tmp, 'godot-enc'), NO_PARENTS);
  assert.strictEqual(r.protection.level, 'criptografado');
  assert.ok(r.winner.warnings.length > 0);
});
w('unity-il2cpp/Jogo_Data/globalgamemanagers', Buffer.alloc(64));
w('unity-il2cpp/Jogo_Data/il2cpp_data/Metadata/global-metadata.dat', Buffer.from('XXXXsem-magic'));
w('unity-il2cpp/UnityPlayer.dll', Buffer.alloc(32));
w('unity-il2cpp/GameAssembly.dll', Buffer.alloc(32));
check('unity IL2CPP com metadata sem magic marca proteção parcial', function () {
  const r = detect(path.join(tmp, 'unity-il2cpp'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'unity');
  assert.strictEqual(r.winner.backend, 'IL2CPP');
  assert.strictEqual(r.protection.level, 'parcial');
});
const pakEnc = Buffer.alloc(64);
pakEnc[55] = 1; // flag de índice criptografado, 1 byte antes do magic
Buffer.from([0xE1, 0x12, 0x6F, 0x5A]).copy(pakEnc, 56);
pakEnc.writeUInt32LE(11, 60);
w('ue-enc/Game/Content/Paks/pakchunk0.pak', pakEnc);
check('.pak com índice criptografado marca o eixo proteção', function () {
  const r = detect(path.join(tmp, 'ue-enc'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'unreal');
  assert.strictEqual(r.protection.level, 'criptografado');
});
w('ue-shipping/Game/Content/Paks/pakchunk0.utoc', Buffer.alloc(32));
w('ue-shipping/Game/Content/Paks/pakchunk0.ucas', Buffer.alloc(32));
w('ue-shipping/Game/Binaries/Win64/Jogo-Win64-Shipping.exe',
  Buffer.from('MZ....++UE5+Release-5.3....'));
check('unreal lê a versão da string do executável, com fonte', function () {
  const r = detect(path.join(tmp, 'ue-shipping'), NO_PARENTS);
  assert.strictEqual(r.winner.version, '5.3');
  assert.ok(/UE5\+Release-5\.3/.test(r.winner.versionSource || ''));
});
w('renpy-versao/game/script.rpy', 'label start:\n    "oi"');
w('renpy-versao/game/script_version.txt', '8.1.3');
check("ren'py lê a versão de script_version.txt", function () {
  const r = detect(path.join(tmp, 'renpy-versao'), NO_PARENTS);
  assert.strictEqual(r.winner.version, '8.1.3');
  assert.ok(/script_version/.test(r.winner.versionSource || ''));
});

console.log('[6] Pasta errada, adaptador e retorno enriquecido');
fs.cpSync(path.join(base, 'jogo-falso-ue5'), path.join(tmp, 'ue-pai'), { recursive: true });
check('apontar para Content/Paks sugere a pasta-pai do jogo', function () {
  const r = detect(path.join(tmp, 'ue-pai', 'Game', 'Content', 'Paks'));
  assert.ok(r.parentHint, 'sem parentHint: ' + r.status + '/' + r.confidence);
  assert.strictEqual(r.parentHint.engine, 'Unreal Engine');
  assert.ok(/Game$/.test(r.parentHint.folder), r.parentHint.folder);
});
check('adaptador detectEngine mantém campos antigos + enriquecidos', function () {
  const inv = gamedetect.quickFileList(path.join(base, 'jogo-falso-unity'));
  const files = inv.map(function (f) {
    return { rel: f.rel, size: f.size, full: path.join(base, 'jogo-falso-unity', f.rel) };
  });
  const e = detectEngine(path.join(base, 'jogo-falso-unity'), files);
  assert.strictEqual(e.name, 'Unity');
  assert.strictEqual(e.confidence, 'alta');
  assert.strictEqual(e.version, '2022.3.10f1');
  assert.strictEqual(e.backend, 'Mono');
  assert.ok(Array.isArray(e.evidence) && e.evidence.length > 0);
  assert.strictEqual(e.id, 'unity');
  assert.strictEqual(e.confidenceLevel, 'certeza');
  assert.strictEqual(e.needsConfirmation, false);
  assert.ok(Array.isArray(e.candidates));
  assert.ok('wrapper' in e && 'protection' in e && 'subfolderHints' in e);
});
check('detectGameEngine devolve o enriquecido sem quebrar o antigo', function () {
  const d = gamedetect.detectGameEngine(path.join(base, 'jogo-falso-rpgmaker'));
  assert.strictEqual(d.engine, 'RPG Maker');
  assert.strictEqual(d.confidence, 'alta');
  assert.strictEqual(d.engineId, 'rpgmaker');
  assert.strictEqual(d.status, 'detectado');
  assert.ok(Array.isArray(d.candidates) && d.candidates.length >= 1);
  assert.ok(d.paths && d.paths.dataJsonDir);
});
check('findTextLocations sabe onde o texto mora no GameMaker', function () {
  const locs = gamedetect.findTextLocations(path.join(tmp, 'gm'));
  assert.ok(locs.some(function (l) { return l.kind === 'data-win'; }),
    JSON.stringify(locs));
});
check('agregador: teto de 100 e segundo definitivo vira múltiplo', function () {
  const r = detectors.aggregate([
    { id: 'a', label: 'A', score: 140, definitive: true },
    { id: 'b', label: 'B', score: 60, definitive: true }
  ]);
  assert.strictEqual(r.candidates[0].score, 100);
  assert.strictEqual(r.status, 'multiplo');
  assert.strictEqual(r.needsConfirmation, true);
});
check('registro lista os 18 detectores (14 + neoSphere + RE Engine + Faith Engine + texto genérico)', function () {
  const list = detectors.listDetectors();
  assert.strictEqual(list.length, 18, list.map(function (d) { return d.id; }).join(','));
  for (const id of ['unreal', 'unity', 'godot', 'renpy', 'rpgmaker', 'gamemaker',
      'construct', 'tyrano', 'kirikiri', 'wolf', 'source', 'monogame', 'love',
      'nscripter', 'neosphere', 're-engine', 'faith-engine', 'generic-text']) {
    assert.ok(list.some(function (d) { return d.id === id; }), 'falta ' + id);
  }
});
check('registerDetector recusa inválido/duplicado e aceita novo', function () {
  assert.strictEqual(detectors.registerDetector(null), false);
  assert.strictEqual(detectors.registerDetector({ id: 'godot', label: 'X', detect: function () { return null; } }), false);
  assert.strictEqual(detectors.registerDetector({
    id: 'motor-de-teste', label: 'Motor de Teste', tab: null, tools: [],
    detect: function (c) {
      if (!c.get('motor-de-teste.marca')) return null;
      return { id: this.id, label: this.label, tab: null, tools: [], pipeline: null,
        textHint: null, score: 70, definitive: true, version: null,
        versionSource: null, backend: null, evidence: ['marca de teste'],
        warnings: [], protection: { level: 'aberto', notes: [] }, paths: {} };
    }
  }), true);
  w('motor-novo/motor-de-teste.marca', 'x');
  const r = detect(path.join(tmp, 'motor-novo'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'motor-de-teste');
});
check('detector que lança exceção não derruba a detecção', function () {
  assert.strictEqual(detectors.registerDetector({
    id: 'motor-quebrado', label: 'Quebrado',
    detect: function () { throw new Error('boom de teste'); }
  }), true);
  const r = detect(path.join(base, 'jogo-falso-godot'), NO_PARENTS);
  assert.strictEqual(r.winner.id, 'godot');
  assert.ok(r.detectorErrors.some(function (e) { return e.id === 'motor-quebrado'; }));
});

console.log('\n' + passed + '/' + total + ' testes PASS');
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignora */ }
process.exitCode = passed === total ? 0 : 1;

'use strict';
/* Testes do núcleo do Passerelle (Node puro, sem Electron).
   Uso: node test/test-scan.js
   Cobre: detecção de engine (Unity, UE5, Godot, Ren'Py, RPG Maker),
   classificação, magic bytes, amostragem de strings, manifesto SHA-256,
   re-scan (diff), geração de relatórios HTML/JSON/MD e recomendações. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const scan = require('../src/scan');

const FIX = path.join(__dirname, 'fixtures');
let passed = 0;
function ok(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(function () { passed++; console.log('  PASS ' + name); })
    .catch(function (e) { console.error('  FAIL ' + name + ' :: ' + e.message); process.exitCode = 1; });
}

(async function () {
  console.log('Scanner v' + scan.VERSION + ' — testes do núcleo\n');

  await ok('classify: .locres/.po/.rpy = ALTA; .pak/.assets/.pck = MÉDIA; .exe/.dll/.png = BAIXA', function () {
    assert.strictEqual(scan.classify('Content/Localization/en/Game.locres'), 'ALTA');
    assert.strictEqual(scan.classify('game/script.rpy'), 'ALTA');
    assert.strictEqual(scan.classify('Content/Paks/pakchunk0-Windows.pak'), 'MÉDIA');
    assert.strictEqual(scan.classify('MyGame_Data/sharedassets0.assets'), 'MÉDIA');
    assert.strictEqual(scan.classify('game.pck'), 'MÉDIA');
    assert.strictEqual(scan.classify('Game.exe'), 'BAIXA');
    assert.strictEqual(scan.classify('UnityPlayer.dll'), 'BAIXA');
    assert.strictEqual(scan.classify('logo.png'), 'BAIXA');
    assert.strictEqual(scan.classify('data/Actors.json'), 'ALTA');
    assert.strictEqual(scan.classify('StreamingAssets/dialogues.json'), 'ALTA');
    assert.strictEqual(scan.classify('config.json'), 'MÉDIA');
  });

  await ok('detectMagic: UnityFS, UE_PAK, GDPC, RPA-, PK, JSON', function () {
    assert.strictEqual(scan.detectMagic(FIX + '/unity-game/MyGame_Data/sharedassets0.assets').magic, 'UnityFS');
    assert.strictEqual(scan.detectMagic(FIX + '/ue5-game/FakeGame/Content/Paks/pakchunk0-Windows.pak').magic, 'UE_PAK');
    assert.strictEqual(scan.detectMagic(FIX + '/ue5-game/FakeGame/Content/Paks/pakchunk1-Windows.pak').magic, null);
    assert.strictEqual(scan.detectMagic(FIX + '/godot-game/game.pck').magic, 'GDPC');
    assert.strictEqual(scan.detectMagic(FIX + '/renpy-game/game/archive.rpa').magic, 'RPA-');
    assert.strictEqual(scan.detectMagic(FIX + '/unity-game/MyGame_Data/StreamingAssets/dialogues.json').magic, 'JSON');
  });

  await ok('sampleStrings: amostras legíveis em .assets e .pak', function () {
    const a = scan.sampleStrings(FIX + '/unity-game/MyGame_Data/sharedassets0.assets', 500);
    assert.ok(a.samples.some(function (s) { return /hotel/i.test(s); }), 'amostra do .assets: ' + JSON.stringify(a.samples));
    assert.ok(a.estStrings > 0);
    const b = scan.sampleStrings(FIX + '/ue5-game/FakeGame/Content/Paks/pakchunk0-Windows.pak', 500);
    assert.ok(b.samples.some(function (s) { return /harbour/i.test(s); }), 'amostra do .pak: ' + JSON.stringify(b.samples));
    const c = scan.sampleStrings(FIX + '/unity-game/MyGame_Data/StreamingAssets/dialogues.json', 500);
    assert.ok(c.samples.length > 0 && /Anna|hotel/i.test(c.samples.join(' ')));
  });

  await ok('scan Unity: engine Mono, dialogues.json ALTA, .assets MÉDIA, fontes e texturas', async function () {
    const r = await scan.scanGame(FIX + '/unity-game');
    assert.strictEqual(r.engine.name, 'Unity');
    assert.strictEqual(r.engine.backend, 'Mono');
    assert.ok(r.candidates.some(function (c) { return /dialogues\.json$/.test(c.rel) && c.class === 'ALTA'; }));
    assert.ok(r.candidates.some(function (c) { return /sharedassets0\.assets$/.test(c.rel) && c.magic === 'UnityFS'; }));
    assert.ok(r.candidates.some(function (c) { return /texts\.csv$/.test(c.rel) && c.class === 'ALTA'; }));
    assert.strictEqual(r.fonts.length, 1);
    assert.ok(r.textures.length >= 1);
    assert.ok(r.recommendations.some(function (x) { return x.tool === 'AssetRipper'; }));
    assert.ok(r.sendList.some(function (s) { return /dialogues\.json$/.test(s.rel); }));
    assert.ok(Object.keys(r.manifest).length === r.totalFiles);
  });

  await ok('scan UE5: engine Unreal, .locres ALTA, .pak com magic OK + .pak com possível AES, idiomas en/fr/de', async function () {
    const r = await scan.scanGame(FIX + '/ue5-game');
    assert.ok(/Unreal/.test(r.engine.name), 'engine: ' + r.engine.name);
    assert.ok(r.candidates.some(function (c) { return /en\/Game\.locres$/.test(c.rel) && c.class === 'ALTA'; }));
    assert.ok(r.candidates.some(function (c) { return /pakchunk0[^/]*\.pak$/.test(c.rel) && c.magic === 'UE_PAK'; }));
    assert.strictEqual(r.encrypted.length, 1, 'esperava 1 .pak suspeito, achou ' + r.encrypted.length);
    assert.ok(/pakchunk1/.test(r.encrypted[0].rel));
    assert.deepStrictEqual(r.langFolders.sort(), ['de', 'en', 'fr']);
    assert.deepStrictEqual(r.localeContainers, ['Localization']);
    assert.ok(!r.langFolders.includes('pt-BR'));
    assert.strictEqual(r.effort, 'bloqueado');
    assert.ok(r.recommendations.some(function (x) { return x.tool === 'FModel'; }));
    assert.ok(r.recommendations.some(function (x) { return x.tool === 'UEExtractor'; }));
    assert.ok(r.sendList.some(function (s) { return /Game\.locres$/.test(s.rel); }));
  });

  await ok('scan Godot: engine Godot, .pck GDPC', async function () {
    const r = await scan.scanGame(FIX + '/godot-game');
    assert.strictEqual(r.engine.name, 'Godot');
    assert.ok(r.candidates.some(function (c) { return /game\.pck$/.test(c.rel) && c.magic === 'GDPC'; }));
    assert.ok(r.recommendations.some(function (x) { return x.tool === 'gdsdecomp'; }));
  });

  await ok('scan Ren\'Py: engine Ren\'Py, .rpy ALTA, .rpa RPA-', async function () {
    const r = await scan.scanGame(FIX + '/renpy-game');
    assert.strictEqual(r.engine.name, 'Ren\'Py');
    assert.ok(r.candidates.some(function (c) { return /script\.rpy$/.test(c.rel) && c.class === 'ALTA'; }));
    assert.ok(r.candidates.some(function (c) { return /archive\.rpa$/.test(c.rel) && c.magic === 'RPA-'; }));
  });

  await ok('scan RPG Maker: engine RPG Maker, data/*.json ALTA', async function () {
    const r = await scan.scanGame(FIX + '/rpgmaker-game');
    assert.ok(/RPG Maker/.test(r.engine.name), 'engine: ' + r.engine.name);
    assert.ok(r.candidates.some(function (c) { return /data\/Actors\.json$/.test(c.rel) && c.class === 'ALTA'; }));
  });

  await ok('manifesto SHA-256 + re-scan detecta mudança, adição e remoção', async function () {
    const dir = '/tmp/scanner-test/manifest-tmp';
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dir + '/a.txt', 'hello');
    fs.writeFileSync(dir + '/b.txt', 'world');
    const r1 = await scan.scanGame(dir);
    assert.strictEqual(Object.keys(r1.manifest).length, 2);
    assert.match(r1.manifest['a.txt'], /^[0-9a-f]{64}$/);
    fs.writeFileSync(dir + '/a.txt', 'hello changed');
    fs.writeFileSync(dir + '/c.txt', 'new file');
    fs.unlinkSync(dir + '/b.txt');
    const r2 = await scan.scanGame(dir);
    const diff = scan.compareManifests(r1.manifest, r2.manifest);
    assert.deepStrictEqual(diff.changed, ['a.txt']);
    assert.deepStrictEqual(diff.added, ['c.txt']);
    assert.deepStrictEqual(diff.removed, ['b.txt']);
    assert.strictEqual(diff.unchanged, 0);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await ok('relatórios: HTML contém engine/tabela/envio; MD contém seções; JSON parseável', async function () {
    const r = await scan.scanGame(FIX + '/ue5-game');
    const html = scan.buildHtml(r);
    assert.ok(html.indexOf('Unreal') !== -1);
    assert.ok(html.indexOf('Game.locres') !== -1);
    assert.ok(html.indexOf('O que enviar para tradução') !== -1);
    assert.ok(html.indexOf('FModel') !== -1);
    const md = scan.buildMarkdown(r);
    assert.ok(md.indexOf('## Arquivos candidatos') !== -1);
    assert.ok(md.indexOf('## O que enviar para tradução') !== -1);
    const json = JSON.stringify(r);
    assert.ok(JSON.parse(json).engine.name.indexOf('Unreal') !== -1);
  });

  await ok('listSteamGames: não quebra sem Steam (Linux)', function () {
    const games = scan.listSteamGames();
    assert.ok(Array.isArray(games));
  });

  console.log('\n' + passed + ' testes PASS' + (process.exitCode ? ' (com falhas acima)' : ' — tudo certo'));
})();

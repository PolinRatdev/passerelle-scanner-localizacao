'use strict';
/* Testes da detecção da Steam e dos jogos instalados (Scanner v2.0).
   Só Node, sem Electron, sem rede: cria uma Steam FALSA em
   testes/saida/steam-falso (libraryfolders.vdf + appmanifests) e usa
   os 5 jogos falsos que já existem em testes/jogo-falso-*.
   Uso: node testes/testar-steam.js  (sai com código 1 se falhar) */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const steam = require('../src/steam');
const gd = require('../src/gamedetect');

const T = path.join(__dirname);
const OUT = path.join(T, 'saida');
const STEAM = path.join(OUT, 'steam-falso');
const LIB_A = path.join(STEAM, 'SteamLibraryA');
const ANTIGO = path.join(OUT, 'steam-falso-antigo');
const LIB_ANTIGA = path.join(OUT, 'steam-biblioteca-antiga');

async function check(name, fn) {
  try { await fn(); console.log('  PASS ' + name); return true; }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); return false; }
}
function throwsKind(fn, kind) {
  let err = null;
  try { fn(); } catch (e) { err = e; }
  assert.ok(err, 'não lançou erro');
  assert.strictEqual(err.kind, kind, 'kind=' + (err && err.kind) + ' msg=' + (err && err.message));
}
function kinds(list) { return list.map(function (l) { return l.kind; }); }

function acf(appid, name, installdir) {
  return '"AppState"\n{\n\t"appid"\t\t"' + appid + '"\n\t"name"\t\t"' + name +
    '"\n\t"installdir"\t\t"' + installdir + '"\n\t"StateFlags"\t\t"4"\n}\n';
}

function criarSteamFalso() {
  fs.rmSync(STEAM, { recursive: true, force: true });
  fs.rmSync(ANTIGO, { recursive: true, force: true });
  fs.rmSync(LIB_ANTIGA, { recursive: true, force: true });
  // Biblioteca padrão (a própria pasta da Steam) + 1 biblioteca extra.
  fs.mkdirSync(path.join(STEAM, 'steamapps', 'common', 'Team Fortress 2'), { recursive: true });
  fs.mkdirSync(path.join(STEAM, 'steamapps', 'common', 'Dota 2'), { recursive: true });
  fs.mkdirSync(path.join(LIB_A, 'steamapps', 'common', 'Counter-Strike 2'), { recursive: true });
  const vdfNovo = [
    '"libraryfolders"',
    '{',
    '\t"0"',
    '\t{',
    '\t\t"path"\t\t"' + STEAM + '"',
    '\t\t"contentid"\t\t"123456"',
    '\t}',
    '\t"1"',
    '\t{',
    '\t\t"path"\t\t"' + LIB_A + '"',
    '\t\t"label"\t\t"Jogos"',
    '\t}',
    '}'
  ].join('\n');
  fs.writeFileSync(path.join(STEAM, 'steamapps', 'libraryfolders.vdf'), vdfNovo, 'utf8');
  fs.writeFileSync(path.join(STEAM, 'steamapps', 'appmanifest_440.acf'), acf('440', 'Team Fortress 2', 'Team Fortress 2'), 'utf8');
  fs.writeFileSync(path.join(STEAM, 'steamapps', 'appmanifest_570.acf'), acf('570', 'Dota 2', 'Dota 2'), 'utf8');
  fs.writeFileSync(path.join(STEAM, 'steamapps', 'appmanifest_999.acf'), 'isto não é um VDF válido {{{', 'utf8');
  fs.writeFileSync(path.join(STEAM, 'steamapps', 'leia-me.txt'), 'não é manifesto, deve ser ignorado', 'utf8');
  fs.writeFileSync(path.join(LIB_A, 'steamapps', 'appmanifest_730.acf'), acf('730', 'Counter-Strike 2', 'Counter-Strike 2'), 'utf8');
  // Formato ANTIGO: caminho direto na chave numérica.
  fs.mkdirSync(path.join(ANTIGO, 'steamapps'), { recursive: true });
  fs.mkdirSync(LIB_ANTIGA, { recursive: true });
  const vdfAntigo = '"LibraryFolders"\n{\n\t"1"\t\t"' + LIB_ANTIGA + '"\n}\n';
  fs.writeFileSync(path.join(ANTIGO, 'steamapps', 'libraryfolders.vdf'), vdfAntigo, 'utf8');
}

function mockReg(stdout) {
  return function (cmd, args, cb) {
    assert.strictEqual(cmd, 'reg');
    assert.ok(args.indexOf('HKCU\\Software\\Valve\\Steam') >= 0, JSON.stringify(args));
    cb(null, stdout, '');
  };
}

async function main() {
  let ok = true;
  fs.mkdirSync(OUT, { recursive: true });
  const savedSteamPath = process.env.STEAM_PATH;
  delete process.env.STEAM_PATH;

  console.log('[1] parseVdf e parseLibraryFolders');
  ok = await check('parseVdf lê pares simples e ignora comentários //', function () {
    const vdf = '// comentário no topo\n"AppState"\n{\n\t"appid"\t\t"440" // comentário no fim da linha\n\t"name"\t\t"Team Fortress 2"\n}\n';
    const data = steam.parseVdf(vdf);
    assert.strictEqual(data.AppState.appid, '440');
    assert.strictEqual(data.AppState.name, 'Team Fortress 2');
  }) && ok;
  ok = await check('parseVdf lê blocos aninhados (formato novo)', function () {
    const vdf = '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"C:\\\\Program Files (x86)\\\\Steam"\n\t\t"contentid"\t\t"123"\n\t}\n}\n';
    const data = steam.parseVdf(vdf);
    assert.strictEqual(data.libraryfolders['0'].path, 'C:\\Program Files (x86)\\Steam');
    assert.strictEqual(data.libraryfolders['0'].contentid, '123');
  }) && ok;
  ok = await check('parseLibraryFolders no formato novo (2 bibliotecas)', function () {
    const vdf = '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"C:\\\\Program Files (x86)\\\\Steam"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"E:\\\\Biblioteca"\n\t}\n}\n';
    const libs = steam.parseLibraryFolders(vdf);
    assert.strictEqual(libs.length, 2);
    assert.ok(libs.indexOf(path.normalize('C:\\Program Files (x86)\\Steam')) >= 0, JSON.stringify(libs));
    assert.ok(libs.indexOf(path.normalize('E:\\Biblioteca')) >= 0, JSON.stringify(libs));
  }) && ok;
  ok = await check('parseLibraryFolders no formato antigo (caminho direto)', function () {
    const vdf = '"LibraryFolders"\n{\n\t"1"\t\t"C:\\\\SteamLibrary"\n\t"2"\t\t"D:\\\\Jogos\\\\SteamLibrary"\n}\n';
    const libs = steam.parseLibraryFolders(vdf);
    assert.strictEqual(libs.length, 2);
    assert.ok(libs.indexOf(path.normalize('C:\\SteamLibrary')) >= 0, JSON.stringify(libs));
  }) && ok;
  ok = await check('parseLibraryFolders não repete o mesmo caminho', function () {
    const vdf = '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"/tmp/bib"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"/tmp/bib"\n\t}\n}\n';
    assert.strictEqual(steam.parseLibraryFolders(vdf).length, 1);
  }) && ok;

  console.log('[2] parseAppManifest');
  ok = await check('manifesto válido devolve appid, name e installdir', function () {
    const info = steam.parseAppManifest(acf('440', 'Team Fortress 2', 'Team Fortress 2'));
    assert.deepStrictEqual(info, { appid: '440', name: 'Team Fortress 2', installdir: 'Team Fortress 2' });
  }) && ok;
  ok = await check('manifesto corrompido lança erro kind invalid-manifest', function () {
    throwsKind(function () { steam.parseAppManifest('isto não é um VDF válido {{{'); }, 'invalid-manifest');
    throwsKind(function () { steam.parseAppManifest('"AppState"\n{\n\t"appid"\t\t"999"\n}\n'); }, 'invalid-manifest');
  }) && ok;

  console.log('[3] findSteamInstall');
  criarSteamFalso();
  ok = await check('hintPath com steamapps/ é encontrado', async function () {
    const r = await steam.findSteamInstall({ hintPath: STEAM });
    assert.strictEqual(r.found, true);
    assert.strictEqual(r.path, path.resolve(STEAM));
  }) && ok;
  ok = await check('sem Steam: found false e tried lista os caminhos', async function () {
    const hint = path.join(OUT, 'nao-steam');
    fs.mkdirSync(hint, { recursive: true });
    const r = await steam.findSteamInstall({ hintPath: hint });
    assert.strictEqual(r.found, false);
    assert.ok(r.tried.indexOf(hint) >= 0, JSON.stringify(r.tried));
    assert.ok(r.tried.indexOf('C:\\Program Files (x86)\\Steam') >= 0, JSON.stringify(r.tried));
    assert.ok(r.tried.indexOf('C:\\Program Files\\Steam') >= 0, JSON.stringify(r.tried));
  }) && ok;
  ok = await check('STEAM_PATH é usado quando o hint falha', async function () {
    process.env.STEAM_PATH = STEAM;
    const r = await steam.findSteamInstall({ hintPath: path.join(OUT, 'nao-steam') });
    assert.strictEqual(r.found, true);
    assert.strictEqual(r.path, path.resolve(STEAM));
    delete process.env.STEAM_PATH;
  }) && ok;
  ok = await check('registro (exec injetado) devolve o SteamPath', async function () {
    const out = 'HKEY_CURRENT_USER\\Software\\Valve\\Steam\n    SteamPath    REG_SZ    ' + STEAM + '\n';
    const r = await steam.findSteamInstall({ hintPath: path.join(OUT, 'nao-steam'), exec: mockReg(out) });
    assert.strictEqual(r.found, true);
    assert.strictEqual(r.path, path.resolve(STEAM));
  }) && ok;
  ok = await check('registro sem SteamPath não encontra nada', async function () {
    const out = 'HKEY_CURRENT_USER\\Software\\Valve\\Steam\n    SteamPath    REG_SZ    C:\\NaoExiste\n';
    const r = await steam.findSteamInstall({ hintPath: path.join(OUT, 'nao-steam'), exec: mockReg(out) });
    assert.strictEqual(r.found, false);
    assert.ok(r.tried.some(function (t) { return t.indexOf('registro:') === 0; }), JSON.stringify(r.tried));
  }) && ok;

  console.log('[4] listSteamLibraries');
  ok = await check('formato novo: Steam + biblioteca extra (sem repetir)', function () {
    const r = steam.listSteamLibraries(STEAM);
    assert.strictEqual(r.libraries.length, 2, JSON.stringify(r.libraries));
    assert.strictEqual(r.libraries[0], path.resolve(STEAM));
    assert.ok(r.libraries.indexOf(path.resolve(LIB_A)) >= 0, JSON.stringify(r.libraries));
  }) && ok;
  ok = await check('formato antigo: Steam + biblioteca do caminho direto', function () {
    const r = steam.listSteamLibraries(ANTIGO);
    assert.strictEqual(r.libraries.length, 2, JSON.stringify(r.libraries));
    assert.strictEqual(r.libraries[0], path.resolve(ANTIGO));
    assert.ok(r.libraries.indexOf(path.resolve(LIB_ANTIGA)) >= 0, JSON.stringify(r.libraries));
  }) && ok;
  ok = await check('sem libraryfolders.vdf lança erro kind no-libraryfolders', function () {
    const dir = path.join(OUT, 'steam-sem-vdf');
    fs.mkdirSync(path.join(dir, 'steamapps'), { recursive: true });
    throwsKind(function () { steam.listSteamLibraries(dir); }, 'no-libraryfolders');
  }) && ok;

  console.log('[5] listInstalledGames e detectSteamGames');
  ok = await check('3 jogos ordenados por nome + 1 manifesto corrompido em skipped', function () {
    const r = steam.listInstalledGames(STEAM);
    assert.strictEqual(r.games.length, 3, JSON.stringify(r.games));
    assert.deepStrictEqual(r.games.map(function (g) { return g.name; }),
      ['Counter-Strike 2', 'Dota 2', 'Team Fortress 2']);
    assert.deepStrictEqual(r.games.map(function (g) { return g.appid; }), ['730', '570', '440']);
    assert.strictEqual(r.games[0].fullPath, path.join(LIB_A, 'steamapps', 'common', 'Counter-Strike 2'));
    assert.strictEqual(r.games[2].fullPath, path.join(STEAM, 'steamapps', 'common', 'Team Fortress 2'));
    assert.strictEqual(r.skipped.length, 1, JSON.stringify(r.skipped));
    assert.ok(r.skipped[0].file.endsWith('appmanifest_999.acf'), r.skipped[0].file);
  }) && ok;
  ok = await check('pasta inexistente lança erro kind no-steam', function () {
    throwsKind(function () { steam.listInstalledGames(path.join(OUT, 'nao-existe')); }, 'no-steam');
  }) && ok;
  ok = await check('detectSteamGames com hint: steamFound true e 3 jogos', async function () {
    const r = await steam.detectSteamGames({ hintPath: STEAM });
    assert.strictEqual(r.steamFound, true);
    assert.strictEqual(r.steamPath, path.resolve(STEAM));
    assert.strictEqual(r.games.length, 3);
    assert.strictEqual(r.libraries.length, 2);
  }) && ok;
  ok = await check('detectSteamGames sem Steam: steamFound false e lista vazia', async function () {
    const r = await steam.detectSteamGames({ hintPath: path.join(OUT, 'nao-steam') });
    assert.strictEqual(r.steamFound, false);
    assert.strictEqual(r.steamPath, null);
    assert.deepStrictEqual(r.games, []);
    assert.ok(r.tried.length >= 3, JSON.stringify(r.tried));
  }) && ok;

  console.log('[6] quickFileList');
  const arvore = path.join(OUT, 'arvore');
  fs.rmSync(arvore, { recursive: true, force: true });
  fs.mkdirSync(path.join(arvore, 'a', 'b', 'c', 'd', 'e'), { recursive: true });
  fs.writeFileSync(path.join(arvore, 'a', 'b', 'c', 'd', 'e', 'f.txt'), 'fundo');
  fs.writeFileSync(path.join(arvore, 'a', 'b', 'c', 'd', 'x.txt'), 'raso');
  fs.writeFileSync(path.join(arvore, 'raiz.txt'), 'raiz');
  ok = await check('respeita a profundidade máxima (4 pastas)', function () {
    const list = gd.quickFileList(arvore);
    const rels = list.map(function (f) { return f.rel; });
    assert.ok(rels.indexOf('raiz.txt') >= 0, JSON.stringify(rels));
    assert.ok(rels.indexOf('a/b/c/d/x.txt') >= 0, JSON.stringify(rels));
    assert.ok(rels.indexOf('a/b/c/d/e/f.txt') < 0, JSON.stringify(rels));
  }) && ok;
  const muitos = path.join(OUT, 'muitos');
  fs.rmSync(muitos, { recursive: true, force: true });
  fs.mkdirSync(muitos, { recursive: true });
  for (let i = 0; i < 30; i++) fs.writeFileSync(path.join(muitos, 'f' + String(i).padStart(2, '0') + '.txt'), 'x');
  ok = await check('respeita o teto de entradas', function () {
    assert.strictEqual(gd.quickFileList(muitos, { maxEntries: 10 }).length, 10);
    assert.strictEqual(gd.quickFileList(muitos).length, 30);
  }) && ok;
  const ignorar = path.join(OUT, 'ignorar');
  fs.rmSync(ignorar, { recursive: true, force: true });
  fs.mkdirSync(path.join(ignorar, 'node_modules'), { recursive: true });
  fs.mkdirSync(path.join(ignorar, '.git'), { recursive: true });
  fs.writeFileSync(path.join(ignorar, 'node_modules', 'x.js'), 'x');
  fs.writeFileSync(path.join(ignorar, '.git', 'config'), 'x');
  fs.writeFileSync(path.join(ignorar, 'ok.txt'), 'x');
  ok = await check('ignora node_modules e .git', function () {
    const rels = gd.quickFileList(ignorar).map(function (f) { return f.rel; });
    assert.deepStrictEqual(rels, ['ok.txt']);
  }) && ok;
  ok = await check('rel usa barras / e size vem preenchido', function () {
    const list = gd.quickFileList(path.join(T, 'jogo-falso-unity'));
    const d = list.find(function (f) { return f.rel === 'FakeGame_Data/StreamingAssets/dialogues.json'; });
    assert.ok(d, JSON.stringify(list.map(function (f) { return f.rel; })));
    assert.ok(d.size > 0, 'size=' + d.size);
    assert.ok(list.every(function (f) { return f.rel.indexOf('\\') < 0; }));
  }) && ok;

  console.log('[7] detectGameEngine nos 5 jogos falsos');
  ok = await check('ue5 → Unreal Engine, com paks e content localizados', function () {
    const d = gd.detectGameEngine(path.join(T, 'jogo-falso-ue5'));
    assert.strictEqual(d.engine, 'Unreal Engine');
    assert.strictEqual(d.confidence, 'alta');
    // Correção v4: .utoc prova IoStore, não UE5 — versão fica null
    // até ser lida do executável; o backend declara o contêiner.
    assert.strictEqual(d.version, null, 'version=' + d.version);
    assert.strictEqual(d.backend, 'IoStore (Zen)');
    assert.strictEqual(d.confidenceLevel, 'certeza');
    assert.strictEqual(d.paths.paks, path.join(T, 'jogo-falso-ue5', 'Game', 'Content', 'Paks'));
    assert.strictEqual(d.paths.content, path.join(T, 'jogo-falso-ue5', 'Game', 'Content'));
    assert.strictEqual(d.paths.dataDir, null);
  }) && ok;
  ok = await check('unity → Unity Mono, com _Data e textos localizados', function () {
    const d = gd.detectGameEngine(path.join(T, 'jogo-falso-unity'));
    assert.strictEqual(d.engine, 'Unity');
    assert.strictEqual(d.backend, 'Mono');
    assert.strictEqual(d.version, '2022.3.10f1');
    assert.strictEqual(d.paths.dataDir, path.join(T, 'jogo-falso-unity', 'FakeGame_Data'));
    assert.ok(d.paths.textFiles.some(function (p) { return p.endsWith('dialogues.json'); }), JSON.stringify(d.paths.textFiles));
  }) && ok;
  ok = await check('godot → Godot, com o .pck listado', function () {
    const d = gd.detectGameEngine(path.join(T, 'jogo-falso-godot'));
    assert.strictEqual(d.engine, 'Godot');
    assert.strictEqual(d.confidence, 'alta');
    assert.strictEqual(d.paths.pckFiles.length, 1);
    assert.ok(d.paths.pckFiles[0].endsWith('game.pck'), d.paths.pckFiles[0]);
  }) && ok;
  ok = await check('renpy → Ren\'Py, com game/ localizado', function () {
    const d = gd.detectGameEngine(path.join(T, 'jogo-falso-renpy'));
    assert.strictEqual(d.engine, 'Ren\'Py');
    assert.strictEqual(d.confidence, 'alta');
    assert.strictEqual(d.paths.gameDir, path.join(T, 'jogo-falso-renpy', 'game'));
  }) && ok;
  ok = await check('rpgmaker → RPG Maker, com data/ e os JSONs localizados', function () {
    const d = gd.detectGameEngine(path.join(T, 'jogo-falso-rpgmaker'));
    assert.strictEqual(d.engine, 'RPG Maker');
    assert.strictEqual(d.paths.dataJsonDir, path.join(T, 'jogo-falso-rpgmaker', 'data'));
    assert.strictEqual(d.paths.textFiles.length, 3, JSON.stringify(d.paths.textFiles));
  }) && ok;
  ok = await check('pasta inexistente: retorno honesto sem exceção (v4.0.1, guarda de pasta vazia)', function () {
    const d = gd.detectGameEngine(path.join(T, 'nao-existe'));
    assert.strictEqual(d.status, 'desconhecido', JSON.stringify(d.status));
    assert.strictEqual(d.detectError, 'no-folder', JSON.stringify(d.detectError));
    assert.strictEqual(d.needsConfirmation, true);
  }) && ok;

  console.log('[8] findTextLocations por engine');
  ok = await check('Unreal: paks + 3 .locres', function () {
    const locs = gd.findTextLocations(path.join(T, 'jogo-falso-ue5'), 'Unreal Engine');
    assert.ok(kinds(locs).indexOf('paks') >= 0, JSON.stringify(kinds(locs)));
    assert.strictEqual(kinds(locs).filter(function (k) { return k === 'locres'; }).length, 3);
    assert.ok(locs.some(function (l) { return l.path.endsWith('Game/Content/Paks'); }));
  }) && ok;
  ok = await check('Unreal sem engineName: detecta sozinho', function () {
    const locs = gd.findTextLocations(path.join(T, 'jogo-falso-ue5'));
    assert.ok(kinds(locs).indexOf('paks') >= 0, JSON.stringify(kinds(locs)));
  }) && ok;
  ok = await check('Unity: globalgamemanagers + 2 .assets + streamingassets', function () {
    const locs = gd.findTextLocations(path.join(T, 'jogo-falso-unity'), 'Unity');
    assert.ok(kinds(locs).indexOf('data-dir') >= 0, JSON.stringify(kinds(locs)));
    assert.ok(kinds(locs).indexOf('globalgamemanagers') >= 0, JSON.stringify(kinds(locs)));
    assert.strictEqual(kinds(locs).filter(function (k) { return k === 'assets'; }).length, 2);
    assert.ok(kinds(locs).indexOf('streamingassets') >= 0, JSON.stringify(kinds(locs)));
  }) && ok;
  ok = await check('Godot: 1 .pck', function () {
    const locs = gd.findTextLocations(path.join(T, 'jogo-falso-godot'), 'Godot');
    assert.strictEqual(kinds(locs).filter(function (k) { return k === 'pck'; }).length, 1);
    assert.ok(locs[0].path.endsWith('game.pck'), locs[0].path);
  }) && ok;
  ok = await check('Ren\'Py: 3 .rpy + pasta tl', function () {
    const locs = gd.findTextLocations(path.join(T, 'jogo-falso-renpy'), 'Ren\'Py');
    assert.strictEqual(kinds(locs).filter(function (k) { return k === 'rpy'; }).length, 3);
    assert.ok(kinds(locs).indexOf('tl') >= 0, JSON.stringify(kinds(locs)));
    assert.ok(kinds(locs).indexOf('rpa') >= 0, JSON.stringify(kinds(locs)));
  }) && ok;
  ok = await check('RPG Maker: pasta data-json com 3 JSONs', function () {
    const locs = gd.findTextLocations(path.join(T, 'jogo-falso-rpgmaker'), 'RPG Maker');
    assert.strictEqual(locs.length, 1, JSON.stringify(locs));
    assert.strictEqual(locs[0].kind, 'data-json');
    assert.ok(locs[0].path.endsWith('data'), locs[0].path);
    assert.ok(locs[0].detail.indexOf('3 arquivo') >= 0, locs[0].detail);
  }) && ok;

  console.log('[9] detectInstalledGames');
  ok = await check('cada jogo ganha a engine; pasta sumida vira Desconhecida', function () {
    const lista = [
      { appid: '1', name: 'Falso UE5', installdir: 'Falso UE5', fullPath: path.join(T, 'jogo-falso-ue5') },
      { appid: '2', name: 'Falso Unity', installdir: 'Falso Unity', fullPath: path.join(T, 'jogo-falso-unity') },
      { appid: '3', name: 'Sumido', installdir: 'Sumido', fullPath: path.join(T, 'nao-existe') }
    ];
    const r = gd.detectInstalledGames(lista);
    assert.strictEqual(r[0].engine, 'Unreal Engine');
    assert.strictEqual(r[1].engine, 'Unity');
    assert.strictEqual(r[1].backend, 'Mono');
    assert.strictEqual(r[2].engine, 'Desconhecida');
    assert.strictEqual(r[2].detectError, 'no-folder');
    assert.strictEqual(r[0].name, 'Falso UE5');
  }) && ok;

  if (savedSteamPath === undefined) delete process.env.STEAM_PATH;
  else process.env.STEAM_PATH = savedSteamPath;

  console.log(ok ? '\nTODOS OS TESTES PASSARAM' : '\nHOUVE FALHAS — ver acima');
  process.exit(ok ? 0 : 1);
}

main().catch(function (err) { console.error('ERRO FATAL:', err); process.exit(1); });

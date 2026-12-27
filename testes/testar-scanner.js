'use strict';
/* Testes do Scanner de Localização (só Node, sem Electron).
   Valida: detecção de engine, classificação, magic bytes, pastas de
   idioma, amostragem de strings, detecção de criptografia, fontes/
   texturas, manifesto + diff, geração dos 3 relatórios e, na v1.2,
   o módulo de extração (extract.js) com mock do UEExtractor.exe.
   Uso: node testes/testar-scanner.js  (sai com código 1 se falhar) */
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const crypto = require('crypto');
const { scanGame } = require('../src/scanner');
const { saveReports } = require('../src/report');
const extract = require('../src/extract');
const { EventEmitter } = require('events');

const T = path.join(__dirname);
const OUT = path.join(T, 'saida');

function find(cands, rel) { return cands.find(function (c) { return c.rel === rel; }); }
function check(name, fn) {
  try { fn(); console.log('  PASS ' + name); return true; }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); return false; }
}

async function main() {
  let ok = true;
  fs.mkdirSync(OUT, { recursive: true });

  console.log('[1] Jogo falso Unity (Mono)');
  const u = await scanGame(path.join(T, 'jogo-falso-unity'));
  ok = check('engine = Unity / Mono', function () {
    assert.strictEqual(u.engine.name, 'Unity');
    assert.strictEqual(u.engine.backend, 'Mono');
    assert.strictEqual(u.engine.confidence, 'alta');
  }) && ok;
  ok = check('versão lida de globalgamemanagers', function () {
    assert.strictEqual(u.engine.version, '2022.3.10f1');
  }) && ok;
  ok = check('dialogues.json = ALTA com 3 textos', function () {
    const c = find(u.candidates, 'FakeGame_Data/StreamingAssets/dialogues.json');
    assert.ok(c && c.category === 'ALTA');
    assert.ok(c.estStrings >= 3, 'estStrings=' + c.estStrings);
    assert.ok(c.samples.join(' ').indexOf('Hello, traveler') >= 0);
  }) && ok;
  ok = check('resources.assets = MÉDIA, formato UnityFS, sem amostra de contêiner (D2 v4.0.3)', function () {
    const c = find(u.candidates, 'FakeGame_Data/resources.assets');
    assert.ok(c && c.category === 'MÉDIA');
    assert.ok((c.format || '').indexOf('UnityFS') === 0, 'format=' + c.format);
    assert.deepStrictEqual(c.samples, []);
    assert.ok(/não exibida como texto/.test(c.samplesNote || ''));
  }) && ok;
  ok = check('pastas de idioma en e fr encontradas', function () {
    const names = u.languages.map(function (l) { return l.name; });
    assert.ok(names.indexOf('en') >= 0 && names.indexOf('fr') >= 0, JSON.stringify(names));
  }) && ok;
  ok = check('fonte e textura sinalizadas', function () {
    assert.ok(u.fonts.length === 1 && u.textures.length === 1);
    assert.ok(u.risks.some(function (r) { return r.type === 'fonte'; }));
    assert.ok(u.risks.some(function (r) { return r.type === 'texto-em-imagem'; }));
  }) && ok;
  ok = check('exe/dll = BAIXA', function () {
    const c = find(u.candidates, 'FakeGame.exe');
    assert.ok(c && c.category === 'BAIXA');
  }) && ok;

  console.log('[2] Jogo falso UE5 (IoStore + .pak)');
  const e = await scanGame(path.join(T, 'jogo-falso-ue5'));
  ok = check('engine = Unreal Engine / IoStore sem inventar UE5', function () {
    assert.strictEqual(e.engine.name, 'Unreal Engine');
    assert.strictEqual(e.engine.confidence, 'alta');
    // Correção v4: .utoc prova IoStore, NÃO prova UE5 (IoStore existe
    // desde UE4.25/4.26). Sem string de versão no executável, a
    // versão fica null e o backend declara o contêiner.
    assert.strictEqual(e.engine.backend, 'IoStore (Zen)');
    assert.strictEqual(e.engine.version, null, 'version=' + e.engine.version);
    assert.strictEqual(e.engine.confidenceLevel, 'certeza');
    assert.strictEqual(e.engine.needsConfirmation, false);
  }) && ok;
  ok = check('.locres = ALTA com magia LOCRES', function () {
    const c = find(e.candidates, 'Game/Content/Localization/en/Game.locres');
    assert.ok(c && c.category === 'ALTA');
    assert.ok((c.format || '').indexOf('LOCRES') === 0, 'format=' + c.format);
    assert.ok(c.samples.join(' ').indexOf('Hello') >= 0);
  }) && ok;
  ok = check('pakchunk0 = MÉDIA, rodapé íntegro, não criptografado', function () {
    const c = find(e.candidates, 'Game/Content/Paks/pakchunk0-Windows.pak');
    assert.ok(c && c.category === 'MÉDIA');
    assert.ok((c.format || '').indexOf('PAK (Unreal') === 0, 'format=' + c.format);
    assert.strictEqual(c.encrypted, false);
  }) && ok;
  ok = check('pakchunk1 = criptografia detectada (sem magia no rodapé)', function () {
    const c = find(e.candidates, 'Game/Content/Paks/pakchunk1-Windows.pak');
    assert.ok(c && c.encrypted === true);
    assert.ok(e.risks.some(function (r) { return r.type === 'criptografia'; }));
  }) && ok;
  ok = check('idiomas en/fr/de encontrados', function () {
    const names = e.languages.map(function (l) { return l.name; });
    assert.ok(['en', 'fr', 'de'].every(function (x) { return names.indexOf(x) >= 0; }), JSON.stringify(names));
  }) && ok;
  ok = check('lista "o que enviar" traz .locres e .pak', function () {
    const rels = e.toSend.map(function (t) { return t.rel; });
    assert.ok(rels.some(function (r) { return r.endsWith('Game.locres'); }));
    assert.ok(rels.some(function (r) { return r.endsWith('.pak'); }));
  }) && ok;

  console.log('[3] Outras engines');
  const g = await scanGame(path.join(T, 'jogo-falso-godot'));
  ok = check('Godot detectado (.pck GDPC)', function () {
    assert.strictEqual(g.engine.name, 'Godot');
    assert.strictEqual(g.engine.confidence, 'alta');
  }) && ok;
  const r = await scanGame(path.join(T, 'jogo-falso-renpy'));
  ok = check('Ren\'Py detectado (game/ .rpy + .rpa)', function () {
    assert.strictEqual(r.engine.name, 'Ren\'Py');
    const c = find(r.candidates, 'game/script.rpy');
    assert.ok(c && c.category === 'ALTA');
    assert.ok(c.samples.join(' ').indexOf('Hello, welcome') >= 0);
  }) && ok;
  const m = await scanGame(path.join(T, 'jogo-falso-rpgmaker'));
  ok = check('RPG Maker detectado (data/*.json)', function () {
    assert.strictEqual(m.engine.name, 'RPG Maker');
    const c = find(m.candidates, 'data/Actors.json');
    assert.ok(c && c.category === 'ALTA');
  }) && ok;

  console.log('[4] Relatórios HTML + JSON + Markdown');
  const files = saveReports(e, path.join(OUT, 'relatorio-ue5'));
  ok = check('4 arquivos gerados (html/json/md/manifesto)', function () {
    ['html', 'json', 'md', 'manifest'].forEach(function (k) { assert.ok(fs.existsSync(files[k]), k); });
  }) && ok;
  ok = check('JSON válido e com engine', function () {
    const j = JSON.parse(fs.readFileSync(files.json, 'utf8'));
    assert.strictEqual(j.engine.name, 'Unreal Engine');
    assert.ok(j.candidates.length >= 8);
  }) && ok;
  ok = check('HTML contém nome do jogo, engine e tabela', function () {
    const h = fs.readFileSync(files.html, 'utf8');
    assert.ok(h.indexOf('jogo-falso-ue5') >= 0);
    assert.ok(h.indexOf('Unreal Engine') >= 0);
    assert.ok(h.indexOf('Game.locres') >= 0);
  }) && ok;
  ok = check('Markdown contém seções', function () {
    const md = fs.readFileSync(files.md, 'utf8');
    assert.ok(md.indexOf('## Engine detectada') >= 0);
    assert.ok(md.indexOf('## O que guardar para quem for traduzir') >= 0);
  }) && ok;

  console.log('[5] Manifesto + diff (update do jogo)');
  // Simula um update: altera o .locres em inglês e adiciona um arquivo novo.
  const locPath = path.join(T, 'jogo-falso-ue5/Game/Content/Localization/en/Game.locres');
  const before = JSON.parse(fs.readFileSync(files.manifest, 'utf8')).files;
  fs.appendFileSync(locPath, Buffer.from('New line added by update.\0'));
  fs.writeFileSync(path.join(T, 'jogo-falso-ue5/Game/Content/Paks/pakchunk2-Windows.pak'), Buffer.alloc(1024));
  const e2 = await scanGame(path.join(T, 'jogo-falso-ue5'), { previousManifest: before });
  ok = check('diff detecta 1 modificado + 1 novo', function () {
    assert.ok(e2.manifestDiff, 'sem manifestDiff');
    assert.strictEqual(e2.manifestDiff.modified.length, 1, JSON.stringify(e2.manifestDiff.modified));
    assert.strictEqual(e2.manifestDiff.added.length, 1, JSON.stringify(e2.manifestDiff.added));
    assert.ok(e2.manifestDiff.modified[0].indexOf('Game.locres') >= 0);
  }) && ok;
  // Restaura os arquivos falsos para o estado original.
  fs.unlinkSync(path.join(T, 'jogo-falso-ue5/Game/Content/Paks/pakchunk2-Windows.pak'));
  const { execFileSync } = require('child_process');
  execFileSync('node', [path.join(__dirname, 'criar-jogos-falsos.js')], { stdio: 'ignore' });

  console.log('[6] Correções v1.1 (manifesto completo + CrashReportClient ignorado)');
  // Pasta temporária: UE5 com .ucas esparso de 600 MB (> antigo limite de
  // 512 MB) e um CrashReportClient.pak com frases que inflariam a contagem.
  const v11 = path.join(T, 'jogo-falso-v11');
  try {
    fs.rmSync(v11, { recursive: true, force: true });
    fs.mkdirSync(path.join(v11, 'Game/Content/Paks'), { recursive: true });
    fs.mkdirSync(path.join(v11, 'Engine/Programs/CrashReportClient/Content/Paks'), { recursive: true });
    const footer = Buffer.alloc(64);
    footer.writeUInt32LE(0x5A6F12E1, 8); // magia do .pak no rodapé
    // .pak normal com magia + frases (conta nos textos).
    const pakBody = Buffer.concat([
      Buffer.from('The oracle speaks in riddles. Choose your aspiration wisely. '),
      Buffer.from('The city remembers every choice you make. '),
      crypto.randomBytes(1024)
    ]);
    fs.writeFileSync(path.join(v11, 'Game/Content/Paks/pakchunk0-Windows.pak'), Buffer.concat([pakBody, footer]));
    // .ucas esparso de 600 MB: ocupa ~0 bytes em disco, mas o stat diz 600 MB.
    const ucasPath = path.join(v11, 'Game/Content/Paks/big-Windows.ucas');
    fs.writeFileSync(ucasPath, Buffer.alloc(0));
    fs.truncateSync(ucasPath, 600 * 1024 * 1024);
    // CrashReportClient.pak com frases (NÃO pode contar nem ser enviado).
    const crashBody = Buffer.concat([
      Buffer.from('Crash reporter error message. Please send this report to the developers. '),
      Buffer.from('The application has crashed unexpectedly. '),
      crypto.randomBytes(1024)
    ]);
    fs.writeFileSync(path.join(v11, 'Engine/Programs/CrashReportClient/Content/Paks/CrashReportClient.pak'), Buffer.concat([crashBody, footer]));

    const v = await scanGame(v11);
    ok = check('manifesto tem TODOS os arquivos, incluindo o .ucas de 600 MB', function () {
      assert.strictEqual(Object.keys(v.manifest).length, v.stats.totalFiles, 'manifest=' + Object.keys(v.manifest).length + ' total=' + v.stats.totalFiles);
      const m = v.manifest['Game/Content/Paks/big-Windows.ucas'];
      assert.ok(m, 'ucas fora do manifesto');
      assert.ok(/^[0-9a-f]{64}$/.test(m.sha256), 'sha=' + m.sha256);
      assert.strictEqual(m.size, 600 * 1024 * 1024);
    }) && ok;
    ok = check('CrashReportClient.pak = BAIXA, marcado nonGame, sem strings contadas', function () {
      const c = find(v.candidates, 'Engine/Programs/CrashReportClient/Content/Paks/CrashReportClient.pak');
      assert.ok(c, 'candidato não encontrado');
      assert.strictEqual(c.category, 'BAIXA', 'category=' + c.category);
      assert.strictEqual(c.nonGame, true);
      assert.strictEqual(c.estStrings, 0, 'estStrings=' + c.estStrings);
    }) && ok;
    ok = check('CrashReportClient fora de "o que enviar"; esforço em contêiner é desconhecido (v4.0.1 N3)', function () {
      assert.ok(!v.toSend.some(function (t) { return t.rel.indexOf('CrashReportClient') >= 0; }), JSON.stringify(v.toSend));
      // v4.0.1 (dogfooding N3): amostra de cabeça de contêiner não é total
      // de textos — sem ALTA/texto solto, o total é null, não a soma.
      assert.strictEqual(v.effort.totalStrings, null, 'total=' + v.effort.totalStrings);
      assert.ok(/desconhecido/i.test(v.effort.level), 'level=' + v.effort.level);
    }) && ok;
    ok = check('lista "ignored" registra o crash reporter', function () {
      assert.strictEqual(v.ignored.length, 1, JSON.stringify(v.ignored));
      assert.ok(v.ignored[0].rel.indexOf('CrashReportClient.pak') >= 0);
    }) && ok;
    const v11files = saveReports(v, path.join(OUT, 'relatorio-v11'));
    ok = check('relatórios MD e HTML mencionam o crash reporter ignorado', function () {
      const md = fs.readFileSync(v11files.md, 'utf8');
      assert.ok(md.indexOf('Ignorados: 1 arquivo(s) do CrashReportClient') >= 0, md);
      const h = fs.readFileSync(v11files.html, 'utf8');
      assert.ok(h.indexOf('Ignorados: 1 arquivo(s) do CrashReportClient') >= 0);
      assert.ok(md.indexOf('**Scanner:** v4.1.0') >= 0, 'versão no MD');
    }) && ok;
  } finally {
    fs.rmSync(v11, { recursive: true, force: true });
  }

  console.log('[7] Extração de textos v1.2 (módulo extract.js, com mock do .exe)');
  // Mock do spawn: simula o UEExtractor.exe (Windows/.NET, impossível de
  // executar nesta VM Linux). O mock recebe (exePath, args, opts) e
  // devolve um processo falso (EventEmitter com stdout/stderr + close).
  function mockSpawn(behavior) {
    return function (exePath, args, opts) {
      const proc = new EventEmitter();
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      const outCsv = args[1];
      setImmediate(function () {
        if (behavior === 'spawn-error') {
          const e = new Error('spawn UEExtractor.exe ENOENT');
          e.code = 'ENOENT';
          proc.emit('error', e);
          return;
        }
        if (behavior === 'success') {
          const csv = 'key,source,Translation\n' +
            '4A6FDB1549E45F6C5D8D739129686E2F,Hello traveler,\n' +
            '9B2C77AA10D34F8E6A5B4C3D2E1F0A9B,"Choose your aspiration, hero",\n' +
            'C1D2E3F4A5B6C7D8E9F0A1B2C3D4E5F6,A cidade lembra cada escolha,\n';
          fs.mkdirSync(path.dirname(outCsv), { recursive: true });
          fs.writeFileSync(outCsv, csv, 'utf8');
          proc.stdout.emit('data', Buffer.from('Extracting...\nDone.\n'));
          proc.emit('close', 0);
          return;
        }
        if (behavior === 'dotnet') {
          proc.stderr.emit('data', Buffer.from('You must install .NET to run this application.\nThe framework \'Microsoft.NETCore.App\', version \'10.0.0\' was not found.\n'));
          proc.emit('close', 2147450774);
          return;
        }
        if (behavior === 'usmap') {
          proc.stderr.emit('data', Buffer.from('Error: could not find usmap file. Mapping not found for this game.\n'));
          proc.emit('close', 1);
          return;
        }
        if (behavior === 'no-csv') { proc.emit('close', 0); return; }
        if (behavior === 'aes') {
          proc.stderr.emit('data', Buffer.from('Error: pak is encrypted, AES key required to decrypt.\n'));
          proc.emit('close', 1);
          return;
        }
        proc.emit('close', 1);
      });
      return proc;
    };
  }
  const fakeApp = path.join(T, 'app-falso-v12');
  const fakeGame = path.join(T, 'jogo-falso-ue5');
  const fakeExe = path.join(fakeApp, 'tools', 'UEExtractor', 'UEExtractor.exe');
  const outDir = path.join(OUT, 'extracao-v12');
  try {
    fs.rmSync(fakeApp, { recursive: true, force: true });
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(fakeExe), { recursive: true });
    fs.writeFileSync(fakeExe, Buffer.alloc(0));

    ok = check('findUEExtractor acha o .exe embutido (tools/UEExtractor)', function () {
      const f = extract.findUEExtractor(fakeApp);
      assert.strictEqual(f.found, true);
      assert.strictEqual(f.exePath, fakeExe);
      assert.strictEqual(f.bundled, true);
    }) && ok;
    ok = check('findUEExtractor não acha nada sem o .exe', function () {
      const f = extract.findUEExtractor(path.join(T, 'app-vazio'));
      assert.strictEqual(f.found, false);
      assert.strictEqual(f.exePath, null);
    }) && ok;
    ok = check('só Unreal Engine é extraível com UEExtractor', function () {
      assert.strictEqual(extract.isExtractable('Unreal Engine'), true);
      assert.strictEqual(extract.isExtractable('Unity'), false);
      assert.strictEqual(extract.isExtractable('Godot'), false);
    }) && ok;
    ok = check('parseUEExtractorCSV conta linhas e lida com vírgulas entre aspas', function () {
      const p = extract.parseUEExtractorCSV(
        'key,source,Translation\n' +
        'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA,Hello,\n' +
        'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB,"Hello, world",\n' +
        'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC,"Ele disse ""olá"", então",\n');
      assert.strictEqual(p.total, 3, JSON.stringify(p));
      assert.strictEqual(p.rows[1].source, 'Hello, world');
      assert.strictEqual(p.rows[2].source, 'Ele disse "olá", então');
      assert.ok(p.samples.length === 3);
    }) && ok;

    const resOk = await extract.runExtraction(
      { exePath: fakeExe, gameFolder: fakeGame, outDir: outDir, spawn: mockSpawn('success') });
    ok = check('extração com mock: CSV gerado é lido e contado (3 textos)', function () {
      assert.strictEqual(resOk.ok, true, JSON.stringify(resOk));
      assert.ok(resOk.csvPath.endsWith('jogo-falso-ue5_locres.csv'), resOk.csvPath);
      assert.strictEqual(resOk.total, 3, 'total=' + resOk.total);
      assert.ok(fs.existsSync(resOk.csvPath));
      assert.ok(resOk.samples.join(' ').indexOf('Hello traveler') >= 0);
    }) && ok;

    const resNoExe = await extract.runExtraction(
      { exePath: path.join(T, 'app-vazio', 'UEExtractor.exe'), gameFolder: fakeGame, outDir: outDir, spawn: mockSpawn('success') });
    ok = check('.exe ausente gera kind missing-exe com orientação de download', function () {
      assert.strictEqual(resNoExe.ok, false);
      assert.strictEqual(resNoExe.kind, 'missing-exe', JSON.stringify(resNoExe));
      assert.ok(resNoExe.message.indexOf('UEExtractor.exe') >= 0);
    }) && ok;

    const resSpawnErr = await extract.runExtraction(
      { exePath: fakeExe, gameFolder: fakeGame, outDir: outDir, spawn: mockSpawn('spawn-error') });
    ok = check('falha ao iniciar o processo (ENOENT) vira missing-exe', function () {
      assert.strictEqual(resSpawnErr.ok, false);
      assert.strictEqual(resSpawnErr.kind, 'missing-exe', JSON.stringify(resSpawnErr));
    }) && ok;

    const resDotnet = await extract.runExtraction(
      { exePath: fakeExe, gameFolder: fakeGame, outDir: outDir, spawn: mockSpawn('dotnet') });
    ok = check('erro de .NET 10 ausente é identificado (kind dotnet-missing)', function () {
      assert.strictEqual(resDotnet.ok, false);
      assert.strictEqual(resDotnet.kind, 'dotnet-missing', JSON.stringify(resDotnet));
      assert.ok(resDotnet.message.indexOf('.NET 10') >= 0);
    }) && ok;

    const resUsmap = await extract.runExtraction(
      { exePath: fakeExe, gameFolder: fakeGame, outDir: outDir, spawn: mockSpawn('usmap') });
    ok = check('.usmap ausente é identificado (kind usmap-missing, sem link inventado)', function () {
      assert.strictEqual(resUsmap.ok, false);
      assert.strictEqual(resUsmap.kind, 'usmap-missing', JSON.stringify(resUsmap));
      assert.ok(resUsmap.message.indexOf('.usmap') >= 0);
    }) && ok;

    const resAes = await extract.runExtraction(
      { exePath: fakeExe, gameFolder: fakeGame, outDir: outDir, spawn: mockSpawn('aes') });
    ok = check('pacote com AES é identificado (kind aes)', function () {
      assert.strictEqual(resAes.ok, false);
      assert.strictEqual(resAes.kind, 'aes', JSON.stringify(resAes));
    }) && ok;

    const resNoCsv = await extract.runExtraction(
      { exePath: fakeExe, gameFolder: fakeGame, outDir: path.join(OUT, 'extracao-v12-vazia'), spawn: mockSpawn('no-csv') });
    ok = check('saída 0 sem CSV gera kind no-texts', function () {
      assert.strictEqual(resNoCsv.ok, false);
      assert.strictEqual(resNoCsv.kind, 'no-texts', JSON.stringify(resNoCsv));
    }) && ok;

    ok = check('constantes da v1.2: versão do UEExtractor e links oficiais', function () {
      assert.strictEqual(extract.UEEXTRACTOR_VERSION, '1.0.8.8');
      assert.ok(extract.UEEXTRACTOR_RELEASES_URL.indexOf('github.com/SolicenTEAM/UEExtractor') >= 0);
      assert.ok(extract.DOTNET_URL.indexOf('dotnet.microsoft.com') >= 0);
      assert.ok(extract.UEEXTRACTOR_ZIP_SHA256.length === 64);
    }) && ok;
  } finally {
    fs.rmSync(fakeApp, { recursive: true, force: true });
  }

  console.log('[8] Extração de diálogos v1.3 (módulo dialogues.js, com mock das 3 ferramentas)');
  const dialogues = require('../src/dialogues');
  // Mock do spawn: simula retoc.exe, repak.exe e UE4TextExtractor.exe
  // (todos Windows, impossíveis de executar nesta VM Linux). O mock
  // recebe (exePath, args, opts) e devolve um processo falso; o
  // comportamento de cada ferramenta vem do mapa `behaviors`.
  const TXT_EXEMPLO = '=>{}\n' +
    '=># base\\CharacterDetailPanel.uexp\n' +
    '=>[01AF167448C107A9269271AEE0719BA5][3934672951]\n' +
    'Passive\n' +
    '=>[7F64D1054D3A83231D1F91A1E94AC7DC][3156878326]\n' +
    'Ultimate Attack\n' +
    '=># base\\NavigationGameMode.uexp\n' +
    '=>[880AAECB44E4CFCAE71E869BAA32B605][1297655859]\n' +
    'RIGHT CLICK = Exit Navigation System\n' +
    'LEFT CLICK = Select Nebula\n' +
    '=>[A5AAD36E4F9C69C484F1479390981B35][1125700625]\n' +
    'RIGHT CLICK = Return to Galaxy\n' +
    '=>{[END]}\n';
  // v1.3.2: .txt que o mock do UE4TextExtractor escreve para cada pasta
  // de entrada (o conteúdo depende da pasta — assim o teste prova que
  // a mesclagem juntou os textos de todas as pastas sem perder nada).
  // A pasta UI repete a chave AAAA… (de Dialogue) para provar a
  // deduplicação entre pastas. A pasta desempacotada inteira (modo
  // fallback) devolve o TXT_EXEMPLO.
  function txtForFolderV132(inputDir) {
    const base = path.basename(String(inputDir || ''));
    if (base === 'Dialogue') {
      return '=>{}\n=># Intro.uexp\n=>[AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA][111]\nFala da intro\n' +
        '=>[BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB][222]\nFala do ato 1\n=>{[END]}\n';
    }
    if (base === 'UI') {
      return '=>{}\n=># Menu.uexp\n=>[AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA][111]\nFala da intro (duplicada)\n' +
        '=>[CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC][333]\nBotão Continuar\n=>{[END]}\n';
    }
    if (base === 'Maps') {
      return '=>{}\n=># Level.umap\n=>[DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD][444]\nNome do mapa\n=>{[END]}\n';
    }
    if (base.indexOf('soltos-') === 0) {
      return '=>{}\n=># Loose.uexp\n=>[EEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE][555]\nTexto solto\n=>{[END]}\n';
    }
    if (base === 'unpacked') return TXT_EXEMPLO;
    return '=>{}\n=>{[END]}\n';
  }
  function mockDialogueSpawn(behaviors) {
    return function (exePath, args, opts) {
      const proc = new EventEmitter();
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      const base = path.basename(exePath).toLowerCase();
      setImmediate(function () {
        try {
          if (base.indexOf('retoc') >= 0) {
            const b = behaviors.retoc || 'success';
            if (b === 'spawn-error') {
              const e = new Error('spawn retoc.exe ENOENT'); e.code = 'ENOENT';
              proc.emit('error', e); return;
            }
            if (b === 'fail') {
              proc.stderr.emit('data', Buffer.from('Error: failed to convert container.\n'));
              proc.emit('close', 1); return;
            }
            if (b === 'aes') {
              proc.stderr.emit('data', Buffer.from('Error: container is encrypted, AES key required to decrypt.\n'));
              proc.emit('close', 1); return;
            }
            // success: cria o .pak legado (último argumento).
            const outPak = args[args.length - 1];
            fs.mkdirSync(path.dirname(outPak), { recursive: true });
            fs.writeFileSync(outPak, Buffer.alloc(1024));
            proc.stdout.emit('data', Buffer.from('Extracted 12 legacy assets to "' + outPak + '"\n'));
            proc.emit('close', 0); return;
          }
          if (base.indexOf('repak') >= 0) {
            const b = behaviors.repak || 'success';
            const outIdx = args.indexOf('--output');
            const outDir = outIdx >= 0 ? args[outIdx + 1] : path.join(process.cwd(), 'unpacked');
            fs.mkdirSync(outDir, { recursive: true });
            if (b === 'empty') { proc.emit('close', 0); return; }
            if (b === 'content-tree') {
              // Árvore de conteúdo de jogo fictício (v1.3.2): XYZ/Content
              // com Dialogue, WwiseAudio, Maps, um arquivo solto e uma
              // pasta sem assets; Engine/Content com UI.
              const mk = function (rel) { fs.mkdirSync(path.join(outDir, rel), { recursive: true }); };
              const put = function (rel) { fs.writeFileSync(path.join(outDir, rel), Buffer.alloc(512)); };
              mk('XYZ/Content/Dialogue');
              put('XYZ/Content/Dialogue/Intro.uasset'); put('XYZ/Content/Dialogue/Intro.uexp'); put('XYZ/Content/Dialogue/Act1.umap');
              mk('XYZ/Content/WwiseAudio/Media'); put('XYZ/Content/WwiseAudio/Media/994050724.uasset');
              mk('XYZ/Content/Maps'); put('XYZ/Content/Maps/Level.umap');
              mk('Engine/Content/UI'); put('Engine/Content/UI/Menu.uasset');
              put('XYZ/Content/Loose.uasset'); put('XYZ/Content/Loose.uexp');
              mk('XYZ/Content/Empty'); fs.writeFileSync(path.join(outDir, 'XYZ/Content/Empty/dummy.txt'), 'x', 'utf8');
              proc.stdout.emit('data', Buffer.from('Unpacked 8 files\n'));
              proc.emit('close', 0); return;
            }
            fs.mkdirSync(path.join(outDir, 'Game', 'Dialogue'), { recursive: true });
            fs.writeFileSync(path.join(outDir, 'Game', 'Dialogue', 'IntroDialogue.uasset'), Buffer.alloc(512));
            fs.writeFileSync(path.join(outDir, 'Game', 'Dialogue', 'IntroDialogue.uexp'), Buffer.alloc(512));
            fs.writeFileSync(path.join(outDir, 'Game', 'Dialogue', 'Act1.umap'), Buffer.alloc(512));
            proc.stdout.emit('data', Buffer.from('Unpacked 3 files\n'));
            proc.emit('close', 0); return;
          }
          if (base.indexOf('ue4textextractor') >= 0) {
            const b = behaviors.textextractor || 'success';
            const outTxt = args[1];
            (behaviors._calls = behaviors._calls || []).push(args[0]);
            if (b === 'fail-all') {
              proc.stderr.emit('data', Buffer.from('Fatal: could not read UE4 assets (bad magic).\n'));
              proc.emit('close', 1); return;
            }
            if (b === 'per-folder' || (typeof b === 'string' && b.indexOf('crash-on:') === 0)) {
              const crashName = (typeof b === 'string' && b.indexOf('crash-on:') === 0) ? b.slice('crash-on:'.length) : null;
              if (crashName && String(args[0]).toLowerCase().indexOf(crashName.toLowerCase()) >= 0) {
                proc.stderr.emit('data', Buffer.from('XYZ\\Content\\WwiseAudio\\Localized\\en-US\\Media\\994050724.uasset\n'));
                proc.emit('close', 3221226505); return;
              }
              fs.mkdirSync(path.dirname(outTxt), { recursive: true });
              fs.writeFileSync(outTxt, txtForFolderV132(args[0]), 'utf8');
              proc.stdout.emit('data', Buffer.from('Done.\n'));
              proc.emit('close', 0); return;
            }
            if (b === 'fail') {
              proc.stderr.emit('data', Buffer.from('Fatal: could not read UE4 assets (bad magic).\n'));
              proc.emit('close', 1); return;
            }
            if (b === 'no-txt') {
              // Sai com código 0 mas não escreve o .txt (v1.3.1).
              proc.stdout.emit('data', Buffer.from('Done, 0 texts found.\n'));
              proc.emit('close', 0); return;
            }
            fs.mkdirSync(path.dirname(outTxt), { recursive: true });
            fs.writeFileSync(outTxt, b === 'empty-txt' ? '' : (b === 'garbage-txt' ? 'isto não é o formato esperado\nsegunda linha sem marcador\n' : TXT_EXEMPLO), 'utf8');
            proc.stdout.emit('data', Buffer.from('Done.\n'));
            proc.emit('close', 0); return;
          }
          proc.emit('close', 1);
        } catch (e) {
          proc.emit('error', e);
        }
      });
      return proc;
    };
  }
  const fakeApp13 = path.join(T, 'app-falso-v13');
  const fakeGame13 = path.join(T, 'jogo-falso-ue5');
  const outDir13 = path.join(OUT, 'dialogos-v13');
  try {
    fs.rmSync(fakeApp13, { recursive: true, force: true });
    fs.rmSync(outDir13, { recursive: true, force: true });
    ['retoc', 'repak', 'UE4TextExtractor'].forEach(function (dir) {
      fs.mkdirSync(path.join(fakeApp13, 'tools', dir), { recursive: true });
    });
    fs.writeFileSync(path.join(fakeApp13, 'tools', 'retoc', 'retoc.exe'), Buffer.alloc(0));
    fs.writeFileSync(path.join(fakeApp13, 'tools', 'repak', 'repak.exe'), Buffer.alloc(0));
    fs.writeFileSync(path.join(fakeApp13, 'tools', 'UE4TextExtractor', 'UE4TextExtractor.exe'), Buffer.alloc(0));

    ok = check('findDialogueTools acha as 3 ferramentas embutidas', function () {
      const t = dialogues.findDialogueTools(fakeApp13);
      assert.strictEqual(t.allFound, true, JSON.stringify(t));
      assert.strictEqual(t.retoc.found, true);
      assert.strictEqual(t.repak.found, true);
      assert.strictEqual(t.textextractor.found, true);
      assert.strictEqual(t.retoc.bundled, true);
    }) && ok;
    ok = check('findDialogueTools não acha nada sem as ferramentas', function () {
      const t = dialogues.findDialogueTools(path.join(T, 'app-vazio'));
      assert.strictEqual(t.allFound, false);
      assert.strictEqual(t.retoc.found, false);
    }) && ok;
    ok = check('só Unreal Engine aceita extração de diálogos', function () {
      assert.strictEqual(dialogues.isDialogueExtractable('Unreal Engine'), true);
      assert.strictEqual(dialogues.isDialogueExtractable('Unity'), false);
    }) && ok;

    const rep13 = await scanGame(fakeGame13);
    ok = check('findPaksFolder acha Content/Paks a partir do relatório', function () {
      const p = dialogues.findPaksFolder(fakeGame13, rep13);
      assert.ok(p && p.endsWith(path.join('Game', 'Content', 'Paks')), p);
      assert.ok(fs.existsSync(p));
    }) && ok;
    ok = check('isIoStore detecta .utoc/.ucas no relatório', function () {
      assert.strictEqual(dialogues.isIoStore(rep13), true);
      assert.strictEqual(dialogues.isIoStore({ candidates: [{ ext: '.pak' }] }), false);
    }) && ok;
    ok = check('listLegacyPaks lista os .pak da pasta Paks', function () {
      const paks = dialogues.listLegacyPaks(path.join(fakeGame13, 'Game', 'Content', 'Paks'));
      assert.ok(paks.length >= 2, JSON.stringify(paks));
      assert.ok(paks.every(function (p) { return p.endsWith('.pak'); }));
    }) && ok;

    ok = check('parseUE4TextExtractorTxt lê o formato => (2 arquivos, texto multilinha)', function () {
      const p = dialogues.parseUE4TextExtractorTxt(TXT_EXEMPLO);
      assert.strictEqual(p.total, 4, JSON.stringify(p));
      assert.strictEqual(p.files, 2, 'files=' + p.files);
      assert.strictEqual(p.rows[0].key, '01AF167448C107A9269271AEE0719BA5');
      assert.strictEqual(p.rows[0].source, 'Passive');
      assert.strictEqual(p.rows[0].file, 'base\\CharacterDetailPanel.uexp');
      assert.strictEqual(p.rows[2].source, 'RIGHT CLICK = Exit Navigation System\nLEFT CLICK = Select Nebula');
      assert.strictEqual(p.rows[2].file, 'base\\NavigationGameMode.uexp');
      assert.ok(p.samples.join(' ').indexOf('Ultimate Attack') >= 0);
    }) && ok;
    ok = check('parseUE4TextExtractorTxt deduplica chaves e ignora textos vazios', function () {
      const p = dialogues.parseUE4TextExtractorTxt(
        '=>{}\n=># a.uasset\n=>[AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA][1]\nHello\n' +
        '=>[AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA][1]\nHello\n' +
        '=>[BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB][2]\n   \n=>{[END]}\n');
      assert.strictEqual(p.total, 1, JSON.stringify(p));
      assert.strictEqual(p.rows[0].source, 'Hello');
    }) && ok;
    ok = check('dialoguesToCSV tem o formato key,source,Translation,origem com aspas', function () {
      const csv = dialogues.dialoguesToCSV({ rows: [
        { key: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', source: 'Hello, world', file: 'Game\\Intro.uasset' },
        { key: 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', source: 'Ele disse "olá"', file: '' }
      ] });
      const lines = csv.split('\r\n');
      assert.strictEqual(lines[0], 'key,source,Translation,origem');
      assert.ok(lines[1].indexOf('"Hello, world"') >= 0, lines[1]);
      assert.ok(lines[1].indexOf('Game\\Intro.uasset') >= 0, lines[1]);
      assert.ok(lines[2].indexOf('"Ele disse ""olá"""') >= 0, lines[2]);
    }) && ok;
    ok = check('readTextFileSmart lê UTF-8 e UTF-16LE com BOM', function () {
      const f8 = path.join(OUT, 'txt-utf8.txt');
      const f16 = path.join(OUT, 'txt-utf16.txt');
      fs.writeFileSync(f8, 'Olá, mundo', 'utf8');
      fs.writeFileSync(f16, Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from('Olá, mundo', 'utf16le')]));
      assert.strictEqual(dialogues.readTextFileSmart(f8), 'Olá, mundo');
      assert.strictEqual(dialogues.readTextFileSmart(f16), 'Olá, mundo');
    }) && ok;

    const tools13 = dialogues.findDialogueTools(fakeApp13);
    const paks13 = dialogues.findPaksFolder(fakeGame13, rep13);
    const resDlg = await dialogues.runDialogueExtraction({
      tools: tools13, gameFolder: fakeGame13, paksFolder: paks13,
      outDir: outDir13, workDir: path.join(outDir13, 'jogo-falso-ue5_dialogos_work'),
      ioStore: true, spawn: mockDialogueSpawn({})
    });
    ok = check('pipeline IoStore com mock: retoc → repak → textextractor gera o CSV (4 diálogos)', function () {
      assert.strictEqual(resDlg.ok, true, JSON.stringify(resDlg));
      assert.ok(resDlg.csvPath.endsWith('jogo-falso-ue5_dialogos.csv'), resDlg.csvPath);
      assert.strictEqual(resDlg.total, 4, 'total=' + resDlg.total);
      assert.strictEqual(resDlg.files, 2, 'files=' + resDlg.files);
      assert.ok(fs.existsSync(resDlg.csvPath));
      const csv = fs.readFileSync(resDlg.csvPath, 'utf8');
      assert.ok(csv.indexOf('key,source,Translation,origem') === 0);
      assert.ok(csv.indexOf('Ultimate Attack') >= 0);
      assert.ok(csv.indexOf('NavigationGameMode.uexp') >= 0);
      assert.ok(fs.existsSync(path.join(outDir13, 'jogo-falso-ue5_dialogos_work', 'legacy.pak')));
    }) && ok;

    // Jogo só com .pak clássico: pula o retoc e desempacota direto.
    const legacyGame = path.join(T, 'jogo-falso-pak');
    try {
      fs.rmSync(legacyGame, { recursive: true, force: true });
      fs.mkdirSync(path.join(legacyGame, 'Game', 'Content', 'Paks'), { recursive: true });
      fs.writeFileSync(path.join(legacyGame, 'Game', 'Content', 'Paks', 'chunk0-Windows.pak'), Buffer.alloc(512));
      const repLegacy = await scanGame(legacyGame);
      const resLegacy = await dialogues.runDialogueExtraction({
        tools: tools13, gameFolder: legacyGame,
        paksFolder: dialogues.findPaksFolder(legacyGame, repLegacy),
        outDir: path.join(OUT, 'dialogos-v13-legado'),
        workDir: path.join(OUT, 'dialogos-v13-legado', 'jogo-falso-pak_dialogos_work'),
        ioStore: false, spawn: mockDialogueSpawn({})
      });
      ok = check('pipeline .pak clássico pula o retoc e gera o CSV', function () {
        assert.strictEqual(resLegacy.ok, true, JSON.stringify(resLegacy));
        assert.strictEqual(resLegacy.total, 4, 'total=' + resLegacy.total);
        assert.ok(!fs.existsSync(path.join(OUT, 'dialogos-v13-legado', 'jogo-falso-pak_dialogos_work', 'legacy.pak')));
      }) && ok;
    } finally {
      fs.rmSync(legacyGame, { recursive: true, force: true });
    }

    const resNoRetoc = await dialogues.runDialogueExtraction({
      tools: { retoc: { found: false }, repak: { found: true, exePath: 'x' }, textextractor: { found: true, exePath: 'x' } },
      gameFolder: fakeGame13, paksFolder: paks13, outDir: outDir13,
      workDir: path.join(outDir13, 'w-no-retoc'), ioStore: true, spawn: mockDialogueSpawn({})
    });
    ok = check('retoc ausente gera kind missing-tool', function () {
      assert.strictEqual(resNoRetoc.ok, false);
      assert.strictEqual(resNoRetoc.kind, 'missing-tool', JSON.stringify(resNoRetoc));
    }) && ok;

    const resRetocFail = await dialogues.runDialogueExtraction({
      tools: tools13, gameFolder: fakeGame13, paksFolder: paks13, outDir: outDir13,
      workDir: path.join(outDir13, 'w-retoc-fail'), ioStore: true,
      spawn: mockDialogueSpawn({ retoc: 'fail' })
    });
    ok = check('retoc com erro gera kind do passo retoc', function () {
      assert.strictEqual(resRetocFail.ok, false);
      assert.strictEqual(resRetocFail.step, 'retoc', JSON.stringify(resRetocFail));
    }) && ok;

    const resAes = await dialogues.runDialogueExtraction({
      tools: tools13, gameFolder: fakeGame13, paksFolder: paks13, outDir: outDir13,
      workDir: path.join(outDir13, 'w-aes'), ioStore: true,
      spawn: mockDialogueSpawn({ retoc: 'aes' })
    });
    ok = check('retoc pedindo AES gera kind aes com orientação', function () {
      assert.strictEqual(resAes.ok, false);
      assert.strictEqual(resAes.kind, 'aes', JSON.stringify(resAes));
      assert.ok(resAes.message.indexOf('AES') >= 0);
    }) && ok;

    const resNoUasset = await dialogues.runDialogueExtraction({
      tools: tools13, gameFolder: fakeGame13, paksFolder: paks13, outDir: outDir13,
      workDir: path.join(outDir13, 'w-no-uasset'), ioStore: true,
      spawn: mockDialogueSpawn({ repak: 'empty' })
    });
    ok = check('repak sem .uasset gera kind no-uasset', function () {
      assert.strictEqual(resNoUasset.ok, false);
      assert.strictEqual(resNoUasset.kind, 'no-uasset', JSON.stringify(resNoUasset));
    }) && ok;

    const resNoDlg = await dialogues.runDialogueExtraction({
      tools: tools13, gameFolder: fakeGame13, paksFolder: paks13, outDir: outDir13,
      workDir: path.join(outDir13, 'w-no-dlg'), ioStore: true,
      spawn: mockDialogueSpawn({ textextractor: 'empty-txt' })
    });
    ok = check('txt vazio gera kind no-dialogues', function () {
      assert.strictEqual(resNoDlg.ok, false);
      assert.strictEqual(resNoDlg.kind, 'no-dialogues', JSON.stringify(resNoDlg));
    }) && ok;

    ok = check('cleanupDialogueWork apaga os intermediários e conta os bytes', function () {
      const w = path.join(outDir13, 'jogo-falso-ue5_dialogos_work');
      assert.ok(fs.existsSync(w), 'work dir sumiu antes do cleanup');
      const res = dialogues.cleanupDialogueWork(w);
      assert.strictEqual(res.ok, true, JSON.stringify(res));
      assert.ok(res.freed > 0, 'freed=' + res.freed);
      assert.ok(!fs.existsSync(w), 'work dir continua existindo');
      assert.ok(fs.existsSync(path.join(outDir13, 'jogo-falso-ue5_dialogos.csv')), 'CSV final foi apagado junto!');
    }) && ok;

    ok = check('constantes da v1.3: versões, SHAs e links oficiais das 3 ferramentas', function () {
      assert.strictEqual(dialogues.RETOC_VERSION, '0.1.5');
      assert.strictEqual(dialogues.REPAK_VERSION, '0.2.3');
      assert.strictEqual(dialogues.TEXTEXTRACTOR_VERSION, '0.25');
      assert.ok(dialogues.RETOC_ZIP_SHA256.length === 64);
      assert.ok(dialogues.REPAK_ZIP_SHA256.length === 64);
      assert.ok(dialogues.TEXTEXTRACTOR_SHA256.length === 64);
      assert.ok(dialogues.RETOC_RELEASES_URL.indexOf('github.com/trumank/retoc') >= 0);
      assert.ok(dialogues.REPAK_RELEASES_URL.indexOf('github.com/trumank/repak') >= 0);
      assert.ok(dialogues.TEXTEXTRACTOR_RELEASES_URL.indexOf('github.com/VD42/UE4TextExtractor') >= 0);
    }) && ok;
  } finally {
    fs.rmSync(fakeApp13, { recursive: true, force: true });
  }

  console.log('[9] Hotfix v1.3.1 (falha silenciosa + abrir pasta + limpeza nunca apaga .csv)');
  const outDir131 = path.join(OUT, 'hotfix-v131');
  const fakeApp131 = path.join(T, 'app-falso-v131');
  try {
    fs.rmSync(fakeApp131, { recursive: true, force: true });
    fs.rmSync(outDir131, { recursive: true, force: true });
    ['retoc', 'repak', 'UE4TextExtractor'].forEach(function (dir) {
      fs.mkdirSync(path.join(fakeApp131, 'tools', dir), { recursive: true });
    });
    fs.writeFileSync(path.join(fakeApp131, 'tools', 'retoc', 'retoc.exe'), Buffer.alloc(0));
    fs.writeFileSync(path.join(fakeApp131, 'tools', 'repak', 'repak.exe'), Buffer.alloc(0));
    fs.writeFileSync(path.join(fakeApp131, 'tools', 'UE4TextExtractor', 'UE4TextExtractor.exe'), Buffer.alloc(0));
    const tools131 = dialogues.findDialogueTools(fakeApp131);
    const fakeGame131 = path.join(T, 'jogo-falso-ue5');
    const rep131 = await scanGame(fakeGame131);
    const paks131 = dialogues.findPaksFolder(fakeGame131, rep131);
    function run131(workName, behaviors) {
      return dialogues.runDialogueExtraction({
        tools: tools131, gameFolder: fakeGame131, paksFolder: paks131,
        outDir: outDir131, workDir: path.join(outDir131, workName),
        ioStore: true, spawn: mockDialogueSpawn(behaviors || {})
      });
    }

    const resTxtFail = await run131('w-txt-fail', { textextractor: 'fail' });
    ok = check('falha do UE4TextExtractor expõe a mensagem da ferramenta no log', function () {
      assert.strictEqual(resTxtFail.ok, false);
      assert.strictEqual(resTxtFail.step, 'textextractor', JSON.stringify(resTxtFail));
      assert.ok((resTxtFail.log || '').indexOf('could not read UE4 assets') >= 0, resTxtFail.log);
      assert.ok((resTxtFail.message || '').length > 0);
    }) && ok;

    const resGarbage = await run131('w-garbage', { textextractor: 'garbage-txt' });
    ok = check('txt irreconhecível vira no-dialogues com diagnóstico (não é "quebrou")', function () {
      assert.strictEqual(resGarbage.ok, false);
      assert.strictEqual(resGarbage.kind, 'no-dialogues', JSON.stringify(resGarbage));
      assert.strictEqual(resGarbage.txtExists, true);
      assert.ok(resGarbage.txtSize > 0, 'txtSize=' + resGarbage.txtSize);
      assert.ok((resGarbage.txtPreview || '').indexOf('isto não é o formato esperado') >= 0, resGarbage.txtPreview);
      assert.ok((resGarbage.log || '').indexOf('[textextractor]') >= 0, resGarbage.log);
    }) && ok;

    const resNoTxt = await run131('w-no-txt', { textextractor: 'no-txt' });
    ok = check('txt ausente após saída 0 vira no-dialogues com txtExists false', function () {
      assert.strictEqual(resNoTxt.ok, false);
      assert.strictEqual(resNoTxt.kind, 'no-dialogues', JSON.stringify(resNoTxt));
      assert.strictEqual(resNoTxt.txtExists, false);
      assert.strictEqual(resNoTxt.txtSize, 0);
    }) && ok;

    ok = check('resolveOpenTarget revela o CSV quando existe e abre a pasta quando não existe', function () {
      const dir = path.join(outDir131, 'abrir-pasta');
      fs.mkdirSync(dir, { recursive: true });
      const csv = path.join(dir, 'jogo_dialogos.csv');
      fs.writeFileSync(csv, 'key,source,Translation,origem\n', 'utf8');
      const t1 = dialogues.resolveOpenTarget(dir, csv);
      assert.strictEqual(t1.action, 'reveal', JSON.stringify(t1));
      assert.strictEqual(t1.path, csv);
      const t2 = dialogues.resolveOpenTarget(dir, path.join(dir, 'jogo_ausente.csv'));
      assert.strictEqual(t2.action, 'open', JSON.stringify(t2));
      assert.strictEqual(t2.path, dir);
      const t3 = extract.resolveOpenTarget(dir, null);
      assert.strictEqual(t3.action, 'open', JSON.stringify(t3));
      const t4 = extract.resolveOpenTarget(dir, csv);
      assert.strictEqual(t4.action, 'reveal', JSON.stringify(t4));
    }) && ok;

    const fakeExe131 = path.join(outDir131, 'UEExtractor.exe');
    fs.writeFileSync(fakeExe131, Buffer.alloc(0));
    const resExtFail = await extract.runExtraction(
      { exePath: fakeExe131, gameFolder: fakeGame131, outDir: path.join(OUT, 'extracao-v12-log'), spawn: mockSpawn('aes') });
    ok = check('falha do UEExtractor (v1.2) também devolve o log da ferramenta', function () {
      assert.strictEqual(resExtFail.ok, false);
      assert.strictEqual(resExtFail.kind, 'aes', JSON.stringify(resExtFail));
      assert.ok((resExtFail.log || '').indexOf('AES key required') >= 0, resExtFail.log);
    }) && ok;

    ok = check('cleanupDialogueWork nunca apaga *.csv e recusa pasta errada', function () {
      const w = path.join(outDir131, 'jogo-teste_dialogos_work');
      fs.mkdirSync(path.join(w, 'unpacked', 'Game'), { recursive: true });
      fs.writeFileSync(path.join(w, 'legacy.pak'), Buffer.alloc(100));
      fs.writeFileSync(path.join(w, 'dialogos.txt'), 'x', 'utf8');
      fs.writeFileSync(path.join(w, 'unpacked', 'Game', 'a.uasset'), Buffer.alloc(50));
      fs.writeFileSync(path.join(w, 'guardado.csv'), 'key,source,Translation,origem\n', 'utf8');
      const res = dialogues.cleanupDialogueWork(w);
      assert.strictEqual(res.ok, true, JSON.stringify(res));
      assert.ok(res.freed > 0, 'freed=' + res.freed);
      assert.ok(fs.existsSync(path.join(w, 'guardado.csv')), 'CSV foi apagado pela limpeza!');
      assert.ok(res.kept.some(function (p) { return p.endsWith('guardado.csv'); }), JSON.stringify(res.kept));
      assert.ok(!fs.existsSync(path.join(w, 'legacy.pak')));
      assert.ok(!fs.existsSync(path.join(w, 'unpacked')));
      assert.ok(!fs.existsSync(path.join(w, 'dialogos.txt')));
      // Pasta errada (não termina em _dialogos_work): recusa sem apagar nada.
      const wrong = path.join(outDir131, 'extracoes');
      fs.mkdirSync(wrong, { recursive: true });
      fs.writeFileSync(path.join(wrong, 'importante.csv'), 'x', 'utf8');
      const resWrong = dialogues.cleanupDialogueWork(wrong);
      assert.strictEqual(resWrong.ok, false, JSON.stringify(resWrong));
      assert.ok(fs.existsSync(path.join(wrong, 'importante.csv')));
    }) && ok;

    ok = check('constantes da v4.1.0: versão do app', function () {
      assert.strictEqual(require('../src/scanner').VERSION, '4.1.0');
    }) && ok;
  } finally {
    fs.rmSync(fakeApp131, { recursive: true, force: true });
  }

  console.log('[10] Hotfix v1.3.2 (crash do UE4TextExtractor no WwiseAudio — extração por pasta)');
  const outDir132 = path.join(OUT, 'hotfix-v132');
  const fakeApp132 = path.join(T, 'app-falso-v132');
  try {
    fs.rmSync(fakeApp132, { recursive: true, force: true });
    fs.rmSync(outDir132, { recursive: true, force: true });
    ['retoc', 'repak', 'UE4TextExtractor'].forEach(function (dir) {
      fs.mkdirSync(path.join(fakeApp132, 'tools', dir), { recursive: true });
    });
    fs.writeFileSync(path.join(fakeApp132, 'tools', 'retoc', 'retoc.exe'), Buffer.alloc(0));
    fs.writeFileSync(path.join(fakeApp132, 'tools', 'repak', 'repak.exe'), Buffer.alloc(0));
    fs.writeFileSync(path.join(fakeApp132, 'tools', 'UE4TextExtractor', 'UE4TextExtractor.exe'), Buffer.alloc(0));
    const tools132 = dialogues.findDialogueTools(fakeApp132);
    const fakeGame132 = path.join(T, 'jogo-falso-ue5');
    const rep132 = await scanGame(fakeGame132);
    const paks132 = dialogues.findPaksFolder(fakeGame132, rep132);
    function run132(workName, behaviors) {
      return dialogues.runDialogueExtraction({
        tools: tools132, gameFolder: fakeGame132, paksFolder: paks132,
        outDir: outDir132, workDir: path.join(outDir132, workName),
        ioStore: true, spawn: mockDialogueSpawn(behaviors || {})
      });
    }

    ok = check('isSkippedAudioDir detecta WwiseAudio em qualquer nível (sem diferenciar maiúsculas)', function () {
      assert.strictEqual(dialogues.isSkippedAudioDir('XYZ/Content/WwiseAudio/Media'), true);
      assert.strictEqual(dialogues.isSkippedAudioDir('XYZ/Content/WWISEAUDIO'), true);
      assert.strictEqual(dialogues.isSkippedAudioDir('Engine/Content/wwiseaudio/Localized'), true);
      assert.strictEqual(dialogues.isSkippedAudioDir('XYZ/Content/Dialogue'), false);
      assert.strictEqual(dialogues.isSkippedAudioDir('XYZ/Content/WwiseAudio2'), false);
      assert.strictEqual(dialogues.isSkippedAudioDir(''), false);
    }) && ok;

    ok = check('listExtractorFolders lista as pastas de conteúdo, pula WwiseAudio e pastas sem assets, e recolhe os soltos', function () {
      const unpacked = path.join(outDir132, 'unpacked-falso');
      fs.rmSync(unpacked, { recursive: true, force: true });
      const work = path.join(outDir132, 'w-listar');
      fs.mkdirSync(work, { recursive: true });
      const mk = function (rel) { fs.mkdirSync(path.join(unpacked, rel), { recursive: true }); };
      const put = function (rel) { fs.writeFileSync(path.join(unpacked, rel), Buffer.alloc(10)); };
      mk('XYZ/Content/Dialogue'); put('XYZ/Content/Dialogue/Intro.uasset');
      mk('XYZ/Content/WwiseAudio/Media'); put('XYZ/Content/WwiseAudio/Media/1.uasset');
      mk('XYZ/Content/Empty'); fs.writeFileSync(path.join(unpacked, 'XYZ/Content/Empty/dummy.txt'), 'x', 'utf8');
      put('XYZ/Content/Loose.uasset');
      mk('Engine/Content/UI'); put('Engine/Content/UI/Menu.uasset');
      const list = dialogues.listExtractorFolders(unpacked, work);
      assert.strictEqual(list.fallback, false, JSON.stringify(list));
      const labels = list.units.map(function (u) { return u.label; });
      assert.ok(labels.some(function (l) { return l.indexOf('Dialogue') >= 0; }), JSON.stringify(labels));
      assert.ok(labels.some(function (l) { return l.indexOf('UI') >= 0; }), JSON.stringify(labels));
      assert.ok(labels.some(function (l) { return l.indexOf('arquivos soltos') >= 0; }), JSON.stringify(labels));
      assert.ok(!labels.some(function (l) { return l.toLowerCase().indexOf('wwiseaudio') >= 0; }), JSON.stringify(labels));
      const audio = list.skipped.filter(function (s) { return s.reason === 'audio'; });
      assert.strictEqual(audio.length, 1, JSON.stringify(list.skipped));
      assert.ok(audio[0].rel.toLowerCase().indexOf('wwiseaudio') >= 0, JSON.stringify(audio));
      assert.ok(list.skipped.some(function (s) { return s.reason === 'sem-assets'; }), JSON.stringify(list.skipped));
      // A pasta de apoio dos soltos foi criada com o arquivo copiado.
      const staging = list.units.find(function (u) { return u.label.indexOf('arquivos soltos') >= 0; });
      assert.ok(staging && fs.existsSync(path.join(staging.dir, 'Loose.uasset')), JSON.stringify(staging));
    }) && ok;

    ok = check('mergeExtractorTxts mescla os .txt, prefixa a origem pela pasta e deduplica chaves', function () {
      const p1 = path.join(outDir132, 'parte1.txt');
      const p2 = path.join(outDir132, 'parte2.txt');
      fs.writeFileSync(p1, '=>{}\n=># Intro.uexp\n=>[AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA][111]\nFala da intro\n=>{[END]}\n', 'utf8');
      fs.writeFileSync(p2, '=>{}\n=># Menu.uexp\n=>[AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA][111]\nFala da intro (duplicada)\n=>[CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC][333]\nBotão Continuar\n=>{[END]}\n', 'utf8');
      const merged = dialogues.mergeExtractorTxts([
        { txt: p1, unitRel: 'XYZ/Content/Dialogue' },
        { txt: p2, unitRel: 'Engine/Content/UI' }
      ]);
      const parsed = dialogues.parseUE4TextExtractorTxt(merged);
      assert.strictEqual(parsed.total, 2, JSON.stringify(parsed));
      const intro = parsed.rows.find(function (r) { return r.key.indexOf('AAAA') === 0; });
      assert.ok(intro && intro.file.indexOf('XYZ\\Content\\Dialogue') === 0, JSON.stringify(intro));
      const btn = parsed.rows.find(function (r) { return r.source === 'Botão Continuar'; });
      assert.ok(btn && btn.file.indexOf('Engine\\Content\\UI') === 0, JSON.stringify(btn));
    }) && ok;

    const behTree = { repak: 'content-tree', textextractor: 'per-folder' };
    const resTree = await run132('w-arvore', behTree);
    ok = check('pipeline por pasta: WwiseAudio nunca é varrida, CSV mescla todas as pastas com origem', function () {
      assert.strictEqual(resTree.ok, true, JSON.stringify(resTree));
      assert.strictEqual(resTree.total, 5, 'total=' + resTree.total);
      assert.strictEqual(resTree.folders, 4, 'folders=' + resTree.folders);
      assert.ok(fs.existsSync(resTree.csvPath));
      const csv = fs.readFileSync(resTree.csvPath, 'utf8');
      ['Fala da intro', 'Fala do ato 1', 'Botão Continuar', 'Nome do mapa', 'Texto solto'].forEach(function (t) {
        assert.ok(csv.indexOf(t) >= 0, 'falta no CSV: ' + t);
      });
      // 'Fala da intro' aparece 1 vez (a duplicata da UI foi deduplicada).
      assert.strictEqual(csv.split('Fala da intro').length - 1, 1, csv);
      assert.ok(csv.indexOf('XYZ\\Content\\Dialogue') >= 0, csv);
      assert.ok(csv.indexOf('Engine\\Content\\UI') >= 0, csv);
      assert.ok((resTree.skippedFolders || []).some(function (s) { return s.reason === 'audio'; }), JSON.stringify(resTree.skippedFolders));
      assert.strictEqual((resTree.failedFolders || []).length, 0, JSON.stringify(resTree.failedFolders));
      assert.ok(fs.existsSync(path.join(outDir132, 'w-arvore', 'dialogos.txt')), 'dialogos.txt mesclado não existe');
      // O extrator nunca foi chamado com a pasta de áudio (nem com
      // nenhuma pasta dentro dela).
      assert.ok((behTree._calls || []).length >= 4, 'calls=' + JSON.stringify(behTree._calls));
      assert.ok((behTree._calls || []).every(function (c) { return String(c).toLowerCase().indexOf('wwiseaudio') < 0; }), JSON.stringify(behTree._calls));
    }) && ok;

    const resCrash = await run132('w-crash', { repak: 'content-tree', textextractor: 'crash-on:Dialogue' });
    ok = check('uma pasta que quebra (3221226505) não impede as outras — sucesso com aviso', function () {
      assert.strictEqual(resCrash.ok, true, JSON.stringify(resCrash));
      // Dialogue quebrou: sobram Maps (1) + soltos (1) + UI (2 — a chave
      // duplicada da UI agora conta, porque a cópia de Dialogue não
      // chegou à mesclagem).
      assert.strictEqual(resCrash.total, 4, 'total=' + resCrash.total);
      assert.strictEqual((resCrash.failedFolders || []).length, 1, JSON.stringify(resCrash.failedFolders));
      assert.strictEqual(resCrash.failedFolders[0].code, 3221226505, JSON.stringify(resCrash.failedFolders));
      assert.ok(resCrash.failedFolders[0].folder.indexOf('Dialogue') >= 0, JSON.stringify(resCrash.failedFolders));
      const csv = fs.readFileSync(resCrash.csvPath, 'utf8');
      assert.ok(csv.indexOf('Fala do ato 1') < 0, 'texto da pasta que quebrou não devia estar no CSV');
      assert.ok(csv.indexOf('Fala da intro (duplicada)') >= 0, csv);
      assert.ok(csv.indexOf('Botão Continuar') >= 0, csv);
      assert.ok(csv.indexOf('Texto solto') >= 0, csv);
      assert.ok((resCrash.log || '').indexOf('3221226505') >= 0, resCrash.log);
    }) && ok;

    const resAllCrash = await run132('w-tudo-crash', { repak: 'content-tree', textextractor: 'crash-on:Content' });
    ok = check('falha em TODAS as pastas vira erro com o log completo', function () {
      assert.strictEqual(resAllCrash.ok, false, JSON.stringify(resAllCrash));
      assert.strictEqual(resAllCrash.step, 'textextractor', JSON.stringify(resAllCrash));
      assert.ok((resAllCrash.failedFolders || []).length >= 3, JSON.stringify(resAllCrash.failedFolders));
      assert.ok((resAllCrash.log || '').indexOf('3221226505') >= 0, resAllCrash.log);
      assert.ok((resAllCrash.message || '').indexOf('todas as') >= 0, resAllCrash.message);
    }) && ok;

    const resFallback = await run132('w-fallback', { textextractor: 'per-folder' });
    ok = check('sem pastas de conteúdo, cai no comportamento antigo (uma passada na pasta inteira)', function () {
      assert.strictEqual(resFallback.ok, true, JSON.stringify(resFallback));
      assert.strictEqual(resFallback.total, 4, 'total=' + resFallback.total);
      assert.strictEqual(resFallback.folders, 1, 'folders=' + resFallback.folders);
    }) && ok;

    ok = check('classifyDialogueError identifica o crash 3221226505 do UE4TextExtractor', function () {
      const c = dialogues.classifyDialogueError({ code: 3221226505, stdout: '', stderr: '' }, 'textextractor');
      assert.ok(c.message.indexOf('3221226505') >= 0, JSON.stringify(c));
      assert.ok(c.message.indexOf('quebrou') >= 0, JSON.stringify(c));
    }) && ok;

    ok = check('cleanupDialogueWork apaga os .txt por pasta e as pastas soltos-*, e mantém CSVs', function () {
      const w = path.join(outDir132, 'jogo-teste_dialogos_work');
      fs.mkdirSync(path.join(w, 'unpacked', 'Game'), { recursive: true });
      fs.writeFileSync(path.join(w, 'legacy.pak'), Buffer.alloc(100));
      fs.writeFileSync(path.join(w, 'dialogos.txt'), 'x', 'utf8');
      fs.writeFileSync(path.join(w, 'dialogos_XYZ_Content_Dialogue.txt'), 'x', 'utf8');
      fs.mkdirSync(path.join(w, 'soltos-XYZ-Content'), { recursive: true });
      fs.writeFileSync(path.join(w, 'soltos-XYZ-Content', 'Loose.uasset'), Buffer.alloc(50));
      fs.writeFileSync(path.join(w, 'guardado.csv'), 'key,source,Translation,origem\n', 'utf8');
      const res = dialogues.cleanupDialogueWork(w);
      assert.strictEqual(res.ok, true, JSON.stringify(res));
      assert.ok(!fs.existsSync(path.join(w, 'dialogos_XYZ_Content_Dialogue.txt')));
      assert.ok(!fs.existsSync(path.join(w, 'soltos-XYZ-Content')));
      assert.ok(!fs.existsSync(path.join(w, 'legacy.pak')));
      assert.ok(fs.existsSync(path.join(w, 'guardado.csv')), 'CSV foi apagado pela limpeza!');
      assert.ok(res.kept.some(function (p) { return p.endsWith('guardado.csv'); }), JSON.stringify(res.kept));
    }) && ok;

    ok = check('constantes da v4.1.0: versão do app e UE4TextExtractor 0.25 mantido (ainda a mais nova)', function () {
      assert.strictEqual(require('../src/scanner').VERSION, '4.1.0');
      assert.strictEqual(dialogues.TEXTEXTRACTOR_VERSION, '0.25');
    }) && ok;
  } finally {
    fs.rmSync(fakeApp132, { recursive: true, force: true });
  }

  console.log('[11] Varredura profunda v1.4 (módulo deepscan.js)');
  const deepscan = require('../src/deepscan');
  const outDir14 = path.join(OUT, 'deepscan-v14');
  const fakeApp14 = path.join(T, 'app-falso-v14');
  try {
    fs.rmSync(fakeApp14, { recursive: true, force: true });
    fs.rmSync(outDir14, { recursive: true, force: true });
    ['retoc', 'repak', 'UE4TextExtractor'].forEach(function (dir) {
      fs.mkdirSync(path.join(fakeApp14, 'tools', dir), { recursive: true });
    });
    fs.writeFileSync(path.join(fakeApp14, 'tools', 'retoc', 'retoc.exe'), Buffer.alloc(0));
    fs.writeFileSync(path.join(fakeApp14, 'tools', 'repak', 'repak.exe'), Buffer.alloc(0));
    fs.writeFileSync(path.join(fakeApp14, 'tools', 'UE4TextExtractor', 'UE4TextExtractor.exe'), Buffer.alloc(0));
    const tools14 = dialogues.findDialogueTools(fakeApp14);
    const fakeGame14 = path.join(T, 'jogo-falso-ue5');
    const rep14 = await scanGame(fakeGame14);
    const paks14 = dialogues.findPaksFolder(fakeGame14, rep14);

    // Arquivos falsos com texto de verdade (UTF-8, UTF-16LE e só lixo).
    const DIALOGO_UTF8 = 'We should mend the little bridge before the rain returns.';
    const DIALOGO_UTF8_B = 'Lina watched the harbour lights and smiled, calm at last.';
    const DIALOGO_UTF16 = 'The oracle speaks in riddles, but the truth is simple.';
    function bufComDialogo() {
      return Buffer.concat([
        Buffer.from([0x00, 0x01, 0x02, 0xFF, 0x10, 0x00, 0x03]),
        Buffer.from(DIALOGO_UTF8, 'utf8'),
        Buffer.from([0x00, 0x00, 0x03, 0x04]),
        Buffer.from(DIALOGO_UTF8_B, 'utf8'),
        Buffer.alloc(64)
      ]);
    }
    function bufComDialogoUTF16() {
      return Buffer.concat([
        Buffer.alloc(16),
        Buffer.from(DIALOGO_UTF16, 'utf16le'),
        Buffer.alloc(32)
      ]);
    }
    function bufSoLixo() {
      return Buffer.from('XYZ/Content/Dialogue/Intro.uasset\x00A5C7C0F0487AFB4EFC5A8C919BF7E5B1\x00{FocalLength}mm, {Aperture}\x00AVAILABLE\x00', 'utf8');
    }

    ok = check('extractStringsFromBuffer acha strings UTF-8 no meio de lixo binário', function () {
      const found = deepscan.extractStringsFromBuffer(bufComDialogo());
      assert.ok(found.has(DIALOGO_UTF8), JSON.stringify(Array.from(found)));
      assert.ok(found.has(DIALOGO_UTF8_B), JSON.stringify(Array.from(found)));
      assert.strictEqual(found.size, 2, JSON.stringify(Array.from(found)));
    }) && ok;

    ok = check('extractStringsFromBuffer acha strings UTF-16LE', function () {
      const found = deepscan.extractStringsFromBuffer(bufComDialogoUTF16());
      assert.ok(found.has(DIALOGO_UTF16), JSON.stringify(Array.from(found)));
      assert.strictEqual(found.size, 1, JSON.stringify(Array.from(found)));
    }) && ok;

    ok = check('looksLikeDialogue marca frase narrativa e ignora ID/caminho/placeholder', function () {
      assert.strictEqual(deepscan.looksLikeDialogue(DIALOGO_UTF8), true);
      assert.strictEqual(deepscan.looksLikeDialogue(DIALOGO_UTF16), true);
      assert.strictEqual(deepscan.looksLikeDialogue('A5C7C0F0487AFB4EFC5A8C919BF7E5B1'), false);
      assert.strictEqual(deepscan.looksLikeDialogue('XYZ/Content/Dialogue/Intro.uasset'), false);
      assert.strictEqual(deepscan.looksLikeDialogue('{FocalLength}mm, {Aperture}, {FocusDistance}'), false);
      assert.strictEqual(deepscan.looksLikeDialogue('Goal'), false);
      assert.strictEqual(deepscan.looksLikeDialogue('AVAILABLE'), false);
      assert.strictEqual(deepscan.isJunkString('XYZ\\Content\\Dialogue\\Intro.uasset'), true);
      assert.strictEqual(deepscan.isJunkString('A5C7C0F0487AFB4EFC5A8C919BF7E5B1'), true);
      assert.strictEqual(deepscan.isJunkString('{0} {1} {2}'), true);
      assert.strictEqual(deepscan.isJunkString(DIALOGO_UTF8), false);
    }) && ok;

    ok = check('scanAssetFile lê UTF-8 e UTF-16LE por blocos e conta as falas', function () {
      const f8 = path.join(outDir14, 'f-utf8.uasset');
      const f16 = path.join(outDir14, 'f-utf16.uexp');
      const fLixo = path.join(outDir14, 'f-lixo.uasset');
      fs.mkdirSync(outDir14, { recursive: true });
      fs.writeFileSync(f8, bufComDialogo());
      fs.writeFileSync(f16, bufComDialogoUTF16());
      fs.writeFileSync(fLixo, bufSoLixo());
      const s8 = deepscan.scanAssetFile(f8);
      assert.strictEqual(s8.total, 2, JSON.stringify(s8));
      assert.strictEqual(s8.dialogueCount, 2, JSON.stringify(s8));
      assert.ok(s8.samples.indexOf(DIALOGO_UTF8) >= 0, JSON.stringify(s8.samples));
      const s16 = deepscan.scanAssetFile(f16);
      assert.strictEqual(s16.total, 1, JSON.stringify(s16));
      assert.strictEqual(s16.dialogueCount, 1, JSON.stringify(s16));
      const sLixo = deepscan.scanAssetFile(fLixo);
      assert.strictEqual(sLixo.total, 4, JSON.stringify(sLixo));
      assert.strictEqual(sLixo.dialogueCount, 0, JSON.stringify(sLixo));
    }) && ok;

    ok = check('deepScanToCSV tem o formato arquivo,total_strings,falas_provaveis,amostras com aspas', function () {
      const csv = deepscan.deepScanToCSV([
        { arquivo: 'XYZ\\Content\\Dialogue\\Intro.uasset', total: 2, dialogue: 2, samples: [DIALOGO_UTF8, DIALOGO_UTF8_B] },
        { arquivo: 'Engine\\Content\\UI\\Menu.uasset', total: 4, dialogue: 0, samples: [] }
      ]);
      const lines = csv.split('\r\n');
      assert.strictEqual(lines[0], 'arquivo,total_strings,falas_provaveis,amostras');
      assert.ok(lines[1].indexOf('XYZ\\Content\\Dialogue\\Intro.uasset,2,2,') === 0, lines[1]);
      // A amostra tem vírgula — o campo tem que vir entre aspas.
      assert.ok(lines[1].indexOf('"' + DIALOGO_UTF8) >= 0, lines[1]);
      assert.ok(lines[2].indexOf('Engine\\Content\\UI\\Menu.uasset,4,0,') === 0, lines[2]);
    }) && ok;

    ok = check('buildConclusion aponta os arquivos do topo, ou os soltos, ou nada', function () {
      const c1 = deepscan.buildConclusion([{ arquivo: 'XYZ\\Content\\Dialogue\\Intro.uasset', total: 2, dialogue: 2, samples: [] }], 2, 0);
      assert.ok(c1.indexOf('Os diálogos provavelmente estão nestes arquivos') === 0, c1);
      assert.ok(c1.indexOf('Intro.uasset') >= 0, c1);
      const c2 = deepscan.buildConclusion([], 0, 3);
      assert.ok(c2.indexOf('arquivo(s) de dados soltos') >= 0, c2);
      const c3 = deepscan.buildConclusion([], 0, 0);
      assert.ok(c3.indexOf('Nenhum arquivo com cara de diálogo') === 0, c3);
    }) && ok;

    // Árvore desempacotada falsa (de jogo fictício) para o reuso.
    const workReuso = path.join(outDir14, 'w-reuso');
    const unpackedReuso = path.join(workReuso, 'unpacked');
    const putReuso = function (rel, buf) {
      const p = path.join(unpackedReuso, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, buf);
    };
    putReuso('XYZ/Content/Dialogue/Intro.uasset', bufComDialogo());
    putReuso('XYZ/Content/Dialogue/Act1.uexp', bufComDialogoUTF16());
    putReuso('XYZ/Content/WwiseAudio/Media/1.uasset', bufComDialogo());
    putReuso('XYZ/Content/Data/data.json', Buffer.from('{"dialogue": "x"}', 'utf8'));
    putReuso('XYZ/Content/Notes/notes.txt', Buffer.from('anotações', 'utf8'));
    putReuso('Engine/Content/UI/Menu.uasset', bufSoLixo());

    const spawnCalls = [];
    const spySpawn = function () {
      spawnCalls.push(1);
      throw new Error('o spawn não devia ser chamado — a pasta unpacked já existe');
    };
    const resReuso = await deepscan.runDeepScan({
      tools: tools14, gameFolder: fakeGame14, paksFolder: paks14,
      outDir: outDir14, workDir: workReuso, ioStore: true, spawn: spySpawn
    });
    ok = check('runDeepScan reutiliza a pasta unpacked (spawn nunca chamado) e pula o WwiseAudio', function () {
      assert.strictEqual(resReuso.ok, true, JSON.stringify(resReuso));
      assert.strictEqual(resReuso.reused, true, JSON.stringify(resReuso));
      assert.strictEqual(spawnCalls.length, 0, 'spawn foi chamado ' + spawnCalls.length + ' vez(es)');
      assert.strictEqual(resReuso.totalFiles, 3, 'totalFiles=' + resReuso.totalFiles);
      assert.strictEqual(resReuso.skippedAudioFiles, 1, JSON.stringify(resReuso));
      assert.strictEqual(resReuso.totalDialogue, 3, 'totalDialogue=' + resReuso.totalDialogue);
      assert.strictEqual(resReuso.totalStrings, 7, 'totalStrings=' + resReuso.totalStrings);
      assert.ok(resReuso.topFiles.length >= 1, JSON.stringify(resReuso.topFiles));
      assert.ok(resReuso.topFiles[0].arquivo.indexOf('Dialogue\\Intro.uasset') >= 0, JSON.stringify(resReuso.topFiles));
      assert.strictEqual(resReuso.topFiles[0].dialogue, 2, JSON.stringify(resReuso.topFiles));
      assert.strictEqual(resReuso.looseFiles.length, 2, JSON.stringify(resReuso.looseFiles));
      assert.ok(resReuso.looseFiles.some(function (f) { return f.arquivo.indexOf('data.json') >= 0; }), JSON.stringify(resReuso.looseFiles));
      assert.ok(resReuso.conclusion.indexOf('Os diálogos provavelmente estão nestes arquivos') === 0, resReuso.conclusion);
      assert.ok(fs.existsSync(resReuso.csvPath), 'CSV não existe');
      assert.ok(fs.existsSync(resReuso.jsonPath), 'JSON não existe');
      const csv = fs.readFileSync(resReuso.csvPath, 'utf8');
      assert.ok(csv.indexOf('arquivo,total_strings,falas_provaveis,amostras') === 0, csv);
      assert.ok(csv.indexOf('Dialogue\\Intro.uasset,2,2,') >= 0, csv);
      assert.ok(csv.indexOf('WwiseAudio') < 0, 'o áudio pulado não devia estar no CSV: ' + csv);
      const summary = JSON.parse(fs.readFileSync(resReuso.jsonPath, 'utf8'));
      assert.strictEqual(summary.version, '4.1.0', JSON.stringify(summary.version));
      assert.strictEqual(summary.totalDialogue, 3, JSON.stringify(summary));
    }) && ok;

    // Sem unpacked: roda o pipeline (mock retoc/repak de jogo fictício).
    const resPipeline = await deepscan.runDeepScan({
      tools: tools14, gameFolder: fakeGame14, paksFolder: paks14,
      outDir: outDir14, workDir: path.join(outDir14, 'w-pipeline'),
      ioStore: true, spawn: mockDialogueSpawn({ repak: 'content-tree' })
    });
    ok = check('sem unpacked, a varredura desempacota primeiro (mock retoc/repak) e conclui sem falas', function () {
      assert.strictEqual(resPipeline.ok, true, JSON.stringify(resPipeline));
      assert.strictEqual(resPipeline.reused, false, JSON.stringify(resPipeline));
      assert.strictEqual(resPipeline.totalFiles, 7, 'totalFiles=' + resPipeline.totalFiles);
      assert.strictEqual(resPipeline.skippedAudioFiles, 1, JSON.stringify(resPipeline));
      assert.strictEqual(resPipeline.totalStrings, 0, 'totalStrings=' + resPipeline.totalStrings);
      assert.strictEqual(resPipeline.totalDialogue, 0, 'totalDialogue=' + resPipeline.totalDialogue);
      assert.strictEqual(resPipeline.looseFiles.length, 1, JSON.stringify(resPipeline.looseFiles));
      assert.ok(resPipeline.looseFiles[0].arquivo.indexOf('dummy.txt') >= 0, JSON.stringify(resPipeline.looseFiles));
      assert.ok(resPipeline.conclusion.indexOf('Nenhum arquivo .uasset com cara de diálogo') === 0, resPipeline.conclusion);
      assert.ok(resPipeline.conclusion.indexOf('arquivo(s) de dados soltos') >= 0, resPipeline.conclusion);
      assert.ok(fs.existsSync(resPipeline.csvPath), 'CSV não existe');
      const csv = fs.readFileSync(resPipeline.csvPath, 'utf8');
      assert.strictEqual(csv.trim(), 'arquivo,total_strings,falas_provaveis,amostras', csv);
    }) && ok;

    const resSemPaks = await deepscan.runDeepScan({
      tools: tools14, gameFolder: path.join(T, 'jogo-falso-unity'), paksFolder: null,
      outDir: outDir14, workDir: path.join(outDir14, 'w-sem-paks'), ioStore: false
    });
    ok = check('sem pasta Content/Paks, vira erro no-paks (não varre nada)', function () {
      assert.strictEqual(resSemPaks.ok, false, JSON.stringify(resSemPaks));
      assert.strictEqual(resSemPaks.kind, 'no-paks', JSON.stringify(resSemPaks));
      assert.strictEqual(resSemPaks.step, 'setup', JSON.stringify(resSemPaks));
    }) && ok;

    const resSemJogo = await deepscan.runDeepScan({
      tools: tools14, gameFolder: path.join(T, 'pasta-inexistente'), paksFolder: null,
      outDir: outDir14, workDir: path.join(outDir14, 'w-sem-jogo'), ioStore: false
    });
    ok = check('pasta do jogo inexistente vira erro de setup', function () {
      assert.strictEqual(resSemJogo.ok, false, JSON.stringify(resSemJogo));
      assert.strictEqual(resSemJogo.step, 'setup', JSON.stringify(resSemJogo));
    }) && ok;

    ok = check('constantes da v4.1.0: versão do app', function () {
      assert.strictEqual(require('../src/scanner').VERSION, '4.1.0');
      assert.strictEqual(deepscan.isDeepScannable('Unreal Engine'), true);
      assert.strictEqual(deepscan.isDeepScannable('Unity'), false);
    }) && ok;
  } finally {
    fs.rmSync(fakeApp14, { recursive: true, force: true });
  }

  console.log('[12] Extração dos diálogos para traduzir v1.5 (módulo translate.js)');
  const translate = require('../src/translate');
  const outDir15 = path.join(OUT, 'translate-v15');
  const fakeApp15 = path.join(T, 'app-falso-v15');
  try {
    fs.rmSync(fakeApp15, { recursive: true, force: true });
    fs.rmSync(outDir15, { recursive: true, force: true });
    ['retoc', 'repak', 'UE4TextExtractor'].forEach(function (dir) {
      fs.mkdirSync(path.join(fakeApp15, 'tools', dir), { recursive: true });
    });
    fs.writeFileSync(path.join(fakeApp15, 'tools', 'retoc', 'retoc.exe'), Buffer.alloc(0));
    fs.writeFileSync(path.join(fakeApp15, 'tools', 'repak', 'repak.exe'), Buffer.alloc(0));
    fs.writeFileSync(path.join(fakeApp15, 'tools', 'UE4TextExtractor', 'UE4TextExtractor.exe'), Buffer.alloc(0));
    const tools15 = dialogues.findDialogueTools(fakeApp15);
    const fakeGame15 = path.join(T, 'jogo-falso-ue5');
    const rep15 = await scanGame(fakeGame15);
    const paks15 = dialogues.findPaksFolder(fakeGame15, rep15);

    // Arquivos .uexp falsos de jogo fictício (UTF-8 no meio de lixo binário).
    function bufUexp() {
      const parts = [Buffer.from([0x00, 0x01, 0x02, 0xFF, 0x10, 0x00, 0x03])];
      for (let i = 0; i < arguments.length; i++) {
        parts.push(Buffer.from(arguments[i], 'utf8'));
        parts.push(Buffer.from([0x00, 0x00, 0x03, 0x04]));
      }
      parts.push(Buffer.alloc(64));
      return Buffer.concat(parts);
    }
    const CUE_LINA = 'CUE_DLG_A01_M3_PRTO_Graph1OficinaDoPorto_130_Lina.uexp';
    const CUE_GUARDA = 'CUE_DLG_A01_M1_FARL_Graph3FarolDoPorto_420_Guarda.uexp';

    ok = check('parseCueFileName lê ato, módulo, cena, grafo, número e falante; inválido vira null', function () {
      const p = translate.parseCueFileName(CUE_LINA);
      assert.strictEqual(p.ato, 'A01');
      assert.strictEqual(p.modulo, 'M3');
      assert.strictEqual(p.cena, 'A01_M3_PRTO');
      assert.strictEqual(p.grafo, 'Graph1OficinaDoPorto');
      assert.strictEqual(p.numero, 130);
      assert.strictEqual(p.falante, 'Lina');
      assert.strictEqual(p.key, 'CUE_DLG_A01_M3_PRTO_Graph1OficinaDoPorto_130_Lina');
      assert.strictEqual(translate.parseCueFileName('CUE_DLG_A01_M3_PRTO_SemNumero_Polly.uexp'), null);
      assert.strictEqual(translate.parseCueFileName('GR_A01_M3_PRTO_Algo.uexp'), null);
    }) && ok;

    ok = check('sceneFromGraphPath monta a cena da pasta + do nome (A01_M3_PRTO, Draft_M2_STK, A02_IntOut_RSC)', function () {
      assert.strictEqual(translate.sceneFromGraphPath('XYZ\\Content\\GameAsset\\PKG01\\Module\\A01\\M3\\GR_A01_M3_PRTO_QuandoAMareBaixar.uexp', 'GR_A01_M3_PRTO_QuandoAMareBaixar.uexp'), 'A01_M3_PRTO');
      assert.strictEqual(translate.sceneFromGraphPath('XYZ\\Content\\GameAsset\\PKG01\\Module\\Draft\\M2\\STK\\GR__Draft_M2_STK_CartaSemAssinatura.uexp', 'GR__Draft_M2_STK_CartaSemAssinatura.uexp'), 'Draft_M2_STK');
      assert.strictEqual(translate.sceneFromGraphPath('XYZ\\Content\\GameAsset\\PKG01\\Module\\A02\\IntOut\\GR_A02_IntOut_RSC_Rescue.uexp', 'GR_A02_IntOut_RSC_Rescue.uexp'), 'A02_IntOut_RSC');
      assert.strictEqual(translate.sceneFromGraphPath('XYZ\\Content\\GameAsset\\PKG01\\Module\\A01\\M1\\LT_A01_M1_FARL_CasaEmSilencio.uexp', 'LT_A01_M1_FARL_CasaEmSilencio.uexp'), 'A01_M1_FARL');
    }) && ok;

    ok = check('sceneFromStringTable e sceneFromDataAsset tiram a cena do nome/pasta', function () {
      assert.strictEqual(translate.sceneFromStringTable('STB_GT_PKG01_Main_Codex_GT.uexp'), 'Codex');
      assert.strictEqual(translate.sceneFromStringTable('STB_GT_PKG01_Main_TipsAct1_GT.uexp'), 'TipsAct1');
      assert.strictEqual(translate.sceneFromDataAsset('XYZ\\Plugins\\XYZDialogueStaging\\Content\\Atelier\\DataAsset\\DA_LNA_Ext01_Atelier.uexp', 'DA_LNA_Ext01_Atelier.uexp'), 'Atelier');
    }) && ok;

    ok = check('stripSpeakerPrefix separa "Theo: ..." e "Lina > ..." e não confunde frase com dois-pontos', function () {
      assert.deepStrictEqual(translate.stripSpeakerPrefix('Theo: Mara was right to trust the ferryman at dawn.'), { falante: 'Theo', text: 'Mara was right to trust the ferryman at dawn.' });
      assert.deepStrictEqual(translate.stripSpeakerPrefix('Lina > Wait. It is a little strange, right?'), { falante: 'Lina', text: 'Wait. It is a little strange, right?' });
      assert.deepStrictEqual(translate.stripSpeakerPrefix('What was that about? What is the connection to the lighthouse?'), { falante: '', text: 'What was that about? What is the connection to the lighthouse?' });
      assert.deepStrictEqual(translate.stripSpeakerPrefix('The lighthouse keeper\'s notebook: the case is closed.'), { falante: '', text: 'The lighthouse keeper\'s notebook: the case is closed.' });
    }) && ok;

    ok = check('detectLanguage marca fr nas falas francesas e en nas inglesas (sem marcar "a" de artigo inglês)', function () {
      assert.strictEqual(translate.detectLanguage('Il me parle comme si je ne comprenais rien.', 'x').idioma, 'fr');
      assert.strictEqual(translate.detectLanguage('Je vais retrouver le chemin de la gare avant la nuit.', 'x').idioma, 'fr');
      assert.strictEqual(translate.detectLanguage('Tu vas attendre encore un peu, ma vieille amie.', 'x').idioma, 'fr');
      assert.strictEqual(translate.detectLanguage('Coucou', 'x').idioma, 'fr');
      assert.strictEqual(translate.detectLanguage('C\'était un matin de grand vent sur le port.', 'x').idioma, 'fr');
      assert.strictEqual(translate.detectLanguage('Wait. It is a little strange, right? A stranger at the harbour', 'x').idioma, 'en');
      assert.strictEqual(translate.detectLanguage('Theo: Mara was right to trust the ferryman at dawn.', 'x').idioma, 'en');
      assert.strictEqual(translate.detectLanguage('a', 'x').idioma, 'en');
      assert.strictEqual(translate.detectLanguage('At the very beginning were the four lanterns.', 'x').idioma, 'en');
      const rio = translate.detectLanguage('Rio de Janeiro is far away.', 'x');
      assert.strictEqual(rio.idioma, 'en');
      assert.strictEqual(rio.uncertain, true, 'sinal fraco ("de") marca incerteza sem virar fr');
    }) && ok;

    ok = check('isLineSegment aceita fala curta ("Yes.", "Come on.") e rejeita rótulo e lixo', function () {
      assert.strictEqual(translate.isLineSegment('Yes.', ''), true);
      assert.strictEqual(translate.isLineSegment('Come on.', ''), true);
      assert.strictEqual(translate.isLineSegment('Lina watched the harbour lights and smiled, calm at last.', ''), true);
      assert.strictEqual(translate.isLineSegment('Show Dialogue', ''), false);
      assert.strictEqual(translate.isLineSegment('Dialogue Node', ''), false);
      assert.strictEqual(translate.isLineSegment('Graph1OficinaDoPorto', ''), false);
      assert.strictEqual(translate.isLineSegment('{FocalLength}mm', ''), false);
      assert.strictEqual(translate.isLineSegment('__INTERNAL__.circle.Index 0 Param 1.FloatCurve', ''), false);
      assert.strictEqual(translate.isLineSegment('AVAILABLE', ''), false);
      assert.strictEqual(translate.isLineSegment('A5C7C0F0487AFB4EFC5A8C919BF7E5B1', ''), false);
    }) && ok;

    ok = check('readOrderedStrings devolve as strings na ordem do arquivo, sem duplicar, UTF-8 e UTF-16LE', function () {
      const f = path.join(T, 'ordem.uexp');
      fs.writeFileSync(f, Buffer.concat([
        Buffer.from([0x00, 0x01]),
        Buffer.from('First line of dialogue, with enough words to count.', 'utf8'),
        Buffer.from([0x00, 0x00]),
        Buffer.from('Second line of dialogue, also long enough to count.', 'utf16le'),
        Buffer.from([0x00]),
        Buffer.from('First line of dialogue, with enough words to count.', 'utf8'),
        Buffer.alloc(16)
      ]));
      const got = translate.readOrderedStrings(f);
      assert.deepStrictEqual(got, [
        'First line of dialogue, with enough words to count.',
        'Second line of dialogue, also long enough to count.'
      ], JSON.stringify(got));
      fs.rmSync(f, { force: true });
    }) && ok;

    // Árvore desempacotada falsa (de jogo fictício) para a extração completa.
    const work15 = path.join(outDir15, 'w-reuso');
    const unpacked15 = path.join(work15, 'unpacked');
    const put15 = function (rel, b) {
      const p = path.join(unpacked15, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, b);
    };
    put15('XYZ/Content/Cue/PKG01/A01/M3/Graph1OficinaDoPorto/Sentence/' + CUE_LINA,
      bufUexp('Lina > Wait. It is a little strange, right? A stranger at the harbour',
        'and then the bell stops ringing?',
        'Wait. It is a little strange, right? A stranger at the harbour',
        'Graph1OficinaDoPorto', 'A5C7C0F0487AFB4EFC5A8C919BF7E5B1'));
    put15('XYZ/Content/Cue/PKG01/A01/M1/Graph3FarolDoPorto/Sentence/' + CUE_GUARDA,
      bufUexp('Guarda > Because whatever is about to come, dear traveller',
        'even I cannot predict what it will be.'));
    put15('XYZ/Content/GameAsset/PKG01/Module/A01/M3/GR_A01_M3_PRTO_QuandoAMareBaixar.uexp',
      bufUexp('Theo: Mara was right to trust the ferryman at dawn.',
        'Lina: Wait. It is a little strange, right? A stranger at the harbour and then the bell stops ringing?',
        'What was that about? What is the connection to the lighthouse?',
        'Yes.',
        'Show Dialogue', 'Dialogue Node'));
    put15('XYZ/Content/GameAsset/PKG01/Module/A01/M3/LT_A01_M3_PRTO_QuandoAMareBaixar.uexp',
      bufUexp('Theo: Mara was right to trust the ferryman at dawn.',
        'What was that about? What is the connection to the lighthouse?'));
    put15('XYZ/Content/GameAsset/PKG01/Module/Draft/M2/STK/GR__Draft_M2_STK_CartaSemAssinatura.uexp',
      bufUexp('Je vais retrouver le chemin de la gare avant la nuit.',
        'Tu vas attendre encore un peu, ma vieille amie.',
        'Certaines marees arrivent lentement, il leur faut parfois du temps pour monter.'));
    put15('XYZ/Content/Localization/PKG01/Main/STB_GT_PKG01_Main_Codex_GT.uexp',
      bufUexp('At the very beginning were the four lanterns. Still and separate, they needed a keeper to light them one by one.',
        'The old quarter is the historic district of the harbour town, known for its narrow quaint houses and food.'));
    put15('XYZ/Plugins/XYZDialogueStaging/Content/Atelier/DataAsset/DA_LNA_Ext01_Atelier.uexp',
      bufUexp('Il me parle comme si je ne comprenais rien.',
        'Je crois que le facteur va arriver avant la maree.'));
    put15('XYZ/Content/WwiseAudio/Media/1.uexp',
      bufUexp('Lina > This is audio, not dialogue at all, skip me please.'));
    put15('XYZ/Content/Cue/PKG01/A01/M3/Graph1OficinaDoPorto/Sentence/CUE_DLG_A01_M3_PRTO_Graph1OficinaDoPorto_130_Lina.uasset',
      bufUexp('Lina > Fake uasset line that must never appear.'));

    ok = check('extractCueLine junta os segmentos sem duplicar e tira o prefixo do falante', function () {
      const ln = translate.extractCueLine({
        full: path.join(unpacked15, 'XYZ/Content/Cue/PKG01/A01/M3/Graph1OficinaDoPorto/Sentence', CUE_LINA),
        rel: 'XYZ\\Content\\Cue\\PKG01\\A01\\M3\\Graph1OficinaDoPorto\\Sentence\\' + CUE_LINA
      });
      assert.ok(ln, 'nenhuma linha extraída');
      assert.strictEqual(ln.source, 'Wait. It is a little strange, right? A stranger at the harbour and then the bell stops ringing?', JSON.stringify(ln));
      assert.strictEqual(ln.falante, 'Lina');
      assert.strictEqual(ln.cena, 'A01_M3_PRTO');
      assert.strictEqual(ln.idioma, 'en');
      assert.strictEqual(ln.cueName, 'CUE_DLG_A01_M3_PRTO_Graph1OficinaDoPorto_130_Lina');
    }) && ok;

    ok = check('extractGraphLines extrai em ordem, separa o falante e inclui fala curta sem rótulo', function () {
      const lines = translate.extractGraphLines({
        full: path.join(unpacked15, 'XYZ/Content/GameAsset/PKG01/Module/A01/M3/GR_A01_M3_PRTO_QuandoAMareBaixar.uexp'),
        rel: 'XYZ\\Content\\GameAsset\\PKG01\\Module\\A01\\M3\\GR_A01_M3_PRTO_QuandoAMareBaixar.uexp'
      });
      assert.strictEqual(lines.length, 4, JSON.stringify(lines));
      assert.strictEqual(lines[0].falante, 'Theo');
      assert.strictEqual(lines[0].source, 'Mara was right to trust the ferryman at dawn.');
      assert.strictEqual(lines[1].falante, 'Lina');
      assert.strictEqual(lines[2].falante, '');
      assert.strictEqual(lines[3].source, 'Yes.');
      assert.ok(lines.every(function (l) { return l.cena === 'A01_M3_PRTO'; }), JSON.stringify(lines));
    }) && ok;

    ok = check('extractStringTableLines e extractDataAssetLines (codex sem falante; Atelier em francês)', function () {
      const stb = translate.extractStringTableLines({
        full: path.join(unpacked15, 'XYZ/Content/Localization/PKG01/Main/STB_GT_PKG01_Main_Codex_GT.uexp'),
        rel: 'XYZ\\Content\\Localization\\PKG01\\Main\\STB_GT_PKG01_Main_Codex_GT.uexp'
      });
      assert.strictEqual(stb.length, 2, JSON.stringify(stb));
      assert.strictEqual(stb[0].cena, 'Codex');
      assert.strictEqual(stb[0].falante, '');
      assert.strictEqual(stb[0].idioma, 'en');
      const da = translate.extractDataAssetLines({
        full: path.join(unpacked15, 'XYZ/Plugins/XYZDialogueStaging/Content/Atelier/DataAsset/DA_LNA_Ext01_Atelier.uexp'),
        rel: 'XYZ\\Plugins\\XYZDialogueStaging\\Content\\Atelier\\DataAsset\\DA_LNA_Ext01_Atelier.uexp'
      });
      assert.strictEqual(da.length, 2, JSON.stringify(da));
      assert.strictEqual(da[0].cena, 'Atelier');
      assert.strictEqual(da[0].idioma, 'fr');
      assert.strictEqual(da[1].idioma, 'fr');
    }) && ok;

    ok = check('collectTranslationFiles só pega .uexp das 4 fontes e pula o WwiseAudio', function () {
      const c = translate.collectTranslationFiles(unpacked15);
      assert.strictEqual(c.groups.cue.length, 2, JSON.stringify(c.groups.cue));
      assert.strictEqual(c.groups.graph.length, 3, JSON.stringify(c.groups.graph));
      assert.strictEqual(c.groups.stringtable.length, 1, JSON.stringify(c.groups.stringtable));
      assert.strictEqual(c.groups.dataasset.length, 1, JSON.stringify(c.groups.dataasset));
      assert.strictEqual(c.skippedAudio.files, 1, JSON.stringify(c.skippedAudio));
      assert.ok(c.skippedAudio.dirs.some(function (d) { return d.indexOf('WwiseAudio') >= 0; }), JSON.stringify(c.skippedAudio));
    }) && ok;

    ok = check('mergeLines deduplica por texto + falante sem perder fala e registra as origens', function () {
      const rows = translate.mergeLines([
        { source: 'Same line here, said by two people.', falante: 'Lina', cena: 'A01_M3_PRTO', origem: 'a.uexp', idioma: 'en', uncertain: false, cueName: 'CUE_X', group: 'cue', seq: 0 },
        { source: 'Same line here, said by two people.', falante: 'Lina', cena: 'A01_M3_PRTO', origem: 'b.uexp', idioma: 'en', uncertain: false, cueName: null, group: 'graph', seq: 1 },
        { source: 'Same line here, said by two people.', falante: 'Theo', cena: 'A01_M3_PRTO', origem: 'c.uexp', idioma: 'en', uncertain: false, cueName: null, group: 'graph', seq: 2 },
        { source: 'Another line entirely, with words.', falante: '', cena: 'Codex', origem: 'd.uexp', idioma: 'en', uncertain: false, cueName: null, group: 'stringtable', seq: 3 }
      ]);
      assert.strictEqual(rows.length, 3, JSON.stringify(rows));
      assert.strictEqual(rows[0].key, 'CUE_X', 'a key canônica é o nome do arquivo CUE');
      assert.deepStrictEqual(rows[0].origins, ['a.uexp', 'b.uexp'], JSON.stringify(rows[0]));
      assert.strictEqual(rows[1].falante, 'Theo', 'mesmo texto com outro falante NÃO deduplica');
      assert.ok(/^H[0-9a-f]{16}$/.test(rows[2].key), 'sem CUE a key é hash estável: ' + rows[2].key);
    }) && ok;

    ok = check('translationToCSV tem as 7 colunas, Translation vazia e escapa vírgula/aspas', function () {
      const csv = translate.translationToCSV([
        { key: 'CUE_X', source: 'Hello, "world".', falante: 'Lina', cena: 'A01_M3_PRTO', origins: ['a.uexp', 'b.uexp'], idioma: 'en' },
        { key: 'H0123456789abcdef', source: 'Simple line.', falante: '', cena: 'Codex', origins: ['c.uexp'], idioma: 'fr' }
      ]);
      const lines = csv.split('\r\n');
      assert.strictEqual(lines[0], 'key,source,Translation,falante,cena,origem,idioma');
      assert.ok(lines[1].indexOf('CUE_X,"Hello, ""world"".",,Lina,A01_M3_PRTO,a.uexp;b.uexp,en') === 0, lines[1]);
      assert.ok(lines[2].indexOf('H0123456789abcdef,Simple line.,,,Codex,c.uexp,fr') === 0, lines[2]);
    }) && ok;

    const spawnCalls15 = [];
    const spySpawn15 = function () {
      spawnCalls15.push(1);
      throw new Error('o spawn não devia ser chamado — a pasta unpacked já existe');
    };
    const res15 = await translate.runTranslation({
      tools: tools15, gameFolder: fakeGame15, paksFolder: paks15,
      outDir: outDir15, workDir: work15, ioStore: true, spawn: spySpawn15
    });
    ok = check('runTranslation reutiliza a unpacked, extrai 12 falas, deduplica 3 e gera o CSV + JSON', function () {
      assert.strictEqual(res15.ok, true, JSON.stringify(res15));
      assert.strictEqual(res15.reusedUnpacked, true, JSON.stringify(res15));
      assert.strictEqual(spawnCalls15.length, 0, 'spawn foi chamado ' + spawnCalls15.length + ' vez(es)');
      assert.strictEqual(res15.total, 12, 'total=' + res15.total);
      assert.strictEqual(res15.totalEn, 7, 'totalEn=' + res15.totalEn);
      assert.strictEqual(res15.totalFr, 5, 'totalFr=' + res15.totalFr);
      assert.strictEqual(res15.deduplicated, 3, 'deduplicated=' + res15.deduplicated);
      assert.deepStrictEqual(res15.bySource, { cue: 2, graph: 6, stringtable: 2, dataasset: 2 }, JSON.stringify(res15.bySource));
      assert.deepStrictEqual(res15.filesBySource, { cue: 2, graph: 3, stringtable: 1, dataasset: 1 }, JSON.stringify(res15.filesBySource));
      assert.strictEqual(res15.skippedAudioFiles, 1, JSON.stringify(res15));
      assert.strictEqual(res15.uncertainLanguage, 0, JSON.stringify(res15));
      assert.ok(fs.existsSync(res15.csvPath), 'CSV não existe');
      assert.ok(fs.existsSync(res15.jsonPath), 'JSON não existe');
      const csv = fs.readFileSync(res15.csvPath, 'utf8');
      assert.ok(csv.indexOf('key,source,Translation,falante,cena,origem,idioma') === 0, csv);
      assert.ok(csv.indexOf('CUE_DLG_A01_M3_PRTO_Graph1OficinaDoPorto_130_Lina,"Wait. It is a little strange, right? A stranger at the harbour and then the bell stops ringing?",,Lina,A01_M3_PRTO,') >= 0, csv);
      assert.ok(csv.indexOf('XYZ\\Content\\GameAsset\\PKG01\\Module\\A01\\M3\\GR_A01_M3_PRTO_QuandoAMareBaixar.uexp') >= 0, 'a origem GR_ da fala deduplicada tem que estar no CSV: ' + csv);
      assert.ok(csv.indexOf('WwiseAudio') < 0, 'o áudio pulado não devia estar no CSV: ' + csv);
      assert.ok(csv.indexOf('Fake uasset line') < 0, 'o .uasset não devia estar no CSV: ' + csv);
      assert.ok(csv.indexOf(',fr') >= 0, 'nenhuma fala marcada fr no CSV: ' + csv);
      const summary = JSON.parse(fs.readFileSync(res15.jsonPath, 'utf8'));
      assert.strictEqual(summary.version, '4.1.0', JSON.stringify(summary.version));
      assert.strictEqual(summary.total, 12, JSON.stringify(summary));
    }) && ok;

    // Sem unpacked: desempacota com o mock (retoc + repak) e extrai.
    const mockTranslateSpawn = function (exePath, args, opts) {
      const proc = new EventEmitter();
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      const base = path.basename(exePath).toLowerCase();
      setImmediate(function () {
        try {
          if (base.indexOf('retoc') >= 0) {
            const outPak = args[args.length - 1];
            fs.mkdirSync(path.dirname(outPak), { recursive: true });
            fs.writeFileSync(outPak, Buffer.alloc(1024));
            proc.stdout.emit('data', Buffer.from('Extracted 12 legacy assets to "' + outPak + '"\n'));
            proc.emit('close', 0); return;
          }
          if (base.indexOf('repak') >= 0) {
            const outIdx = args.indexOf('--output');
            const outDir = outIdx >= 0 ? args[outIdx + 1] : path.join(process.cwd(), 'unpacked');
            const put = function (rel, b) {
              const p = path.join(outDir, rel);
              fs.mkdirSync(path.dirname(p), { recursive: true });
              fs.writeFileSync(p, b);
            };
            put('XYZ/Content/Cue/PKG01/A01/M3/Graph1OficinaDoPorto/Sentence/' + CUE_LINA,
              bufUexp('Lina > Wait. It is a little strange, right? A stranger at the harbour',
                'and then the bell stops ringing?'));
            put('XYZ/Content/GameAsset/PKG01/Module/A01/M3/GR_A01_M3_PRTO_QuandoAMareBaixar.uexp',
              bufUexp('Theo: Mara was right to trust the ferryman at dawn.'));
            proc.stdout.emit('data', Buffer.from('Unpacked 2 files\n'));
            proc.emit('close', 0); return;
          }
          proc.emit('close', 1);
        } catch (e) { proc.emit('error', e); }
      });
      return proc;
    };
    const resSemUnpacked = await translate.runTranslation({
      tools: tools15, gameFolder: fakeGame15, paksFolder: paks15,
      outDir: outDir15, workDir: path.join(outDir15, 'w-novo'), ioStore: true, spawn: mockTranslateSpawn
    });
    ok = check('runTranslation sem unpacked roda retoc→repak primeiro e extrai as falas', function () {
      assert.strictEqual(resSemUnpacked.ok, true, JSON.stringify(resSemUnpacked));
      assert.strictEqual(resSemUnpacked.reusedUnpacked, false, JSON.stringify(resSemUnpacked));
      assert.strictEqual(resSemUnpacked.total, 2, 'total=' + resSemUnpacked.total);
      assert.deepStrictEqual(resSemUnpacked.bySource, { cue: 1, graph: 1, stringtable: 0, dataasset: 0 }, JSON.stringify(resSemUnpacked.bySource));
      assert.ok(fs.existsSync(resSemUnpacked.csvPath), 'CSV não existe');
    }) && ok;

    // Árvore sem nenhum arquivo de diálogo vira erro no-dialogues.
    const resSemDialogo = await translate.runTranslation({
      tools: tools15, gameFolder: fakeGame15, paksFolder: paks15,
      outDir: outDir15, workDir: path.join(outDir15, 'w-sem-dialogo'), ioStore: true,
      spawn: mockDialogueSpawn({ retoc: 'success', repak: 'content-tree' })
    });
    ok = check('sem arquivo CUE/GR/STB/DA, vira erro no-dialogues (não inventa falas)', function () {
      assert.strictEqual(resSemDialogo.ok, false, JSON.stringify(resSemDialogo));
      assert.strictEqual(resSemDialogo.kind, 'no-dialogues', JSON.stringify(resSemDialogo));
      assert.strictEqual(resSemDialogo.step, 'extracting', JSON.stringify(resSemDialogo));
    }) && ok;

    ok = check('constantes da v4.1.0: versão do app e do módulo de tradução', function () {
      assert.strictEqual(require('../src/scanner').VERSION, '4.1.0');
      assert.strictEqual(translate.VERSION, '4.1.0');
      assert.deepStrictEqual(translate.TRANSLATION_CSV_COLUMNS, ['key', 'source', 'Translation', 'falante', 'cena', 'origem', 'idioma']);
    }) && ok;
  } finally {
    fs.rmSync(fakeApp15, { recursive: true, force: true });
  }


  console.log('[13] Hotfix v1.5.1 — francês inteiro, lixo rejeitado, idioma pelo texto, narração com cena');
  const translate151 = require('../src/translate');
  function bufUexp13() {
    const parts = [Buffer.from([0x00, 0x01, 0x02, 0xFF, 0x10, 0x00, 0x03])];
    for (let i = 0; i < arguments.length; i++) {
      parts.push(Buffer.from(arguments[i], 'utf8'));
      parts.push(Buffer.from([0x00, 0x00, 0x03, 0x04]));
    }
    parts.push(Buffer.alloc(64));
    return Buffer.concat(parts);
  }

  ok = check('readOrderedStrings devolve o parágrafo francês inteiro em UTF-16LE (alinhamento par e ímpar)', function () {
    const PARA = "Premier pas de Lina vers la gare. Elle essaye de se repérer elle-même, de retrouver son propre chemin dans la ville. Parfois il faut prendre le temps de regarder la carte avant de suivre les autres.";
    [0, 1].forEach(function (shift) {
      const prefix = shift === 0 ? [0x01, 0x02, 0xFF, 0x10] : [0x01, 0x02, 0xFF];
      const f = path.join(T, 'fr-paragrafo-' + shift + '.uexp');
      fs.writeFileSync(f, Buffer.concat([Buffer.from(prefix), Buffer.from(PARA, 'utf16le'), Buffer.from([0x03, 0x04, 0x00])]));
      const got = translate151.readOrderedStrings(f);
      assert.deepStrictEqual(got, [PARA], 'shift=' + shift + ': ' + JSON.stringify(got));
      fs.rmSync(f, { force: true });
    });
  }) && ok;

  ok = check('readOrderedStrings rejeita o lixo binário da cena Draft (UTF-8 inválido, controle, sem vogal)', function () {
    const LIXO = ['YÙB.', '}üG\tA', 'T3òHkAÔÿ ÓÇ', 'ú\nCE)Ó>', 'hF ò', 'qTJ\n&9=', 'KW!X,!', '~G(!', '1Þ(!'];
    LIXO.forEach(function (g) {
      const f = path.join(T, 'lixo.uexp');
      fs.writeFileSync(f, Buffer.concat([Buffer.from([0x00, 0x01]), Buffer.from(g, 'latin1'), Buffer.from([0x00, 0x00])]));
      const got = translate151.readOrderedStrings(f);
      assert.strictEqual(got.length, 0, 'lixo devia ser rejeitado: ' + JSON.stringify(g) + ' -> ' + JSON.stringify(got));
      fs.rmSync(f, { force: true });
    });
  }) && ok;

  ok = check('isPlausibleText aceita fala real (grito, nome curto, \\n longo) e rejeita lixo', function () {
    assert.strictEqual(translate151.isPlausibleText('Yes.'), true);
    assert.strictEqual(translate151.isPlausibleText('STOP!'), true);
    assert.strictEqual(translate151.isPlausibleText('LINA?'), true);
    assert.strictEqual(translate151.isPlausibleText('Do we'), true);
    assert.strictEqual(translate151.isPlausibleText('Lina watched the harbour lights and smiled, calm at last.'), true);
    assert.strictEqual(translate151.isPlausibleText('Seldom returns to the harbour since leaving ten years ago.\nNothing of interest to report.'), true, '\\n em texto longo é real');
    assert.strictEqual(translate151.isPlausibleText('qTJ\n&9='), false);
    assert.strictEqual(translate151.isPlausibleText('KW!X,!'), false);
    assert.strictEqual(translate151.isPlausibleText('~G(!'), false);
    assert.strictEqual(translate151.isPlausibleText('1Þ(!'), false);
  }) && ok;

  ok = check('detectLanguage não marca inglês como francês ("as", "son", "car" não decidem) e acerta o francês', function () {
    assert.strictEqual(translate151.detectLanguage('But who is the keeper, really? As a neighbour? I have no clue.', 'x').idioma, 'en');
    assert.strictEqual(translate151.detectLanguage('Listen, you just need to see the harbour as a map.', 'x').idioma, 'en');
    assert.strictEqual(translate151.detectLanguage('It must come as a shock, to lose the comfort of your routine.', 'x').idioma, 'en');
    assert.strictEqual(translate151.detectLanguage('You mentioned my sister. As soon as I stepped into all this, you knew and you wanted me to find her.', 'x').idioma, 'en');
    assert.strictEqual(translate151.detectLanguage('My son took the car.', 'x').idioma, 'en');
    assert.strictEqual(translate151.detectLanguage('Merci.', 'x').idioma, 'fr');
    assert.strictEqual(translate151.detectLanguage("Premier pas de Lina vers la gare. Elle essaye de se repérer elle-même.", 'x').idioma, 'fr');
    assert.strictEqual(translate151.detectLanguage('Empêcher Theo de parler', 'x').idioma, 'fr');
    assert.strictEqual(translate151.detectLanguage("Écouter la cloche du port", 'x').idioma, 'fr');
    assert.strictEqual(translate151.detectLanguage('Laisser Mara parler', 'x').idioma, 'fr');
    // Acento + origem decidem o Draft quando o texto não decide sozinho.
    assert.strictEqual(translate151.detectLanguage('La cloche sonne à midi.', 'XYZ\\Content\\GameAsset\\PKG01\\Module\\Draft\\M2\\STK\\GR__Draft_M2_STK_X.uexp').idioma, 'fr');
    assert.strictEqual(translate151.detectLanguage('La cloche sonne à midi.', 'x').idioma, 'fr', 'acento + artigo fraco bastam');
    const la = translate151.detectLanguage('La cloche sonne a midi.', 'x');
    assert.strictEqual(la.idioma, 'en', 'sem acento, "la" sozinho não decide');
    assert.strictEqual(la.uncertain, true, 'mas marca a incerteza');
  }) && ok;

  ok = check('parseCueFileName lê narração (sem falante): cena, número e chave do arquivo CUE', function () {
    const p = translate151.parseCueFileName('CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_000.uexp');
    assert.ok(p, 'narração devia parsear');
    assert.strictEqual(p.cena, 'A01_M1_FARL');
    assert.strictEqual(p.grafo, 'Graph1ChegadaAoPorto');
    assert.strictEqual(p.numero, 0);
    assert.strictEqual(p.falante, '');
    assert.strictEqual(p.key, 'CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_000');
    assert.strictEqual(p.narration, true);
    const p10 = translate151.parseCueFileName('CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_010.uexp');
    assert.strictEqual(p10.numero, 10);
    assert.strictEqual(p10.narration, true);
    const pSp = translate151.parseCueFileName('CUE_DLG_A01_M3_PRTO_Graph1OficinaDoPorto_130_Lina.uexp');
    assert.strictEqual(pSp.falante, 'Lina');
    assert.strictEqual(pSp.narration, false);
  }) && ok;

  ok = check('extractCueLine de narração traz cena e chave CUE (falante vazio, sem hash)', function () {
    const CUE_NARR = 'CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_000.uexp';
    const dirNarr = path.join(T, 'narr.uexp.d');
    fs.mkdirSync(dirNarr, { recursive: true });
    const fullNarr = path.join(dirNarr, CUE_NARR);
    fs.writeFileSync(fullNarr, bufUexp13('Where am I?'));
    const ln = translate151.extractCueLine({
      full: fullNarr,
      rel: 'XYZ\\Content\\Cue\\PKG01\\A01\\M1\\Graph1ChegadaAoPorto\\Narration\\' + CUE_NARR
    });
    assert.ok(ln, 'nenhuma linha extraída');
    assert.strictEqual(ln.source, 'Where am I?', JSON.stringify(ln));
    assert.strictEqual(ln.falante, '');
    assert.strictEqual(ln.cena, 'A01_M1_FARL');
    assert.strictEqual(ln.cueName, 'CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_000');
    assert.strictEqual(ln.idioma, 'en');
    fs.rmSync(dirNarr, { recursive: true, force: true });
  }) && ok;

  ok = check('mergeLines junta a mesma fala com falante vazio e com falante (par dividido) e adota o CUE', function () {
    const rows = translate151.mergeLines([
      { source: "Do not stare at the lantern for too long, friend. It will tire your eyes.", falante: 'Alba', cena: 'A01_M1_FARL', origem: 'CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_190_Alba.uexp', idioma: 'en', uncertain: false, cueName: 'CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_190_Alba', group: 'cue', seq: 0 },
      { source: "Do not stare at the lantern for too long, friend. It will tire your eyes.", falante: '', cena: 'A01_IntOut_INV', origem: 'GR_A01_IntOut_INV_Investigation.uexp', idioma: 'en', uncertain: false, cueName: null, group: 'graph', seq: 1 }
    ]);
    assert.strictEqual(rows.length, 1, JSON.stringify(rows));
    assert.strictEqual(rows[0].falante, 'Alba', 'o falante do CUE é mantido');
    assert.strictEqual(rows[0].key, 'CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_190_Alba');
    assert.deepStrictEqual(rows[0].origins, ['CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_190_Alba.uexp', 'GR_A01_IntOut_INV_Investigation.uexp']);
    // Ordem inversa: o GR_ chega primeiro e o CUE que chega depois é adotado.
    const rows2 = translate151.mergeLines([
      { source: 'Same narration line, no speaker yet.', falante: '', cena: 'A01_M1_FARL', origem: 'GR_A01_M1_FARL_CasaEmSilencio.uexp', idioma: 'en', uncertain: false, cueName: null, group: 'graph', seq: 0 },
      { source: 'Same narration line, no speaker yet.', falante: '', cena: 'A01_M1_FARL', origem: 'CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_000.uexp', idioma: 'en', uncertain: false, cueName: 'CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_000', group: 'cue', seq: 1 }
    ]);
    assert.strictEqual(rows2.length, 1, JSON.stringify(rows2));
    assert.strictEqual(rows2[0].key, 'CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_000');
    assert.strictEqual(rows2[0].group, 'cue', 'o grupo vira cue quando o CUE é adotado');
    assert.strictEqual(rows2[0].cena, 'A01_M1_FARL');
    // Falantes diferentes e não-vazios continuam separados.
    const rows3 = translate151.mergeLines([
      { source: 'Same line here, said by two people.', falante: 'Lina', cena: 'A01_M3_PRTO', origem: 'a.uexp', idioma: 'en', uncertain: false, cueName: null, group: 'graph', seq: 0 },
      { source: 'Same line here, said by two people.', falante: 'Theo', cena: 'A01_M3_PRTO', origem: 'b.uexp', idioma: 'en', uncertain: false, cueName: null, group: 'graph', seq: 1 }
    ]);
    assert.strictEqual(rows3.length, 2, JSON.stringify(rows3));
  }) && ok;

  console.log('[14] Confiança v3.0.0 (P0: CSV traduzido, sucesso com prova, multilinha)');
  {
    const dialoguesMod = require('../src/dialogues');
    const translateMod = require('../src/translate');
    const textfilesMod = require('../src/textfiles');
    const out14 = path.join(OUT, 'confianca-v300');
    fs.rmSync(out14, { recursive: true, force: true });
    fs.mkdirSync(out14, { recursive: true });

    ok = check('versão 4.1.0 em scanner/translate/textfiles', function () {
      assert.strictEqual(require('../src/scanner').VERSION, '4.1.0');
      assert.strictEqual(translateMod.VERSION, '4.1.0');
      assert.strictEqual(textfilesMod.VERSION, '4.1.0');
    }) && ok;

    ok = check('parseUEExtractorCSV: campo multilinha entre aspas é UMA linha', function () {
      const p = extract.parseUEExtractorCSV(
        'key,source,Translation\r\n' +
        'K1,"linha um\nlinha dois",Um\r\n' +
        'K2,Hello,\r\n');
      assert.strictEqual(p.total, 2, JSON.stringify(p));
      assert.strictEqual(p.rows[0].source, 'linha um\nlinha dois');
      assert.strictEqual(p.rows[0].translation, 'Um');
    }) && ok;

    // Reextrair não apaga CSV traduzido: cópia datada + aviso no retorno.
    const fakeApp14 = path.join(out14, 'app');
    const fakeExe14 = path.join(fakeApp14, 'tools', 'UEExtractor', 'UEExtractor.exe');
    fs.mkdirSync(path.dirname(fakeExe14), { recursive: true });
    fs.writeFileSync(fakeExe14, Buffer.alloc(0));
    const outDir14 = path.join(out14, 'extracoes');
    fs.mkdirSync(outDir14, { recursive: true });
    const csvAntigo = path.join(outDir14, 'jogo-falso-ue5_locres.csv');
    fs.writeFileSync(csvAntigo,
      'key,source,Translation\nK1,Hello traveler,Olá, viajante\n', 'utf8');
    const passado = new Date(Date.now() - 60000);
    fs.utimesSync(csvAntigo, passado, passado);
    const resReextrai = await extract.runExtraction({
      exePath: fakeExe14, gameFolder: path.join(T, 'jogo-falso-ue5'),
      outDir: outDir14, spawn: mockSpawn('success')
    });
    ok = check('reextrair guarda cópia datada do CSV traduzido e avisa', function () {
      assert.strictEqual(resReextrai.ok, true, JSON.stringify(resReextrai));
      assert.ok(resReextrai.csvBackup, 'csvBackup ausente');
      assert.ok(fs.existsSync(resReextrai.csvBackup), resReextrai.csvBackup);
      assert.ok(fs.readFileSync(resReextrai.csvBackup, 'utf8').indexOf('Olá, viajante') >= 0);
      assert.ok(resReextrai.warning && resReextrai.warning.indexOf('cópia de segurança') >= 0);
      assert.ok(resReextrai.nextStep && resReextrai.nextStep.indexOf('Próximo passo') >= 0);
    }) && ok;

    // Código 0 sem arquivo novo: CSV antigo NÃO conta como sucesso.
    fs.writeFileSync(csvAntigo,
      'key,source,Translation\nK1,Hello traveler,Olá de novo\n', 'utf8');
    fs.utimesSync(csvAntigo, passado, passado);
    const resVelho = await extract.runExtraction({
      exePath: fakeExe14, gameFolder: path.join(T, 'jogo-falso-ue5'),
      outDir: outDir14, spawn: mockSpawn('no-csv')
    });
    ok = check('código 0 sem CSV novo é erro (CSV antigo não conta como novo)', function () {
      assert.strictEqual(resVelho.ok, false, JSON.stringify(resVelho));
      assert.strictEqual(resVelho.kind, 'no-new-csv');
      assert.ok(fs.readFileSync(csvAntigo, 'utf8').indexOf('Olá de novo') >= 0,
        'o CSV antigo traduzido continua intacto');
    }) && ok;

    ok = check('backupTranslatedCsv: sem tradução preenchida não gera cópia', function () {
      const vazio = path.join(out14, 'vazio.csv');
      fs.writeFileSync(vazio, 'key,source,Translation\nK1,Hello,\n', 'utf8');
      assert.strictEqual(extract.backupTranslatedCsv(vazio), null);
      assert.strictEqual(translateMod.backupTranslatedCsv(vazio), null);
      assert.strictEqual(textfilesMod.backupTranslatedCsv(vazio), null);
      const cheio = path.join(out14, 'cheio.csv');
      fs.writeFileSync(cheio, 'key,source,Translation,falante\nK1,Hello,Olá,\n', 'utf8');
      const bak = translateMod.backupTranslatedCsv(cheio);
      assert.ok(bak && fs.existsSync(bak) && bak.indexOf('.seguranca-') >= 0, String(bak));
    }) && ok;

    ok = check('dialogues.isFreshFile: arquivo antigo não é fresco, reescrito é', function () {
      const f = path.join(out14, 'dialogos_X.txt');
      fs.writeFileSync(f, 'velho', 'utf8');
      fs.utimesSync(f, passado, passado);
      const antes = dialoguesMod.fileMtimeMs(f);
      assert.strictEqual(dialoguesMod.isFreshFile(f, antes), false);
      assert.strictEqual(dialoguesMod.isFreshFile(path.join(out14, 'nao-existe.txt'), null), false);
      fs.writeFileSync(f, 'novo', 'utf8');
      assert.strictEqual(dialoguesMod.isFreshFile(f, antes), true);
      assert.strictEqual(dialoguesMod.isFreshFile(f, null), true);
    }) && ok;
  }

  console.log(ok ? '\nTODOS OS TESTES PASSARAM' : '\nHOUVE FALHAS — ver acima');
  process.exit(ok ? 0 : 1);
}

main().catch(function (err) { console.error('ERRO FATAL:', err); process.exit(1); });

'use strict';
/* Testes v4.0.2 — frente Unity + línguas + esforço (itens S1–S6 do
   Sennaar e B1–B7 do Bloodless). Fixtures sintéticas em tmp, a partir
   dos achados dos relatórios — nenhum arquivo dos jogos.
   Uso: node testes/testar-v402-unity.js (sai com código 1 se falhar) */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const scanner = require('../src/scanner');
const detectors = require('../src/detectors');
const gamedetect = require('../src/gamedetect');
const textfiles = require('../src/textfiles');

function check(name, fn) {
  try { fn(); console.log('  PASS ' + name); return true; }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); return false; }
}
function write(root, rel, data) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, data);
  return full;
}
function unityFs(extra) {
  return Buffer.concat([
    Buffer.from('UnityFS\0' + (extra || '2021.3.16f1') + '\0'),
    Buffer.from('Welcome to the fake adventure. The city remembers you.\0'),
    Buffer.alloc(256)
  ]);
}
function unityBase(root, name) {
  write(root, name + '.exe', Buffer.alloc(512));
  write(root, 'UnityPlayer.dll', Buffer.alloc(512));
  write(root, name + '_Data/globalgamemanagers',
    Buffer.from('fake\0' + '2022.3.39f1' + '\0'));
  write(root, name + '_Data/app.info', 'Estudio Falso\n' + name + ' Bonito\n');
  write(root, name + '_Data/Managed/Assembly-CSharp.dll',
    Buffer.from('MZ fake I18nEntry I18nText frenchTranslation ' +
      'englishTranslation portugueseTranslation germanTranslation ' +
      'spanishEuropeanTranslation spanishLatinAmericanTranslation ' +
      'chineseSimplifiedTranslation czeshTranslation\0'));
}

async function main() {
  let ok = true;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scanner-v402-'));
  try {
    /* ---------- Sennaar-like: bundle sem extensão + Wwise + I18n ---------- */
    console.log('[S1–S6] Jogo sintético tipo Sennaar');
    const sen = path.join(tmp, 'sennaar-like');
    unityBase(sen, 'SenLike');
    write(sen, 'SenLike_Data/sharedassets0.assets', Buffer.from('fake assets\0'));
    write(sen, 'SenLike_Data/StreamingAssets/gamecontroller', unityFs());
    write(sen, 'SenLike_Data/StreamingAssets/gamecontroller.manifest',
      'ManifestFileVersion: 0\nAssets:\n- Assets/GameController.prefab\n');
    write(sen, 'SenLike_Data/StreamingAssets/journal', unityFs());
    write(sen, 'SenLike_Data/StreamingAssets/journal.manifest', 'ManifestFileVersion: 0\n');
    // Wwise: tabela de eventos não é diálogo (S2)
    const wwiseTxt = Array.from({ length: 200 }, function (_, i) {
      return 'Event_' + i + '\t12345\tPlay_Music_' + i;
    }).join('\n');
    write(sen, 'SenLike_Data/StreamingAssets/GeneratedSoundBanks/Main.txt', wwiseTxt);
    write(sen, 'SenLike_Data/StreamingAssets/GeneratedSoundBanks/Musics.txt', wwiseTxt);
    write(sen, 'SenLike_Data/StreamingAssets/Audio/Init.bnk', Buffer.alloc(128));
    write(sen, 'SenLike_Data/StreamingAssets/Audio/Main.txt', wwiseTxt);
    // Configs geradas (S2/B3)
    write(sen, 'SenLike_Data/ScriptingAssemblies.json', '{"names":["Assembly-CSharp"]}');
    write(sen, 'SenLike_Data/RuntimeInitializeOnLoads.json', '{"root":[]}');
    write(sen, 'SenLike_Data/UnityServicesProjectConfiguration.json', '{"projectId":"x"}');
    write(sen, 'SenLike_Data/StreamingAssets/Steamworks.NET.txt', 'steamworks config');
    // Resíduo Mono (S6/B2) + ícone único (S5)
    write(sen, 'MonoBleedingEdge/etc/mono/browscap.ini',
      Array.from({ length: 500 }, function (_, i) { return 'browser' + i + '=x'; }).join('\n'));
    write(sen, 'MonoBleedingEdge/etc/mono/mconfig/config.xml', '<configuration/>');
    write(sen, 'SenLike_Data/StreamingAssets/SaveIcon.png', Buffer.alloc(64));

    const rep = await scanner.scanGame(sen);
    const cand = function (rel) {
      return rep.candidates.find(function (c) { return c.rel === rel; });
    };

    ok = check('S1: bundle UnityFS sem extensão é contêiner MÉDIA', function () {
      const c = cand('SenLike_Data/StreamingAssets/gamecontroller');
      assert.ok(c, 'candidato ausente');
      assert.strictEqual(c.category, 'MÉDIA', c.category);
      assert.strictEqual(c.isUnityBundle, true);
      assert.ok((c.format || '').indexOf('UnityFS') === 0, c.format);
    }) && ok;
    ok = check('S1/S4: toSend traz bundles + .manifest irmão + Assembly-CSharp', function () {
      const rels = rep.toSend.map(function (t) { return t.rel; });
      ['SenLike_Data/StreamingAssets/gamecontroller',
       'SenLike_Data/StreamingAssets/gamecontroller.manifest',
       'SenLike_Data/StreamingAssets/journal',
       'SenLike_Data/Managed/Assembly-CSharp.dll'].forEach(function (r) {
        assert.ok(rels.indexOf(r) >= 0, r + ' fora de ' + JSON.stringify(rels));
      });
      const man = rep.toSend.find(function (t) { return t.rel.endsWith('.manifest'); });
      assert.ok(/Manifest irmão/.test(man.why), man.why);
    }) && ok;
    ok = check('S2/B3: Wwise/config não é ALTA nem entra no envio', function () {
      ['SenLike_Data/StreamingAssets/GeneratedSoundBanks/Main.txt',
       'SenLike_Data/StreamingAssets/Audio/Main.txt',
       'SenLike_Data/ScriptingAssemblies.json',
       'SenLike_Data/RuntimeInitializeOnLoads.json',
       'SenLike_Data/UnityServicesProjectConfiguration.json',
       'SenLike_Data/StreamingAssets/Steamworks.NET.txt'].forEach(function (r) {
        const c = cand(r);
        assert.ok(c && c.category === 'BAIXA', r + ' = ' + (c && c.category));
        assert.ok(c.toolNote, r + ' sem toolNote');
        assert.ok(!rep.toSend.some(function (t) { return t.rel === r; }), r + ' no toSend');
      });
    }) && ok;
    ok = check('S2/B5: esforço desconhecido (não conta Wwise; bundle não contável)', function () {
      assert.strictEqual(rep.effort.totalStrings, null, JSON.stringify(rep.effort));
      assert.strictEqual(rep.effort.level, 'Desconhecido até extrair');
      const c = cand('SenLike_Data/StreamingAssets/gamecontroller');
      assert.strictEqual(c.estStrings, null);
      assert.ok(/não contável sem extrair/.test(c.estStringsNote), c.estStringsNote);
    }) && ok;
    ok = check('S3: línguas farejadas da Assembly-CSharp, sem risco sem-pipeline', function () {
      const names = rep.languages.map(function (l) { return l.name; });
      ['fr', 'en', 'pt', 'de', 'es-ES', 'es-419', 'zh-Hans', 'cs'].forEach(function (n) {
        assert.ok(names.indexOf(n) >= 0, n + ' fora de ' + JSON.stringify(names));
      });
      assert.ok(!rep.risks.some(function (r) { return r.type === 'sem-pipeline'; }),
        JSON.stringify(rep.risks.map(function (r) { return r.type; })));
      assert.ok(rep.languageEvidence.some(function (e) { return /Assembly-CSharp/.test(e); }));
    }) && ok;
    ok = check('S5: fontes embutidas declaradas; ícone único não gera texto-em-imagem', function () {
      assert.strictEqual(rep.fonts.length, 0);
      assert.ok(rep.risks.some(function (r) { return r.type === 'fontes-embutidas'; }));
      assert.ok(!rep.risks.some(function (r) { return r.type === 'texto-em-imagem'; }));
    }) && ok;
    ok = check('S6/B2: MonoBleedingEdge é resíduo fora de candidatos/esforço/manifesto', function () {
      assert.strictEqual(scanner.isNonGamePath('MonoBleedingEdge/etc/mono/browscap.ini'), true);
      assert.strictEqual(detectors.isNonGamePath('MonoBleedingEdge/etc/mono/browscap.ini'), true);
      const c = cand('MonoBleedingEdge/etc/mono/browscap.ini');
      assert.strictEqual(c.nonGame, true);
      assert.strictEqual(c.category, 'BAIXA');
      assert.ok(rep.ignored.some(function (i) { return /MonoBleedingEdge/.test(i.rel); }));
      assert.ok(!Object.keys(rep.manifest).some(function (k) { return /MonoBleedingEdge/.test(k); }));
    }) && ok;
    ok = check('S6: generic-text não nasce do resíduo Mono', function () {
      const r = detectors.detect(sen);
      assert.ok(!r.candidates.some(function (c) { return c.id === 'generic-text'; }) ||
        r.winner.id === 'unity', JSON.stringify(r.candidates.map(function (c) { return c.id; })));
      const only = path.join(tmp, 'so-mono');
      write(only, 'MonoBleedingEdge/etc/mono/browscap.ini', 'a=b\nc=d\ne=f\n');
      write(only, 'MonoBleedingEdge/etc/mono/config.xml', '<x/>');
      write(only, 'MonoBleedingEdge/etc/mono/mconfig.xml', '<x/>');
      const r2 = detectors.detect(only);
      assert.ok(!r2.candidates.some(function (c) { return c.id === 'generic-text'; }),
        JSON.stringify(r2.candidates));
    }) && ok;
    ok = check('B7: gameName pelo app.info', function () {
      assert.strictEqual(rep.gameName, 'SenLike Bonito');
      assert.ok(/app\.info/.test(rep.gameNameSource), rep.gameNameSource);
    }) && ok;
    ok = check('B4: findTextLocations lista bundle sem extensão, .assets sem chamar de AssetBundle', function () {
      const locs = gamedetect.findTextLocations(sen, 'Unity');
      const bundles = locs.filter(function (l) { return l.kind === 'bundle'; });
      assert.ok(bundles.some(function (l) { return l.path.endsWith('gamecontroller'); }),
        JSON.stringify(locs));
      const assets = locs.filter(function (l) { return l.kind === 'assets'; });
      assert.ok(assets.length >= 1);
      assets.forEach(function (l) {
        assert.ok(!/^AssetBundle Unity/.test(l.detail), l.detail);
        assert.ok(/serializado/.test(l.detail), l.detail);
      });
    }) && ok;

    /* ---------- Bloodless-like: Addressables + DLLs ---------- */
    console.log('[B1–B7] Jogo sintético tipo Bloodless');
    const blo = path.join(tmp, 'bloodless-like');
    unityBase(blo, 'BloLike');
    // Sem campos de tradução nesta DLL (pipeline é Unity Localization)
    write(blo, 'BloLike_Data/Managed/Assembly-CSharp.dll', Buffer.from('MZ fake game code\0'));
    ['Unity.Localization.dll', 'Unity.Addressables.dll', 'YarnSpinner.Unity.dll']
      .forEach(function (dll) {
        write(blo, 'BloLike_Data/Managed/' + dll, Buffer.from('MZ fake\0'));
      });
    write(blo, 'BloLike_Data/resources.assets', Buffer.from('fake\0'));
    const aa = 'BloLike_Data/StreamingAssets/aa';
    write(blo, aa + '/catalog.json', JSON.stringify({
      m_InternalIds: [
        'localization-string-tables-english(en)_assets_all.bundle',
        'localization-string-tables-portuguese(brazil)(pt-br)_assets_all.bundle',
        'localization-string-tables-japanese(ja)_assets_all.bundle'
      ]
    }));
    write(blo, aa + '/settings.json', '{"m_AddressablesVersion":"1.21.21"}');
    write(blo, aa + '/StandaloneWindows64/localization-string-tables-english(en)_assets_all.bundle', unityFs());
    write(blo, aa + '/StandaloneWindows64/localization-string-tables-portuguese(brazil)(pt-br)_assets_all.bundle', unityFs());
    write(blo, aa + '/StandaloneWindows64/localization-string-tables-japanese(ja)_assets_all.bundle', unityFs());
    write(blo, 'BloLike_Data/StreamingAssets/Version.txt', '0d391e018 (#9773)');
    write(blo, 'MonoBleedingEdge/etc/mono/browscap.ini',
      Array.from({ length: 900 }, function (_, i) { return 'browser' + i + '=x'; }).join('\n'));

    const brep = await scanner.scanGame(blo);
    const bcand = function (rel) {
      return brep.candidates.find(function (c) { return c.rel === rel; });
    };

    ok = check('B1: línguas pelo nome do bundle + catálogo, sem sem-pipeline', function () {
      const names = brep.languages.map(function (l) { return l.name; });
      ['en', 'pt-BR', 'ja'].forEach(function (n) {
        assert.ok(names.indexOf(n) >= 0, n + ' fora de ' + JSON.stringify(names));
      });
      assert.ok(!brep.risks.some(function (r) { return r.type === 'sem-pipeline'; }));
      const pt = brep.languages.find(function (l) { return l.name === 'pt-BR'; });
      assert.ok(/bundle Addressables|catálogo/.test(pt.source), pt.source);
    }) && ok;
    ok = check('B3: catalog/settings/Version não são ALTA', function () {
      [aa + '/catalog.json', aa + '/settings.json',
       'BloLike_Data/StreamingAssets/Version.txt'].forEach(function (r) {
        const c = bcand(r);
        assert.ok(c && c.category === 'BAIXA', r + ' = ' + (c && c.category));
        assert.ok(!brep.toSend.some(function (t) { return t.rel === r; }), r + ' no toSend');
      });
    }) && ok;
    ok = check('B2/B5: esforço desconhecido (browscap fora, bundle comprimido não contável)', function () {
      assert.strictEqual(brep.effort.totalStrings, null, JSON.stringify(brep.effort));
      const b = bcand(aa + '/StandaloneWindows64/localization-string-tables-english(en)_assets_all.bundle');
      assert.strictEqual(b.estStrings, null);
      assert.ok(/não contável sem extrair/.test(b.estStringsNote));
    }) && ok;
    ok = check('B6: DLLs de localização citadas como evidência (scan + rápido)', function () {
      const ev = brep.engine.evidence.join(' | ');
      assert.ok(/Unity\.Localization\.dll/.test(ev), ev);
      assert.ok(/YarnSpinner/.test(ev), ev);
      assert.ok(/Unity\.Addressables\.dll/.test(ev), ev);
      const quick = gamedetect.detectGameEngine(blo);
      assert.ok(/Unity\.Localization\.dll/.test(quick.evidence.join(' | ')),
        quick.evidence.join(' | '));
    }) && ok;
    ok = check('B4: findTextLocations lista bundles e pasta aa/', function () {
      const locs = gamedetect.findTextLocations(blo, 'Unity');
      assert.ok(locs.some(function (l) { return l.kind === 'addressables'; }),
        JSON.stringify(locs.map(function (l) { return l.kind; })));
      assert.strictEqual(locs.filter(function (l) { return l.kind === 'bundle'; }).length, 3);
    }) && ok;
    ok = check('B7: gameName pelo app.info (não pela pasta)', function () {
      assert.strictEqual(brep.gameName, 'BloLike Bonito');
    }) && ok;

    /* ---------- Línguas genéricas + slot vazio + embutida sem nome ---------- */
    console.log('[Línguas] genérico, slot vazio, evidência sem língua nomeada');
    const gen = path.join(tmp, 'linguas-genericas');
    write(gen, 'data/localization/en-US.json', '{"hello":"Hello, traveler."}');
    write(gen, 'data/localization/pt-BR.json', '{}');
    write(gen, 'data/strings_fr.xml', '<strings><s>Olá, viajante.</s></strings>');
    write(gen, 'data/dialogue.de.csv', 'key,text\nhello,Hallo, Reisender.\n');
    const grep2 = await scanner.scanGame(gen);
    ok = check('nomes de arquivo de localização detectados; slot vazio distinguido', function () {
      const byName = {};
      grep2.languages.forEach(function (l) { byName[l.name] = l; });
      assert.ok(byName['en-US'] && !byName['en-US'].empty, JSON.stringify(grep2.languages));
      assert.ok(byName['fr'] && !byName['fr'].empty, JSON.stringify(grep2.languages));
      assert.ok(byName['de'] && !byName['de'].empty, JSON.stringify(grep2.languages));
      assert.ok(byName['pt-BR'] && byName['pt-BR'].empty === true,
        'pt-BR deveria ser slot vazio: ' + JSON.stringify(grep2.languages));
      assert.ok(!grep2.risks.some(function (r) { return r.type === 'sem-pipeline'; }));
    }) && ok;

    const onlyEmpty = path.join(tmp, 'so-slot-vazio');
    write(onlyEmpty, 'localization/pt-BR.json', '{}');
    write(onlyEmpty, 'localization/en.json', '');
    const erep = await scanner.scanGame(onlyEmpty);
    ok = check('só slot vazio: pipeline existe, risco é slot vazio (não sem-pipeline)', function () {
      assert.ok(!erep.risks.some(function (r) { return r.type === 'sem-pipeline'; }),
        JSON.stringify(erep.risks));
      assert.ok(erep.risks.some(function (r) { return r.type === 'lingua-slot-vazio'; }));
      assert.ok(/slot/.test(erep.languagesNote || ''), erep.languagesNote);
    }) && ok;

    const embedded = path.join(tmp, 'embutida-sem-nome');
    unityBase(embedded, 'EmbLike');
    write(embedded, 'EmbLike_Data/Managed/Assembly-CSharp.dll',
      Buffer.from('MZ fake I18nEntry LocalizationManager\0'));
    write(embedded, 'EmbLike_Data/Managed/Unity.Localization.dll', Buffer.from('MZ\0'));
    write(embedded, 'EmbLike_Data/StreamingAssets/cena1', unityFs());
    const mrep = await scanner.scanGame(embedded);
    ok = check('evidência sem língua nomeada: declara embutida, nunca [] + sem-pipeline', function () {
      assert.strictEqual(mrep.languages.length, 0);
      assert.ok(!mrep.risks.some(function (r) { return r.type === 'sem-pipeline'; }),
        JSON.stringify(mrep.risks));
      assert.ok(mrep.risks.some(function (r) { return r.type === 'linguas-embutidas'; }));
      assert.ok(/não detectáveis sem extrair/.test(mrep.languagesNote || ''),
        mrep.languagesNote);
    }) && ok;

    ok = check('textfiles pula MonoBleedingEdge/GeneratedSoundBanks', function () {
      const list = textfiles.listTextFiles(sen);
      const files = list.map(function (f) { return f.file; });
      assert.ok(!files.some(function (f) { return /MonoBleedingEdge|GeneratedSoundBanks/.test(f); }),
        JSON.stringify(files));
    }) && ok;

    ok = check('langFromStringTableName cobre os formatos reais', function () {
      assert.strictEqual(scanner.langFromStringTableName(
        'localization-string-tables-portuguese(brazil)(pt-br)_assets_all.bundle'), 'pt-BR');
      assert.strictEqual(scanner.langFromStringTableName(
        'localization-string-tables-english(en)_assets_all.bundle'), 'en');
      assert.strictEqual(scanner.langFromStringTableName(
        'localization-string-tables-chinese-simplified(zh-hans)_assets_all.bundle'), 'zh-Hans');
      assert.strictEqual(scanner.langFromStringTableName('gamecontroller'), null);
    }) && ok;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(ok ? '\nTODOS OS TESTES v4.0.2 (Unity) PASSARAM' : '\nHOUVE FALHAS');
  process.exit(ok ? 0 : 1);
}

main().catch(function (e) { console.error(e); process.exit(1); });

'use strict';
/* Testes v4.0.1 do scan (itens N3/N4/N5/N7/N8/N9 do dogfooding do
   jogo comercial). Fixtures sintéticas em tmp — nenhum arquivo da demo.
   Uso: node testes/testar-v401-scan.js (sai com código 1 se falhar) */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const scanner = require('../src/scanner');
const scanLegado = require('../src/scan');
const { reportMD, reportHTML } = require('../src/report');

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
function sparse(root, rel, size, head) {
  const full = write(root, rel, head || Buffer.alloc(0));
  fs.truncateSync(full, size);
  return full;
}

async function main() {
  let ok = true;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scanner-v401-'));
  try {
    console.log('[N5/N9] isNonGamePath');
    ok = check('Engine/CrashReportClient/Redist/ocultas/staging são fora do jogo', function () {
      assert.strictEqual(scanner.isNonGamePath('Engine/Programs/CrashReportClient/Content/Paks/CrashReportClient.pak'), true);
      assert.strictEqual(scanner.isNonGamePath('Engine/Extras/Redist/en-us/x.txt'), true);
      assert.strictEqual(scanner.isNonGamePath('Engine/Content/SlateDebug/Fonts/LastResort.ttf'), true);
      assert.strictEqual(scanner.isNonGamePath('.DepotDownloader/staging/Engine/Extras/Redist/en-us/x.txt'), true);
      assert.strictEqual(scanner.isNonGamePath('staging/en/x.txt'), true);
      assert.strictEqual(scanner.isNonGamePath('.git/config'), true);
      assert.strictEqual(scanner.isNonGamePath('node_modules/pacote/index.js'), true);
    }) && ok;
    ok = check('exe/paks do jogo nunca são fora do jogo', function () {
      assert.strictEqual(scanner.isNonGamePath('XYZ/Binaries/Win64/XYZ-Win64-Shipping.exe'), false);
      assert.strictEqual(scanner.isNonGamePath('XYZ/Content/Paks/XYZ-Windows.pak'), false);
      assert.strictEqual(scanner.isNonGamePath('XYZ/Content/Paks/global.utoc'), false);
    }) && ok;

    console.log('[N3/N4/N5/N9] Jogo sintético IoStore com resíduo (sintético)');
    const game = path.join(tmp, 'jogo-iostore');
    const gibberish = Buffer.from('>xÊhAJ\0 1w]p9Q\0 Zz9#kQp\0', 'latin1');
    const pakPath = sparse(game, 'XYZ/Content/Paks/XYZ-Windows.pak', 300 * 1024, gibberish);
    const footer = Buffer.alloc(64); footer.writeUInt32LE(0x5A6F12E1, 8);
    const fd = fs.openSync(pakPath, 'r+');
    fs.writeSync(fd, footer, 0, 64, 300 * 1024 - 64); fs.closeSync(fd);
    sparse(game, 'XYZ/Content/Paks/XYZ-Windows.utoc', 400 * 1024, gibberish);
    sparse(game, 'XYZ/Content/Paks/XYZ-Windows.ucas', 40 * 1024 * 1024, gibberish);
    sparse(game, 'XYZ/Content/Paks/global.utoc', 200 * 1024, gibberish);
    sparse(game, 'XYZ/Content/Paks/global.ucas', 200 * 1024, gibberish);
    write(game, 'XYZ/Binaries/Win64/XYZ-Win64-Shipping.exe', Buffer.alloc(512));
    write(game, 'Engine/Extras/Redist/en-us/redist.txt', 'redistribuível');
    write(game, 'Engine/Content/SlateDebug/Fonts/LastResort.ttf', Buffer.alloc(64));
    write(game, 'Engine/Content/Splash.bmp', Buffer.alloc(64));
    write(game, 'Engine/Programs/CrashReportClient/Content/Paks/CrashReportClient.pak', Buffer.alloc(128));
    write(game, '.DepotDownloader/download.log', 'log nosso');
    fs.mkdirSync(path.join(game, '.DepotDownloader/staging/Engine/Extras/Redist/en-us'), { recursive: true });
    fs.mkdirSync(path.join(game, 'staging/en'), { recursive: true }); // vazia

    const progress = [];
    const rep = await scanner.scanGame(game, {
      onProgress: function (p) { progress.push(p); }
    });

    ok = check('N3: esforço desconhecido até extrair, totalStrings null, sem "rápida"', function () {
      assert.strictEqual(rep.effort.level, 'Desconhecido até extrair');
      assert.strictEqual(rep.effort.totalStrings, null);
      assert.ok(!/rápida/.test(rep.effort.note), rep.effort.note);
    }) && ok;
    ok = check('N3: amostras gibberish fora dos candidatos e do relatório', function () {
      rep.candidates.forEach(function (c) {
        c.samples.forEach(function (s) {
          assert.ok(scanner.isReadableSample(s), c.rel + ': ' + JSON.stringify(s));
        });
      });
      const md = reportMD(rep), html = reportHTML(rep);
      assert.ok(md.indexOf('>xÊhAJ') === -1 && html.indexOf('1w]p9Q') === -1);
      assert.ok(md.indexOf('Textos estimados: desconhecido até extrair') >= 0, md);
      assert.ok(html.indexOf('desconhecido até extrair') >= 0);
    }) && ok;
    ok = check('N4: toSend = trio IoStore + global nomeado', function () {
      const rels = rep.toSend.map(function (t) { return t.rel; });
      ['XYZ/Content/Paks/XYZ-Windows.pak', 'XYZ/Content/Paks/XYZ-Windows.utoc',
       'XYZ/Content/Paks/XYZ-Windows.ucas', 'XYZ/Content/Paks/global.utoc',
       'XYZ/Content/Paks/global.ucas'].forEach(function (r) {
        assert.ok(rels.indexOf(r) >= 0, r + ' fora de ' + JSON.stringify(rels));
      });
      const global = rep.toSend.find(function (t) { return t.rel.endsWith('global.utoc'); });
      assert.ok(/global acompanha/.test(global.why), global.why);
      assert.ok(!rels.some(function (r) { return /CrashReportClient|Engine\//.test(r); }));
    }) && ok;
    ok = check('N4: ferramentas Zen com unrealrezen/retoc/fmodel, sem promessa .locres', function () {
      const ids = rep.tools.map(function (t) { return t.id; });
      assert.ok(ids.indexOf('unrealrezen') >= 0, JSON.stringify(ids));
      assert.ok(ids.indexOf('retoc') >= 0, JSON.stringify(ids));
      assert.ok(ids.indexOf('fmodel') >= 0, JSON.stringify(ids));
      rep.tools.forEach(function (t) {
        assert.ok(!/reconvert/i.test(t.why), t.name + ': ' + t.why);
      });
      const ue = rep.tools.find(function (t) { return t.id === 'ueextractor'; });
      assert.ok(ue && /não é automatizada/.test(ue.why), ue && ue.why);
    }) && ok;
    ok = check('N4: .pak clássico recomenda repak/retoc', function () {
      const ids = scanner.recommendedTools('Unreal Engine', '.pak clássico (legado)')
        .map(function (t) { return t.id; });
      assert.ok(ids.indexOf('repak') >= 0 && ids.indexOf('retoc') >= 0, JSON.stringify(ids));
    }) && ok;
    ok = check('N5: línguas falsas fora e risco sem-pipeline aparece', function () {
      assert.strictEqual(rep.languages.length, 0, JSON.stringify(rep.languages));
      assert.ok(rep.risks.some(function (r) { return r.type === 'sem-pipeline'; }),
        JSON.stringify(rep.risks.map(function (r) { return r.type; })));
      assert.ok(!rep.risks.some(function (r) { return r.type === 'fonte'; }), 'fonte da Engine virou risco');
      assert.ok(!rep.risks.some(function (r) { return r.type === 'texto-em-imagem'; }), 'textura da Engine virou risco');
      assert.strictEqual(rep.fonts.length, 0);
      assert.strictEqual(rep.textures.length, 0);
    }) && ok;
    ok = check('N5/N9: contagem e manifesto só do jogo, exclusões declaradas', function () {
      assert.strictEqual(rep.stats.totalFiles, 6, JSON.stringify(rep.stats));
      assert.ok(rep.stats.totalFilesAll > 6);
      assert.strictEqual(rep.stats.excludedFiles, rep.ignored.length);
      assert.ok(rep.manifestExcluded.count > 0);
      Object.keys(rep.manifest).forEach(function (k) {
        assert.ok(!scanner.isNonGamePath(k), k + ' no manifesto');
      });
      assert.strictEqual(Object.keys(rep.manifest).length, rep.stats.totalFiles);
      const md = reportMD(rep);
      assert.ok(/excluído\(s\) do hash/.test(md), md);
    }) && ok;
    ok = check('N9: progresso intra-arquivo no hash do arquivo grande', function () {
      const intra = progress.filter(function (p) { return p.intraFile; });
      assert.ok(intra.length >= 1, 'sem progresso intra-arquivo');
      assert.ok(intra[0].fileBytesRead > 0 && intra[0].fileSize >= intra[0].fileBytesRead);
    }) && ok;
    ok = check('versão do relatório = versão do scanner; confiança real exibida', function () {
      assert.ok(rep.version, 'report.version ausente');
      assert.strictEqual(rep.version, scanner.VERSION);
      const md = reportMD(rep);
      assert.ok(md.indexOf('**Scanner:** v' + scanner.VERSION) >= 0);
      if (rep.engine.confidenceLevel) {
        assert.ok(md.indexOf('Confiança: ' + rep.engine.confidenceLevel) >= 0, md);
      }
    }) && ok;
    ok = check('N7: proteção aberta não vira aviso nem JSON no relatório', function () {
      assert.strictEqual(rep.engine.protection.level, 'aberto');
      const md = reportMD(rep), html = reportHTML(rep);
      assert.ok(md.indexOf('- Proteção:') === -1);
      assert.ok(html.indexOf('⚠ Proteção:') === -1);
      assert.ok(html.indexOf('{"level"') === -1 && md.indexOf('{"level"') === -1);
    }) && ok;
    ok = check('N7: app.js lê confidenceLevel, sem JSON de proteção, certeza+100 não confirma', function () {
      const app = fs.readFileSync(path.join(__dirname, '../src/page/app.js'), 'utf8');
      assert.ok(app.indexOf('det.confidenceLevel || eng.confidenceLevel') >= 0);
      assert.ok(app.indexOf('JSON.stringify(protection)') === -1);
      assert.ok(/certeza' && score != null && score >= 100/.test(app));
      assert.ok(app.indexOf("pLevel !== 'aberto'") >= 0);
    }) && ok;

    console.log('[N5] Língua real conta; diretório vazio não');
    const langGame = path.join(tmp, 'jogo-lingua');
    write(langGame, 'Game/Content/Localization/pt-BR/Game.locres',
      Buffer.concat([Buffer.from([0x0E]), Buffer.from('Olá, viajante. Bem-vindo à cidade.\0')]));
    fs.mkdirSync(path.join(langGame, 'Game/Content/Localization/en'), { recursive: true });
    const langRep = await scanner.scanGame(langGame);
    ok = check('só pt-BR (com arquivo) entra; en vazio fica fora', function () {
      const names = langRep.languages.map(function (l) { return l.name; });
      assert.deepStrictEqual(names, ['pt-BR'], JSON.stringify(langRep.languages));
    }) && ok;

    console.log('[N3] Texto solto contável continua estimável');
    const loose = path.join(tmp, 'jogo-solto');
    write(loose, 'data/dialogues.json', JSON.stringify({
      a: 'Hello, traveler, welcome home.', b: 'The city remembers you.'
    }, null, 2));
    const looseRep = await scanner.scanGame(loose);
    ok = check('totalStrings numérico com texto solto', function () {
      assert.strictEqual(typeof looseRep.effort.totalStrings, 'number');
      assert.ok(looseRep.effort.totalStrings > 0);
    }) && ok;

    console.log('[N9] Pasta vazia e pasta só de resíduo: retorno honesto');
    const emptyDir = path.join(tmp, 'vazia');
    fs.mkdirSync(emptyDir, { recursive: true });
    const emptyRep = await scanner.scanGame(emptyDir);
    ok = check('pasta vazia não lança exceção feia', function () {
      assert.strictEqual(emptyRep.empty, true);
      assert.strictEqual(emptyRep.stats.totalFiles, 0);
      assert.strictEqual(emptyRep.effort.totalStrings, null);
      assert.ok(emptyRep.risks.some(function (r) { return r.type === 'pasta-vazia'; }));
      assert.ok(emptyRep.version);
    }) && ok;
    const residue = path.join(tmp, 'so-residuo');
    write(residue, 'Engine/Extras/Redist/en-us/redist.txt', 'x');
    const residueRep = await scanner.scanGame(residue);
    ok = check('só resíduo: zero arquivos do jogo, declarado', function () {
      assert.strictEqual(residueRep.stats.totalFiles, 0);
      assert.strictEqual(residueRep.languages.length, 0);
      assert.ok(residueRep.manifestExcluded.count >= 1);
    }) && ok;

    console.log('[N8] scan.js aposentado = re-export do núcleo v4');
    ok = check('require(scan) === require(scanner), sem veredito legado', function () {
      assert.strictEqual(scanLegado, scanner);
      assert.strictEqual(scanLegado.scanGame, scanner.scanGame);
      assert.strictEqual(typeof scanLegado.isNonGamePath, 'function');
    }) && ok;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  console.log(ok ? '\nTODOS OS TESTES v4.0.1 PASSARAM' : '\nHOUVE FALHAS');
  process.exit(ok ? 0 : 1);
}

main().catch(function (e) { console.error(e); process.exit(1); });

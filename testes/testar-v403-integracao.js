'use strict';
/* Testes v4.0.3 — integração Dome Keeper D1–D11 (Alice Perrin,
   coordenação Engenharia; frentes Manon Laurent/Juliette Roux).
   Fixtures sintéticas tipo Dome Keeper: nenhum arquivo de jogo real.
   Uso: node testes/testar-v403-integracao.js */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const scanner = require('../src/scanner');
const report = require('../src/report');
const glossary = require('../src/glossary');

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + ' — ' + e.message); }
}
async function checkAsync(name, fn) {
  try { await fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + ' — ' + e.message); }
}

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'v403-int-'));
function w(rel, content) {
  const p = path.join(TMP, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}

/* Monta .pck GDPC formato 2 sintético: cabeçalho 96B + count +
   diretório + dados em file_base. entries: [{path, data, flags}] */
function buildPck(entries, opts) {
  opts = opts || {};
  const dirParts = [];
  let dirSize = 4;
  const prepared = entries.map(function (e) {
    const pathBuf = Buffer.from(e.path, 'utf8');
    const padded = Math.ceil(pathBuf.length / 4) * 4;
    dirSize += 4 + padded + 8 + 8 + 16 + 4;
    return { path: e.path, data: Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data || '')),
      flags: e.flags || 0, pathBuf: pathBuf, padded: padded };
  });
  const fileBase = 96 + dirSize;
  const head = Buffer.alloc(96);
  head.write('GDPC', 0, 'latin1');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(4, 8); head.writeUInt32LE(2, 12); head.writeUInt32LE(2, 16);
  head.writeUInt32LE(opts.packFlags || 0, 20);
  head.writeBigUInt64LE(BigInt(fileBase), 24);
  const count = Buffer.alloc(4);
  count.writeUInt32LE(prepared.length, 0);
  dirParts.push(count);
  let offset = 0;
  const dataParts = [];
  for (const e of prepared) {
    const rec = Buffer.alloc(4 + e.padded + 8 + 8 + 16 + 4);
    rec.writeUInt32LE(e.padded, 0);
    e.pathBuf.copy(rec, 4);
    rec.writeBigUInt64LE(BigInt(offset), 4 + e.padded);
    rec.writeBigUInt64LE(BigInt(e.data.length), 4 + e.padded + 8);
    rec.writeUInt32LE(e.flags, 4 + e.padded + 8 + 8 + 16);
    dirParts.push(rec);
    dataParts.push(e.data);
    offset += e.data.length;
  }
  return Buffer.concat([head].concat(dirParts, dataParts));
}

function domeLikeGame() {
  const locales = ['en_US', 'pt_BR', 'pt_PT', 'es_ES', 'es_AR', 'zh_CN',
    'zh_TW', 'el_GR', 'hr_HR'];
  const registered = locales.filter(function (l) {
    return l !== 'el_GR' && l !== 'hr_HR';
  });
  const csv = ['keys,en,description',
    'title.play,Play,',
    'assignment.one,Assignment one,',
    'demo.end,Demo end,',
    'options.video,Video,'].join('\n') + '\n';
  const entries = [
    { path: 'systems/localization/localization.csv', data: csv },
    { path: 'systems/localization/translations/completion_rates.json',
      data: JSON.stringify({ en_US: 1, pt_PT: 99, pt_BR: 100 }) },
    { path: 'project.binary',
      data: Buffer.concat([Buffer.from([0, 1, 2, 3]),
        Buffer.from(registered.map(function (l) {
          return 'res://systems/localization/translations/localization_' +
            l + '.' + l + '.translation';
        }).join('\x00'))]) },
    { path: 'scripts/main.gd', data: 'extends Node\n' },
    { path: 'scripts/ui.gd', data: 'extends Control\n' },
    { path: 'fonts/main.fontdata', data: Buffer.alloc(64, 7) },
    { path: 'fonts/cjk.fontdata', data: Buffer.alloc(64, 9) },
    { path: 'addons/gif/gif.gdextension', data: '[configuration]\n' }
  ];
  locales.forEach(function (l) {
    entries.push({
      path: 'systems/localization/translations/localization_' + l + '.' + l + '.translation',
      data: Buffer.from('RSRC-fake-' + l)
    });
  });
  const dir = 'jogo-godot';
  w(dir + '/jogo.pck', buildPck(entries));
  w(dir + '/jogo.exe', Buffer.concat([Buffer.from('MZ'),
    Buffer.alloc(128), Buffer.from('4.2.2.stable.custom_build GodotSteam')]));
  w(dir + '/steam_api64.dll', Buffer.from('MZfake'));
  w(dir + '/fastlzwcompressor.windows.template_release.x86_64.dll', Buffer.from('MZfake'));
  return path.join(TMP, dir);
}

(async function main() {
  console.log('[v4.0.3 integração — Dome Keeper D1–D11]');
  const game = domeLikeGame();
  const r = await scanner.scanGame(game, {});

  check('D1: versão 4.1.0 e Godot detectado', function () {
    assert.strictEqual(r.version, '4.1.0');
    assert.strictEqual(scanner.VERSION, '4.1.0');
    assert.strictEqual(r.engine.name, 'Godot');
  });
  check('D1: línguas do índice .pck, pt-BR ≠ pt-PT, nunca [] + sem-pipeline', function () {
    const codes = r.languages.map(function (l) { return l.code; });
    assert.ok(codes.indexOf('pt-BR') !== -1, codes.join(','));
    assert.ok(codes.indexOf('pt-PT') !== -1, codes.join(','));
    assert.ok(codes.indexOf('en-US') !== -1, codes.join(','));
    assert.ok(!r.risks.some(function (x) { return x.type === 'sem-pipeline'; }),
      JSON.stringify(r.risks));
  });
  check('D1: registrada × morta (el_GR/hr_HR fora do registro)', function () {
    const el = r.languages.find(function (l) { return l.code === 'el-GR'; });
    const pt = r.languages.find(function (l) { return l.code === 'pt-BR'; });
    assert.ok(el && el.status === 'morta', JSON.stringify(el));
    assert.ok(pt && pt.status === 'registrada', JSON.stringify(pt));
    assert.ok(r.godot.pcks[0].deadLocales.join(',').indexOf('el_GR') !== -1);
  });
  check('D1: fontes .fontdata internas no inventário', function () {
    assert.ok(r.fonts.some(function (f) { return /fontdata/.test(f.rel); }),
      JSON.stringify(r.fonts));
  });
  check('D4+D2: .pck GDPC é ALTA e sem amostra binária como texto', function () {
    const pck = r.candidates.find(function (c) { return c.rel === 'jogo.pck'; });
    assert.strictEqual(pck.category, 'ALTA');
    assert.deepStrictEqual(pck.samples, []);
    assert.ok(/não exibida como texto/.test(pck.samplesNote || ''));
    assert.strictEqual(pck.estStrings, 4, 'chaves do CSV-fonte contadas');
  });
  check('D3: ferramenta Godot aponta GDRETools oficial', function () {
    const tool = r.tools.find(function (t) { return /gdsdecomp|GDRE/i.test(t.name); });
    assert.ok(tool && /GDRETools\/gdsdecomp/.test(tool.url), JSON.stringify(r.tools));
    assert.ok(!r.tools.some(function (t) { return /bruvzg/.test(t.url || ''); }));
  });
  check('D5: build customizada/GDExtension é nota, não risco', function () {
    assert.ok((r.compatibilityNotes || []).some(function (n) {
      return /customizada|GDExtension/i.test(n);
    }), JSON.stringify(r.compatibilityNotes));
    assert.ok(!r.risks.some(function (x) { return /custom|gdextension/i.test(x.type); }));
  });
  check('D6: completion declarado no .pck não é aceito sem confronto', function () {
    assert.ok(r.declaredCompletion && r.declaredCompletion.confrontable === false);
    assert.ok(r.risks.some(function (x) {
      return x.type === 'completion-declarado-nao-confrontavel';
    }), JSON.stringify(r.risks));
  });
  check('D1: envio traz o .pck com motivo Godot', function () {
    const send = r.toSend.find(function (t) { return t.rel === 'jogo.pck'; });
    assert.ok(send && /Godot/.test(send.why), JSON.stringify(r.toSend));
  });
  check('relatório MD/HTML: línguas com status, sem gibberish', function () {
    const md = report.reportMD(r);
    const html = report.reportHTML(r);
    assert.ok(md.indexOf('pt-BR') !== -1 && md.indexOf('morta') !== -1, md.slice(0, 800));
    assert.ok(html.indexOf('pt-PT') !== -1);
    assert.ok(md.indexOf('Æøli') === -1 && html.indexOf('úzTñ') === -1);
  });

  /* Diretório cifrado: línguas desconhecidas, não sem-pipeline. */
  const encDir = 'jogo-godot-cifrado';
  w(encDir + '/jogo.pck', buildPck(
    [{ path: 'a.gd', data: 'x' }], { packFlags: 1 }));
  w(encDir + '/jogo.exe', Buffer.from('MZfake'));
  const rEnc = await scanner.scanGame(path.join(TMP, encDir), {});
  check('D1: diretório cifrado declara desconhecido, não sem-pipeline', function () {
    assert.ok(!rEnc.risks.some(function (x) { return x.type === 'sem-pipeline'; }),
      JSON.stringify(rEnc.risks));
    assert.ok(rEnc.languageEvidence.some(function (e) { return /cifrado/.test(e); }),
      JSON.stringify(rEnc.languageEvidence));
  });

  /* Tabela solta multilíngue: D6–D11 ligados no scan. */
  const csvDir = 'jogo-csv';
  w(csvDir + '/localization.csv', [
    'keys,en,pt_BR,pt_PT',
    'title.play,Play,Jogar,Jogar',
    'assignment.one,Assignment one,Atribuição um,Assignment one',
    'assignment.two,Assignment two,Atribuição dois,Assignment two',
    'options.fuel,"Press | to add {cycles}","Pressione | para adicionar {cycles}","Pressione para adicionar {ciclos}"',
    'options.key,This action …,Esta ação …,esta ação â€¦',
    'level.only,Only in English,Somente em português'
  ].join('\n') + '\n');
  w(csvDir + '/completion_rates.json',
    JSON.stringify({ en_US: 1, pt_PT: 99, pt_BR: 100 }));
  w(csvDir + '/jogo.exe', Buffer.from('MZfake'));
  const rCsv = await scanner.scanGame(path.join(TMP, csvDir), {});
  check('D6: declarado × medido divergente vira risco nomeado', function () {
    assert.ok(rCsv.languageAudit && rCsv.languageAudit.tables.length === 1,
      JSON.stringify(rCsv.languageAudit));
    assert.ok(rCsv.risks.some(function (x) {
      return x.type === 'completion-declarado-divergente';
    }), JSON.stringify(rCsv.risks));
  });
  check('D11+D9: ausente ≠ idêntica e irmãs na auditoria do scan', function () {
    const audit = rCsv.languageAudit.tables[0].audit;
    const ptPt = audit.perLanguage.find(function (l) { return l.code === 'pt-PT'; });
    assert.ok(ptPt.absent >= 1 && ptPt.identical >= 2, JSON.stringify(ptPt));
    assert.ok(audit.siblings.some(function (x) {
      return (x.a === 'pt-BR' && x.b === 'pt-PT') ||
        (x.a === 'pt-PT' && x.b === 'pt-BR');
    }), JSON.stringify(audit.siblings));
  });
  check('D8+D10: placeholder e mojibake viram risco no scan', function () {
    assert.ok(rCsv.risks.some(function (x) { return x.type === 'placeholder-divergente'; }),
      JSON.stringify(rCsv.risks));
    assert.ok(rCsv.risks.some(function (x) { return x.type === 'mojibake'; }),
      JSON.stringify(rCsv.risks));
  });

  /* Checagem de tradução: D8 classificado + D10. */
  const trad = w('traducao.csv', [
    'key,source,Translation',
    'a,"Add {cycles} | now","Adicionar {ciclos} agora"',
    'b,This action …,esta ação â€¦',
    'c,"Hello {name}","Olá {name}"'
  ].join('\n') + '\n');
  const checkRes = glossary.checkTranslation({ csvPath: trad });
  check('D8/D10: checagem classifica placeholder e flagra mojibake', function () {
    assert.strictEqual(checkRes.ok, true);
    const ph = checkRes.issues.find(function (i) { return i.type === 'placeholder'; });
    const mo = checkRes.issues.find(function (i) { return i.type === 'mojibake'; });
    assert.ok(ph && ph.count === 1, JSON.stringify(checkRes.issues));
    assert.ok(mo && mo.count === 1, JSON.stringify(checkRes.issues));
  });

  console.log('\n' + passed + '/' + (passed + failed) + ' testes PASS');
  if (failed) { console.log('HOUVE FALHAS'); process.exit(1); }
  console.log('TODOS OS TESTES v4.0.3 (integração) PASSARAM');
})().catch(function (e) {
  console.error(e && e.stack || e);
  process.exit(1);
});

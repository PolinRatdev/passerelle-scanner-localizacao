'use strict';
/* Testes v4.1.0 — integração Halls of Torment H1–H12 (Manon Colin,
   coordenação Engenharia; frentes Lucie David/Estelle Masson).
   Fixture sintética tipo Halls: nenhum arquivo/texto de jogo real.
   Uso: node testes/testar-v404-integracao.js */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const scanner = require('../src/scanner');
const report = require('../src/report');

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { failed++; console.log('  FAIL ' + name + ' — ' + e.message); }
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'v404-int-'));
function w(rel, content) {
  const p = path.join(TMP, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
  return p;
}
function buildPck(entries) {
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
  head.writeUInt32LE(4, 8); head.writeUInt32LE(3, 12); head.writeUInt32LE(1, 16);
  head.writeUInt32LE(0, 20);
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
function po(locale, pairs) {
  let out = 'msgid ""\nmsgstr "Language: ' + locale + '\\n"\n\n';
  pairs.forEach(function (pair) {
    out += 'msgid ' + JSON.stringify(pair[0]) + '\n' +
      'msgstr ' + JSON.stringify(pair[1]) + '\n\n';
  });
  return out;
}
const KEYS = [
  'Play', 'Retrieve the relic {old}', 'Damage %0.2f per second',
  'Defeat the guardian', 'Fullscreen', 'Old fossil key'
];
function pairs(map) {
  return KEYS.filter(function (k) { return map[k] !== undefined; })
    .map(function (k) { return [k, map[k]]; });
}
function hallsLikeGame() {
  const locales = ['en_US', 'pt_BR', 'pt_PT', 'cz', 'es_XL', 'hu'];
  const entries = [
    { path: 'project.binary', data: Buffer.concat([Buffer.from([0, 1, 2]),
      Buffer.from(locales.map(function (l) {
        return 'res://translation/' + l + '.po';
      }).join('\x00'))]) },
    { path: 'translation/en_US.po', data: po('en_US', pairs({
      'Play': 'Play', 'Retrieve the relic {old}': 'Send up the relic {new}',
      'Damage %0.2f per second': 'Damage %0.2f per second',
      'Defeat the guardian': 'Defeat the guardian', 'Fullscreen': 'Fullscreen'
    })) },
    { path: 'translation/pt_BR.po', data: po('pt_BR', pairs({
      'Play': 'Jogar', 'Retrieve the relic {old}': 'Envie a relíquia {new} para a superfície',
      'Damage %0.2f per second': 'Dano %0.2f por segundo',
      'Defeat the guardian': 'Você te moves contra o guardião.',
      'Fullscreen': 'Tela cheia'
    })) },
    { path: 'translation/pt_PT.po', data: po('pt_PT', pairs({
      'Play': 'Jogar', 'Retrieve the relic {old}': 'Envia a relíquia {new} para a superfície',
      'Damage %0.2f per second': 'Dano %0,2f por segundo',
      'Defeat the guardian': 'Derrota o guardião', 'Fullscreen': 'Ecrã inteiro'
    })) },
    { path: 'translation/cz.po', data: po('cz', pairs({
      'Play': 'Hrát', 'Retrieve the relic {old}': 'Pošli relikvii {new} nahoru',
      'Damage %0.2f per second': 'Poškození %0.2f za sekundu',
      'Defeat the guardian': 'Poraz strážce', 'Fullscreen': 'Celá obrazovka'
    })) },
    { path: 'translation/es_XL.po', data: po('es_XL', pairs({
      'Play': 'Jugar', 'Retrieve the relic {old}': 'Recuperar la reliquia {new}',
      'Damage %0.2f per second': 'Daño %0.2f por segundo',
      'Defeat the guardian': 'Derrota al guardián', 'Fullscreen': 'Pantalla completa'
    })) },
    { path: 'translation/hu.po', data: po('hu', pairs({
      'Play': '####', 'Retrieve the relic {old}': '######## ### ####### {new}',
      'Damage %0.2f per second': '##### %0.2f ### #######',
      'Defeat the guardian': '###### ### ########', 'Fullscreen': '##########',
      'Old fossil key': '### ###### ###'
    })) },
    { path: 'edited_english.po', data: po('en_US', [['Play', 'Play now']]) },
    { path: 'scripts/main.gdc', data: Buffer.from('GDSC-fake') },
    { path: 'scripts/ui.gdc', data: Buffer.from('GDSC-fake2') },
    { path: 'fonts/principal.ttf.import', data: '[remap]\nimporter="font_data_dynamic"\n' },
    { path: '.godot/imported/principal.ttf-0123456789abcdef0123456789abcdef.res',
      data: Buffer.alloc(64, 7) },
    { path: 'ui/CreditsMenu.tscn', data: '[node name="Credits"]\n' +
      'text = "Localization credits: en_US pt_BR pt_PT cz es_XL translation team"\n' }
  ];
  const dir = 'jogo-halls';
  w(dir + '/jogo.pck', buildPck(entries));
  w(dir + '/jogo.exe', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(128),
    Buffer.from('4.3.1.rc.custom_build GodotSteam')]));
  w(dir + '/steam_api64.dll', Buffer.from('MZfake'));
  return path.join(TMP, dir);
}

(async function main() {
  console.log('[v4.1.0 integração — Halls of Torment H1–H12]');
  const r = await scanner.scanGame(hallsLikeGame(), {
    semanticDiscriminants: [{
      id: 'poco', keys: ['Retrieve the relic {old}'],
      old: ['recuperar'], new: ['superfície', 'nahoru']
    }]
  });
  const codes = r.languages.map(function (l) { return l.code; });
  const pck = r.godot.pcks[0];
  const audit = r.languageAudit && r.languageAudit.tables
    .find(function (t) { return t.kind === 'gettext'; }).audit;

  check('versão 4.1.0 e Godot detectado', function () {
    assert.strictEqual(r.version, '4.1.0');
    assert.strictEqual(scanner.VERSION, '4.1.0');
    assert.strictEqual(r.engine.name, 'Godot');
  });
  check('H1: .po vira língua — pt-BR≠pt-PT, cz/es_XL sem inventar, nunca []', function () {
    ['pt-BR', 'pt-PT', 'cz', 'es-XL', 'hu', 'en-US'].forEach(function (c) {
      assert.ok(codes.indexOf(c) !== -1, c + ' em ' + codes.join(','));
    });
    assert.ok(codes.indexOf('cs') === -1);
    assert.ok(!r.risks.some(function (x) {
      return x.type === 'sem-pipeline' || x.type === 'linguas-embutidas';
    }), JSON.stringify(r.risks));
    assert.strictEqual(pck.counts.po, 7);
  });
  check('H2: registro .po confronta — 6 registradas, edited_english morto', function () {
    assert.strictEqual(pck.registeredCount, 6);
    assert.strictEqual(pck.registryRead, true);
    assert.ok(pck.deadFiles.indexOf('edited_english.po') !== -1,
      JSON.stringify(pck.deadFiles));
    const pt = r.languages.find(function (l) { return l.code === 'pt-BR'; });
    assert.strictEqual(pt.status, 'registrada');
  });
  check('H3: compatibilidade fora da evidência de língua', function () {
    assert.ok((r.compatibilityNotes || []).some(function (n) {
      return /customizada/i.test(n);
    }), JSON.stringify(r.compatibilityNotes));
    assert.ok(!r.languageEvidence.some(function (e) {
      return /customizada|GDExtension/i.test(e);
    }), JSON.stringify(r.languageEvidence));
    assert.ok(!/customizada/i.test(r.languagesNote || ''));
  });
  check('H4: esforço exato do conjunto atual .po (fóssil hu fora)', function () {
    assert.strictEqual(pck.sourceKeys, 5, JSON.stringify(pck.gettext));
    assert.strictEqual(r.effort.totalStrings, 5, JSON.stringify(r.effort));
    const cand = r.candidates.find(function (c) { return c.rel === 'jogo.pck'; });
    assert.strictEqual(cand.estStrings, 5);
    assert.ok(/\.po/.test(cand.estStringsNote || ''));
  });
  check('H5/H6: .gdc contado e fonte .res no inventário', function () {
    assert.strictEqual(pck.counts.gdc, 2);
    assert.strictEqual(pck.counts.gd, 0);
    assert.ok(r.fonts.some(function (f) { return /\.res$/.test(f.rel); }),
      JSON.stringify(r.fonts));
    assert.ok(pck.fontDetails.some(function (f) { return f.kind === 'res'; }));
  });
  check('H7: hu mascarado é quarto estado + risco nomeado', function () {
    const hu = audit.perLanguage.find(function (l) { return l.code === 'hu'; });
    assert.strictEqual(hu.masked, 5, JSON.stringify(hu));
    assert.strictEqual(hu.realCoveragePct, 0);
    assert.ok(r.risks.some(function (x) {
      return x.type === 'pseudo-localizacao-mascarada';
    }), JSON.stringify(r.risks));
  });
  check('H8: fonte dupla infere base editada pelos placeholders', function () {
    assert.ok(audit.dualSource, 'dualSource presente');
    assert.strictEqual(audit.dualSource.inference.baseEntregue, 'editado',
      JSON.stringify(audit.dualSource.inference));
  });
  check('H9: camada semântica nomeia es-XL antiga por discriminante', function () {
    assert.strictEqual(audit.semanticLayer.layerAsserted, true);
    const es = audit.semanticLayer.perLanguage
      .find(function (l) { return l.code === 'es-XL'; });
    assert.strictEqual(es.layer, 'antiga', JSON.stringify(es));
    assert.ok(r.risks.some(function (x) {
      return x.type === 'camada-semantica-datada';
    }), JSON.stringify(r.risks));
  });
  check('H10: printf alterado do pt-PT vira risco próprio', function () {
    assert.ok(audit.placeholders.some(function (x) {
      return x.kind === 'printf-alterado' && x.code === 'pt-PT';
    }), JSON.stringify(audit.placeholders));
    assert.ok(r.risks.some(function (x) { return x.type === 'printf-alterado'; }),
      JSON.stringify(r.risks));
  });
  check('H11: hu registrada sem crédito é sinal nomeado', function () {
    assert.strictEqual(audit.creditRegime.confrontable, true,
      JSON.stringify(audit.creditRegime));
    const hu = audit.creditRegime.perLanguage
      .find(function (l) { return l.code === 'hu'; });
    assert.strictEqual(hu.signal, 'registrada-sem-crédito');
    assert.ok(r.risks.some(function (x) {
      return x.type === 'lingua-registrada-sem-credito';
    }), JSON.stringify(r.risks));
  });
  check('H12: mistura você×tu do pt-BR pelo paradigma', function () {
    const pt = audit.portugueseRegister
      .find(function (l) { return l.code === 'pt-BR'; });
    assert.ok(pt && pt.mixedCount >= 1, JSON.stringify(pt));
    assert.ok(r.risks.some(function (x) {
      return x.type === 'registro-misturado';
    }), JSON.stringify(r.risks));
  });
  check('relatório MD/HTML: máscara, fonte dupla e compatibilidade no lugar certo', function () {
    const md = report.reportMD(r);
    const html = report.reportHTML(r);
    assert.ok(md.indexOf('mascarada') !== -1, md.slice(0, 1200));
    assert.ok(md.indexOf('Fonte dupla gettext') !== -1);
    assert.ok(md.indexOf('Compatibilidade:') !== -1);
    assert.ok(html.indexOf('pt-PT') !== -1);
    assert.ok(md.indexOf('**Scanner:** v4.1.0') !== -1);
  });
  check('envio traz o .pck inteiro', function () {
    const send = r.toSend.find(function (t) { return t.rel === 'jogo.pck'; });
    assert.ok(send && /Godot/.test(send.why), JSON.stringify(r.toSend));
  });

  console.log('\n' + passed + '/' + (passed + failed) + ' testes PASS');
  if (failed) { console.log('HOUVE FALHAS'); process.exit(1); }
  console.log('TODOS OS TESTES v4.1.0 (integração) PASSARAM');
})().catch(function (e) {
  console.error(e && e.stack || e);
  process.exit(1);
});

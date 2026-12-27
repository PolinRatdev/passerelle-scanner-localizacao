'use strict';
/* Testes v4.0.2 — integração (Simone Vidal, coordenação Engenharia):
   scanGame ligando csvlangs/pakindex: línguas do cabeçalho do CSV
   (preenchidas × slot PT-BR vazio, sem risco sem-pipeline), esforço
   exato sem duplicata DT/entrega, conjunto legado no envio
   (pak+.sig+.script+DT), _CommonRedist/CEF fora do jogo.
   Fixture sintética tipo Wanderstop — nenhum arquivo de jogo. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const scanner = require('../src/scanner');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v402-integracao-'));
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
}

(async function () {
  const root = path.join(tmp, 'jogo');
  const rows = ['Key,English,French,Portuguese_Brazil,Description'];
  for (let i = 1; i <= 10; i++) {
    rows.push('linha' + i + ',"Hello there, traveler","Bonjour, voyageur",,"contexto da piada"');
  }
  w('jogo/TheClearing/Content/Dialogue/Boro.csv', rows.join('\n'));
  w('jogo/TheClearing/Content/Dialogue/Boro.script', '{"chunks":[]}');
  w('jogo/TheClearing/Content/Dialogue/DT_Boro.uasset', Buffer.alloc(2048, 0x44));
  w('jogo/TheClearing/Content/Dialogue/Boro_Loc_French.csv',
    'Key,SourceString\nlinha1,Bonjour\n');
  // pak dummy com magia de rodapé (índice ilegível de propósito:
  // proteção não pode virar "aberto" por falha de parser)
  const pak = Buffer.alloc(1024, 0x45);
  pak.writeUInt32LE(0x5A6F12E1, 1024 - 221 + 17);
  pak.writeUInt32LE(11, 1024 - 221 + 21);
  w('jogo/TheClearing/Content/Paks/TheClearing-Windows.pak', pak);
  w('jogo/TheClearing/Content/Paks/TheClearing-Windows.sig', Buffer.alloc(512, 0x46));
  w('jogo/_CommonRedist/vcredist/vc_redist.x64.exe', Buffer.alloc(4096, 0x47));
  w('jogo/Engine/Binaries/ThirdParty/CEF3/Win64/locales/pt-BR.pak', Buffer.alloc(2048, 0x48));
  w('jogo/TheClearing.exe', Buffer.alloc(8192, 0x49));

  const r = await scanner.scanGame(root, {});

  check('versão atual 4.1.0 (teste nasceu na v4.0.2)', function () {
    assert.strictEqual(r.version, '4.1.0');
    assert.strictEqual(scanner.VERSION, '4.1.0');
  });
  check('W2: línguas do CSV no relatório, slot PT-BR vazio declarado', function () {
    const codes = r.languages.map(function (l) { return l.code; });
    assert.ok(codes.indexOf('en') !== -1 && codes.indexOf('fr') !== -1, codes.join(','));
    const pt = r.languages.find(function (l) { return l.code === 'pt-BR'; });
    assert.ok(pt && pt.empty === true, JSON.stringify(r.languages));
    assert.ok(!r.risks.some(function (x) { return x.type === 'sem-pipeline'; }),
      'sem-pipeline não pode aparecer havendo pipeline');
    assert.ok(/slot PT-BR/i.test(r.languagesNote || ''), r.languagesNote);
  });
  check('W4: esforço exato = 10 chaves, duplicatas fora', function () {
    assert.strictEqual(r.effort.totalStrings, 10, JSON.stringify(r.effort));
    assert.strictEqual(r.effort.basis, 'csv-cabecalho-exato');
    assert.ok(r.exactEffort.excludedDuplicates.length >= 2,
      JSON.stringify(r.exactEffort.excludedDuplicates));
  });
  check('W5: envio traz pak+.sig+.script+DT+CSV', function () {
    const rels = r.toSend.map(function (t) { return t.rel; });
    ['Boro.csv', 'Boro.script', 'DT_Boro.uasset',
     'TheClearing-Windows.pak', 'TheClearing-Windows.sig'].forEach(function (name) {
      assert.ok(rels.some(function (x) { return x.endsWith(name); }),
        name + ' fora do envio: ' + rels.join(', '));
    });
    const script = r.candidates.find(function (c) { return c.rel.endsWith('Boro.script'); });
    assert.strictEqual(script.category, 'ALTA');
    const sig = r.candidates.find(function (c) { return c.rel.endsWith('.sig'); });
    assert.strictEqual(sig.category, 'MÉDIA');
  });
  check('W7/W6: _CommonRedist e CEF fora do jogo/manifesto', function () {
    assert.ok(!Object.keys(r.manifest).some(function (k) {
      return /_CommonRedist|CEF3/i.test(k);
    }), Object.keys(r.manifest).join(','));
    assert.ok(r.ignored.some(function (i) { return /_CommonRedist/.test(i.rel); }));
    assert.ok(r.ignored.some(function (i) { return /CEF3/.test(i.rel); }));
  });
  check('W1: pak ilegível/assinado não vira proteção aberta no candidato', function () {
    const c = r.candidates.find(function (x) { return x.rel.endsWith('.pak') && !x.nonGame; });
    assert.ok(c.pakInfo, 'pakInfo ausente');
    assert.notStrictEqual(c.pakInfo.protectionLevel, 'aberto');
    assert.strictEqual(c.pakInfo.signed, true);
  });

  console.log(passed + '/' + total + ' testes PASS');
  if (passed !== total) process.exit(1);
})().catch(function (e) { console.error(e); process.exit(1); });

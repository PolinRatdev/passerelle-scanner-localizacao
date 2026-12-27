'use strict';
/* Testes SA1 do Estudo nº 7 (Strange Antiquities): bundles irmãos
   localization-asset-tables-<língua> e localization-assets-<língua>
   nomeiam a mesma língua das string-tables. Antes do conserto, o
   caminho genérico de "arquivo de idioma" emitia o código curto
   (ko/pt/zh/pl) ao lado do completo (ko-KR/pt-BR/zh-CN/pl-PL):
   18 línguas onde há 14. Fixtures sintéticas com os padrões reais
   de nome; nenhum texto de jogo.
   Uso: node testes/testar-v405-unity.js (sai com código 1 se falhar) */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const scanner = require('../src/scanner');

let total = 0;
let passed = 0;
function check(name, fn) {
  total++;
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}

check('SA1: asset-tables/assets resolvem o código completo', function () {
  const f = scanner.langFromStringTableName;
  assert.strictEqual(f('localization-asset-tables-korean(southkorea)(ko-kr)_assets_all.bundle'), 'ko-KR');
  assert.strictEqual(f('localization-asset-tables-portuguese(brazil)(pt-br)_assets_all.bundle'), 'pt-BR');
  assert.strictEqual(f('localization-asset-tables-polish(poland)(pl-pl)_assets_all.bundle'), 'pl-PL');
  assert.strictEqual(f('localization-assets-chinese(simplified)(zh-cn)_assets_all.bundle'), 'zh-CN');
  assert.strictEqual(f('localization-assets-chinese(traditional)(zh-tw)_assets_all.bundle'), 'zh-TW');
  assert.strictEqual(f('localization-asset-tables-german(de)_assets_all.bundle'), 'de');
});

check('SA1: shared/locales não viram língua; dutch sem código casa nl', function () {
  const f = scanner.langFromStringTableName;
  assert.strictEqual(f('localization-assets-shared_assets_all.bundle'), null);
  assert.strictEqual(f('localization-locales_assets_all.bundle'), null);
  assert.strictEqual(f('localization-string-tables-dutch_assets_all.bundle'), 'nl');
  assert.strictEqual(f('localization-string-tables-dutch(nl)_assets_all.bundle'), 'nl');
});

check('SA1: analyzeLanguages não duplica curto+completo', function () {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scanner-sa1-'));
  try {
    const aa = path.join(dir, 'Jogo_Data', 'StreamingAssets', 'aa',
      'StandaloneWindows64');
    fs.mkdirSync(aa, { recursive: true });
    const names = [
      'localization-string-tables-english(en)_assets_all.bundle',
      'localization-asset-tables-english(en)_assets_all.bundle',
      'localization-string-tables-portuguese(brazil)(pt-br)_assets_all.bundle',
      'localization-asset-tables-portuguese(brazil)(pt-br)_assets_all.bundle',
      'localization-assets-portuguese(brazil)(pt-br)_assets_all.bundle',
      'localization-string-tables-korean(southkorea)(ko-kr)_assets_all.bundle',
      'localization-asset-tables-korean(southkorea)(ko-kr)_assets_all.bundle',
      'localization-assets-shared_assets_all.bundle'
    ];
    const files = names.map(function (n) {
      const full = path.join(aa, n);
      fs.writeFileSync(full, 'UnityFS');
      return { rel: path.relative(dir, full), full: full, size: 7 };
    });
    const result = scanner.analyzeLanguages(dir, files);
    const codes = result.languages.map(function (l) { return l.code; }).sort();
    assert.deepStrictEqual(codes, ['en', 'ko-KR', 'pt-BR']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

console.log('\n' + passed + '/' + total + ' testes PASS');
process.exitCode = passed === total ? 0 : 1;

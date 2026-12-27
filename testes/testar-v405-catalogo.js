'use strict';
/* Testes pós-v4.0.4 — itens A1/A3 do Estudo nº 6 (Against the Storm):
   A1 catálogo Addressables com endereços "Texts/<código>" em
   m_InternalIds (sistema próprio via Resources) vira línguas
   detectadas, com aliases não-ISO (ua, zh-CT, es-LATAM);
   A3 arquivo de 0 bytes nunca é candidato ALTA.
   Fixture sintética imitando o PADRÃO do gabarito — nenhum texto
   de jogo real.
   Uso: node testes/testar-v405-catalogo.js (sai com código 1 se falhar) */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const scanner = require('../src/scanner');
let total = 0, passed = 0;
function check(name, fn) { total++; try { fn(); passed++; console.log('  PASS ' + name); } catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); } }
function fixtureCatalogo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scanner-v405-'));
  const aa = path.join(root, 'Jogo_Data', 'StreamingAssets', 'aa');
  fs.mkdirSync(aa, { recursive: true });
  const catalog = { m_InternalIds: [
    '{UnityEngine.AddressableAssets.Addressables.RuntimePath}\\StandaloneWindows64\\defaultlocalgroup_assets_all_abc.bundle',
    'Texts/cs','Texts/de','Texts/en','Texts/es','Texts/es-LATAM','Texts/fr',
    'Texts/Last Release Version','Texts/pl','Texts/pt','Texts/ua','Texts/zh-CN','Texts/zh-CT',
    'Assets/GameModel/Biomes/Config.asset' ] };
  fs.writeFileSync(path.join(aa, 'catalog.json'), JSON.stringify(catalog));
  return { root: root, files: [{ rel: 'Jogo_Data/StreamingAssets/aa/catalog.json',
    full: path.join(aa, 'catalog.json'), size: fs.statSync(path.join(aa, 'catalog.json')).size }] };
}
const fx = fixtureCatalogo();
const analysis = scanner.analyzeLanguages(fx.root, fx.files);
const codes = analysis.languages.map(function (l) { return l.code; }).sort();
console.log('[A1] línguas pelos endereços Texts/<código> do catálogo');
check('todas as línguas do catálogo detectadas (antes: [])', function () {
  assert.deepStrictEqual(codes, ['cs','de','en','es','es-419','fr','pl','pt','uk','zh-CN','zh-Hant']); });
check('aliases não-ISO normalizados com código bruto citado na fonte', function () {
  const uk = analysis.languages.find(function (l) { return l.code === 'uk'; });
  assert.ok(uk.source.indexOf('Texts/ua') !== -1, uk.source);
  const hant = analysis.languages.find(function (l) { return l.code === 'zh-Hant'; });
  assert.ok(hant.source.indexOf('Texts/zh-CT') !== -1, hant.source); });
check('"Texts/Last Release Version" não vira língua', function () {
  assert.strictEqual(codes.filter(function (c) { return /last|release/i.test(c); }).length, 0); });
check('pt fica pt (catálogo não prova pt-BR)', function () {
  assert.ok(codes.indexOf('pt') !== -1 && codes.indexOf('pt-BR') === -1); });
console.log('[A3] arquivo de 0 bytes fora dos candidatos');
check('status.txt vazio em StreamingAssets é BAIXA, não ALTA', function () {
  assert.strictEqual(scanner.classifyFile('Jogo_Data/StreamingAssets/status.txt', '.txt', 0), 'BAIXA'); });
check('mesmo caminho com conteúdo continua ALTA', function () {
  assert.strictEqual(scanner.classifyFile('Jogo_Data/StreamingAssets/status.txt', '.txt', 42), 'ALTA'); });
check('.po vazio também é BAIXA', function () {
  assert.strictEqual(scanner.classifyFile('locale/pt-BR.po', '.po', 0), 'BAIXA'); });
console.log(passed + '/' + total + ' PASS');
if (passed !== total) process.exit(1);

'use strict';
/* Testes do comparador de versões de CSV (src/csvcompare.js).
   Só Node, sem Electron, sem rede; fixtures temporárias próprias.
   Uso: node testes/testar-csvcompare.js (sai com código 1 se falhar) */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const cc = require('../src/csvcompare');
const textfiles = require('../src/textfiles');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'csvcompare-'));
let total = 0;
let passed = 0;

function check(name, fn) {
  total++;
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}

function writeCsv(filePath, lines) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
}

function readRows(filePath) {
  const table = textfiles.parseCsvText(fs.readFileSync(filePath, 'utf8'));
  const header = table[0];
  return table.slice(1).map(function (cells) {
    const row = {};
    header.forEach(function (col, i) { row[col] = cells[i]; });
    return row;
  });
}

function main() {
  const oldCsv = path.join(TMP, 'antigo.csv');
  const newCsv = path.join(TMP, 'novo.csv');
  const outCsv = path.join(TMP, 'trabalho.csv');

  /* Cenário demo → versão final: 1 igual, 1 mudado, 1 novo, 1 removido. */
  writeCsv(oldCsv, [
    'key,source,Translation,falante,cena,origem,idioma',
    'K_IGUAL,Theo is here.,Theo está aqui.,,A01,origem-a,en',
    'K_MUDOU,Welcome home.,Bem-vindo a casa.,,A01,origem-b,en',
    'K_SUMIU,Old line.,Linha velha.,,A01,origem-c,en'
  ]);
  writeCsv(newCsv, [
    'key,source,Translation,falante,cena,origem,idioma',
    'K_NOVO,Brand new line.,,,A02,origem-d,en',
    'K_IGUAL,Theo is here.,,,A01,origem-a,en',
    'K_MUDOU,Welcome home, traveler.,,,A01,origem-b,en'
  ]);

  console.log('[1] compareCsvFiles — classificação');
  check('contagens novo/mudado/igual/removido e totais', function () {
    const r = cc.compareCsvFiles({ oldCsvPath: oldCsv, newCsvPath: newCsv, outCsvPath: outCsv });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual(r.counts, { novo: 1, mudado: 1, igual: 1, removido: 1, totalAntigo: 3, totalNovo: 3 });
    assert.strictEqual(r.outPath, outCsv);
    assert.strictEqual(r.backupPath, undefined);
  });
  check('CSV de trabalho na ordem e colunas do CSV novo', function () {
    const rows = readRows(outCsv);
    assert.deepStrictEqual(rows.map(function (r) { return r.key; }), ['K_NOVO', 'K_IGUAL', 'K_MUDOU']);
    assert.strictEqual(rows[0].cena, 'A02');
  });
  check('igual preserva a Translation antiga; novo e mudado vão vazios', function () {
    const rows = readRows(outCsv);
    assert.strictEqual(rows[0].Translation, '');
    assert.strictEqual(rows[1].Translation, 'Theo está aqui.');
    assert.strictEqual(rows[2].Translation, '');
  });
  check('removido aparece em removedSamples com a tradução que tinha', function () {
    const r = cc.compareCsvFiles({ oldCsvPath: oldCsv, newCsvPath: newCsv, outCsvPath: outCsv });
    assert.strictEqual(r.removedSamples.length, 1);
    assert.strictEqual(r.removedSamples[0].key, 'K_SUMIU');
    assert.strictEqual(r.removedSamples[0].Translation, 'Linha velha.');
  });
  check('texto com vírgula e aspas atravessa intacto', function () {
    const a = path.join(TMP, 'aspas-antigo.csv');
    const b = path.join(TMP, 'aspas-novo.csv');
    const o = path.join(TMP, 'aspas-saida.csv');
    writeCsv(a, ['key,source,Translation', 'K1,"Hello, ""world""","Olá, ""mundo"""']);
    writeCsv(b, ['key,source,Translation', 'K1,"Hello, ""world""",']);
    const r = cc.compareCsvFiles({ oldCsvPath: a, newCsvPath: b, outCsvPath: o });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(readRows(o)[0].Translation, 'Olá, "mundo"');
  });

  console.log('[2] Segurança: nunca sobrescrever tradução em silêncio');
  check('saída existente com tradução gera cópia datada antes', function () {
    const o = path.join(TMP, 'com-traducao.csv');
    writeCsv(o, ['key,source,Translation', 'K_IGUAL,Theo is here.,Tradução que não pode sumir']);
    const r = cc.compareCsvFiles({ oldCsvPath: oldCsv, newCsvPath: newCsv, outCsvPath: o });
    assert.strictEqual(r.ok, true);
    assert.ok(r.backupPath && fs.existsSync(r.backupPath), 'cópia de segurança deveria existir');
    assert.ok(/\.bak\.csv$/.test(r.backupPath), 'nome datado .bak.csv: ' + r.backupPath);
    assert.ok(fs.readFileSync(r.backupPath, 'utf8').indexOf('não pode sumir') >= 0);
  });
  check('saída existente sem tradução não gera cópia', function () {
    const o = path.join(TMP, 'sem-traducao.csv');
    writeCsv(o, ['key,source,Translation', 'K_IGUAL,Theo is here.,']);
    const r = cc.compareCsvFiles({ oldCsvPath: oldCsv, newCsvPath: newCsv, outCsvPath: o });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.backupPath, undefined);
  });

  console.log('[3] Erros claros em pt-BR');
  check('arquivo ausente: ok false dizendo qual', function () {
    const r = cc.compareCsvFiles({ oldCsvPath: path.join(TMP, 'sumiu.csv'), newCsvPath: newCsv, outCsvPath: outCsv });
    assert.strictEqual(r.ok, false);
    assert.ok(/CSV antigo/.test(r.message));
  });
  check('CSV sem coluna key/source: ok false nomeando a coluna', function () {
    const ruim = path.join(TMP, 'ruim.csv');
    writeCsv(ruim, ['nome,texto', 'a,b']);
    const r = cc.compareCsvFiles({ oldCsvPath: oldCsv, newCsvPath: ruim, outCsvPath: outCsv });
    assert.strictEqual(r.ok, false);
    assert.ok(/"key"/.test(r.message) && /"source"/.test(r.message));
  });
  check('chave duplicada é reportada em duplicateKeys', function () {
    const dup = path.join(TMP, 'dup.csv');
    writeCsv(dup, ['key,source,Translation', 'K1,One,Um', 'K1,One,Um de novo']);
    const r = cc.compareCsvFiles({ oldCsvPath: dup, newCsvPath: newCsv, outCsvPath: path.join(TMP, 'dup-saida.csv') });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.duplicateKeys, ['K1']);
  });
  check('sem argumentos: ok false sem lançar', function () {
    assert.strictEqual(cc.compareCsvFiles({}).ok, false);
  });

  console.log('\n' + passed + '/' + total + ' testes PASS');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignora */ }
  process.exitCode = passed === total ? 0 : 1;
}

main();

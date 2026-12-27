'use strict';
/* Testes SB1 do Estudo nº 8 (Stellar Blade): culturas .locres lidas do
   índice do .pak são línguas presentes. Antes do conserto, o scan
   listava 23 culturas (incl. pt-BR) na evidência e devolvia
   languages: [], csvLanguages.ptBr.present: false e a nota
   "Pipeline de localização existe (; .locres..., mesmo sem slot
   PT-BR declarado)". Fixtures sintéticas; nenhum texto de jogo.
   Uso: node testes/testar-v405-unreal.js (sai com código 1 se falhar) */
const assert = require('assert');
const csvlangs = require('../src/csvlangs');
const pakindex = require('../src/pakindex');

let total = 0;
let passed = 0;
function check(name, fn) {
  total++;
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}

const CULTURES = ['ar', 'de', 'en', 'es-MX', 'ja', 'ko', 'pt', 'pt-BR', 'zh-Hans'];
function locresSummary(cultures) {
  return pakindex.summarizeLocresPaths(cultures.map(function (c) {
    return 'SB/Content/Localization/Game/' + c + '/Game.locres';
  }));
}

check('SB1: pt-BR no .locres do .pak é presente, nota não desmente', function () {
  const rep = csvlangs.languagesForReport(
    csvlangs.aggregateCsvLanguages([]), locresSummary(CULTURES));
  assert.strictEqual(rep.pipelineReady, true);
  assert.strictEqual(rep.ptBr.present, true);
  assert.ok(/com PT-BR presente/.test(rep.note), rep.note);
  assert.ok(!/\(\s*;/.test(rep.note), rep.note);
  assert.ok(!/sem slot PT-BR/.test(rep.note), rep.note);
});

check('SB1: sem pt-BR nas culturas, ausência continua declarada', function () {
  const rep = csvlangs.languagesForReport(
    csvlangs.aggregateCsvLanguages([]),
    locresSummary(['en', 'fr', 'pt']));
  assert.strictEqual(rep.ptBr.present, false);
  assert.ok(/mesmo sem slot PT-BR declarado/.test(rep.note), rep.note);
  assert.ok(!/\(\s*;/.test(rep.note), rep.note);
});

check('SB1: resumo .locres entrega as culturas do projeto', function () {
  const sum = locresSummary(CULTURES);
  assert.strictEqual(sum.cultures.length, CULTURES.length);
  assert.ok(sum.cultures.indexOf('pt-BR') !== -1);
});

console.log('testar-v405-unreal: ' + passed + '/' + total + ' PASS');
process.exit(passed === total ? 0 : 1);

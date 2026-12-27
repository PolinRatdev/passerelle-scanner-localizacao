'use strict';
/* Testes do glossário + checagens (src/glossary.js).
   Só Node, sem Electron, sem rede; fixtures temporárias próprias.
   Uso: node testes/testar-glossary.js (sai com código 1 se falhar) */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const gl = require('../src/glossary');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glossary-'));
let total = 0;
let passed = 0;

function check(name, fn) {
  total++;
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}

function issueOf(result, type) {
  return result.issues.find(function (i) { return i.type === type; });
}

/* Glossário no formato do projeto (tabelas markdown, seção NÃO traduzir,
   PT-BR "igual", vários termos numa célula). */
const GLOSSARIO_MD = [
  '# Glossário — Jogo Falso (PT-BR)',
  '',
  '## Nomes próprios — NÃO traduzir',
  '| Original | PT-BR | Nota |',
  '|---|---|---|',
  '| Lina | Lina | protagonista |',
  '| Theo, Alba, Farol | igual | Nomes do jogo fictício |',
  '',
  '## Termos traduzidos — travados',
  '| Original | PT-BR | Nota |',
  '|---|---|---|',
  '| Node | Nó | ponto jogável |',
  '| sanctuary / sanctum | santuário | |',
  '| HUD | HUD | manter sigla |',
  ''
].join('\n');

function main() {
  console.log('[1] parseGlossary — markdown formato do projeto');
  check('seção NÃO traduzir e PT-BR "igual" viram keep, termo a termo', function () {
    const g = gl.parseGlossary(GLOSSARIO_MD);
    assert.ok(g.keep.indexOf('Lina') >= 0);
    assert.ok(g.keep.indexOf('Theo') >= 0);
    assert.ok(g.keep.indexOf('Alba') >= 0);
    assert.ok(g.keep.indexOf('Farol') >= 0);
  });
  check('termo travado entra em locked; vários originais travam na mesma forma', function () {
    const g = gl.parseGlossary(GLOSSARIO_MD);
    assert.ok(g.locked.some(function (e) { return e.original === 'Node' && e.ptbr === 'Nó'; }));
    assert.ok(g.locked.some(function (e) { return e.original === 'sanctuary' && e.ptbr === 'santuário'; }));
    assert.ok(g.locked.some(function (e) { return e.original === 'sanctum' && e.ptbr === 'santuário'; }));
  });
  check('PT-BR idêntico ao original (HUD) é keep, não locked', function () {
    const g = gl.parseGlossary(GLOSSARIO_MD);
    assert.ok(g.keep.indexOf('HUD') >= 0);
    assert.ok(!g.locked.some(function (e) { return e.original === 'HUD'; }));
  });
  check('CSV original,ptbr também é aceito (vazio/igual = keep)', function () {
    const g = gl.parseGlossary('original,ptbr\nNode,Nó\nTheo,igual\nFarol,\n');
    assert.deepStrictEqual(g.locked, [{ original: 'Node', ptbr: 'Nó' }]);
    assert.deepStrictEqual(g.keep, ['Theo', 'Farol']);
  });
  check('texto vazio devolve glossário vazio sem lançar', function () {
    assert.deepStrictEqual(gl.parseGlossary(''), { locked: [], keep: [] });
  });

  console.log('[2] Placeholders');
  check('extrai {name}, %s, [tag], \\C[1] e <b> como unidades', function () {
    const ph = gl.extractPlaceholders('Olá {name}, %s tem [item] \\C[1]vermelho</color> <b>agora</b>');
    assert.deepStrictEqual(ph, ['{name}', '%s', '[item]', '\\C[1]', '</color>', '<b>', '</b>']);
  });
  check('multiconjunto: ordem pode mudar, quantidade não', function () {
    assert.strictEqual(gl.placeholdersDiffer('{0} e {1}', '{1} e {0}').differ, false);
    assert.strictEqual(gl.placeholdersDiffer('{0} e {0}', '{0}').differ, true);
    assert.strictEqual(gl.placeholdersDiffer('sem nada', 'com {0}').differ, true);
  });
  check('%% é porcentagem escapada, não placeholder', function () {
    assert.deepStrictEqual(gl.extractPlaceholders('100%% certo'), []);
  });
  check('linha só de placeholder/número é reconhecida', function () {
    assert.strictEqual(gl.isOnlyPlaceholderOrNumber('{0}'), true);
    assert.strictEqual(gl.isOnlyPlaceholderOrNumber('100%'), true);
    assert.strictEqual(gl.isOnlyPlaceholderOrNumber('Theo'), false);
  });

  console.log('[3] checkTranslation');
  const csvPath = path.join(TMP, 'traducao.csv');
  const glossPath = path.join(TMP, 'glossario.md');
  fs.writeFileSync(glossPath, GLOSSARIO_MD, 'utf8');
  fs.writeFileSync(csvPath, [
    'key,source,Translation,falante,cena,origem,idioma',
    'K_OK,"Welcome to the Node, {name}.","Bem-vindo ao Nó, {name}.",,,x,en',
    'K_PH,"Hello {name}, you have %d coins.","Olá, você tem moedas.",,,x,en',
    'K_VAZIA,Not translated yet.,,,,x,en',
    'K_OK,Welcome to the Node.,Bem-vindo ao Nó.,,,x,en',
    'K_RESTO,The door is locked.,The door is locked.,,,x,en',
    'K_GLOSS,Enter the Node now.,Entre no Node agora.,,,x,en',
    'K_KEEP,Theo is here.,Teo está aqui.,,,x,en',
    'K_NUM,{0},"{0}",,,x,en'
  ].join('\n') + '\n', 'utf8');

  check('totais: linhas, traduzidas e vazias', function () {
    const r = gl.checkTranslation({ csvPath: csvPath, glossaryPath: glossPath });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.deepStrictEqual(r.totals, { linhas: 8, traduzidas: 7, vazias: 1 });
  });
  check('placeholder divergente é apontado com o que falta', function () {
    const r = gl.checkTranslation({ csvPath: csvPath, glossaryPath: glossPath });
    const issue = issueOf(r, 'placeholder');
    assert.ok(issue && issue.count === 1);
    assert.strictEqual(issue.samples[0].key, 'K_PH');
    assert.ok(/\{name\}/.test(issue.samples[0].detail));
  });
  check('vazia, duplicada e resto são contados por tipo', function () {
    const r = gl.checkTranslation({ csvPath: csvPath, glossaryPath: glossPath });
    assert.strictEqual(issueOf(r, 'vazia').count, 1);
    assert.strictEqual(issueOf(r, 'duplicada').count, 1);
    assert.strictEqual(issueOf(r, 'resto').count, 1);
    assert.strictEqual(issueOf(r, 'resto').samples[0].key, 'K_RESTO');
  });
  check('linha só de placeholder igual não vira resto', function () {
    const r = gl.checkTranslation({ csvPath: csvPath, glossaryPath: glossPath });
    assert.ok(!issueOf(r, 'resto').samples.some(function (s) { return s.key === 'K_NUM'; }));
  });
  check('termo travado fora da forma e não-traduzir alterado', function () {
    const r = gl.checkTranslation({ csvPath: csvPath, glossaryPath: glossPath });
    assert.strictEqual(issueOf(r, 'glossario').count, 1);
    assert.strictEqual(issueOf(r, 'glossario').samples[0].key, 'K_GLOSS');
    assert.strictEqual(issueOf(r, 'nao-traduzir').count, 1);
    assert.strictEqual(issueOf(r, 'nao-traduzir').samples[0].key, 'K_KEEP');
  });
  check('linha só com nome que não se traduz não vira resto', function () {
    const nomes = path.join(TMP, 'nomes.csv');
    fs.writeFileSync(nomes, 'key,source,Translation\nK1,Lina.,Lina.\nK2,Theo,Theo\n', 'utf8');
    const r = gl.checkTranslation({ csvPath: nomes, glossaryPath: glossPath });
    assert.ok(!issueOf(r, 'resto'), JSON.stringify(r.issues));
  });
  check('sem glossário: checagens estruturais rodam, glossário não', function () {
    const r = gl.checkTranslation({ csvPath: csvPath });
    assert.strictEqual(r.ok, true);
    assert.ok(!issueOf(r, 'glossario'));
    assert.ok(issueOf(r, 'placeholder'));
  });
  check('CSV limpo não gera issue nenhum', function () {
    const limpo = path.join(TMP, 'limpo.csv');
    fs.writeFileSync(limpo, 'key,source,Translation\nK1,Hello {name}.,Olá {name}.\n', 'utf8');
    const r = gl.checkTranslation({ csvPath: limpo });
    assert.deepStrictEqual(r.issues, []);
  });
  check('amostras limitadas, contagem total sempre', function () {
    const muitas = path.join(TMP, 'muitas.csv');
    const lines = ['key,source,Translation'];
    for (let i = 0; i < 15; i++) lines.push('K' + i + ',Line ' + i + ',');
    fs.writeFileSync(muitas, lines.join('\n') + '\n', 'utf8');
    const r = gl.checkTranslation({ csvPath: muitas });
    assert.strictEqual(issueOf(r, 'vazia').count, 15);
    assert.strictEqual(issueOf(r, 'vazia').samples.length, 10);
  });
  check('CSV ausente e glossário ausente: ok false em pt-BR', function () {
    assert.strictEqual(gl.checkTranslation({ csvPath: path.join(TMP, 'sumiu.csv') }).ok, false);
    const r = gl.checkTranslation({ csvPath: csvPath, glossaryPath: path.join(TMP, 'sumiu.md') });
    assert.strictEqual(r.ok, false);
    assert.ok(/glossário/.test(r.message));
  });
  check('CSV sem coluna Translation: ok false nomeando a coluna', function () {
    const ruim = path.join(TMP, 'ruim.csv');
    fs.writeFileSync(ruim, 'key,source\nK1,Hello\n', 'utf8');
    const r = gl.checkTranslation({ csvPath: ruim });
    assert.strictEqual(r.ok, false);
    assert.ok(/Translation/.test(r.message));
  });

  console.log('\n' + passed + '/' + total + ' testes PASS');
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignora */ }
  process.exitCode = passed === total ? 0 : 1;
}

main();

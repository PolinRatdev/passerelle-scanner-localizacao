'use strict';
/* Testes da auditoria de línguas v4.0.4 — itens H7–H12 do Estudo
   nº 5 (Halls of Torment): máscara/pseudo-localização, fonte dupla
   gettext, camada semântica datada, printf alterado, crédito ×
   regime, registro português por paradigma.
   Só Node, sem Electron, sem rede; fixtures 100% sintéticas imitando
   os PADRÕES do gabarito (hu mascarada registrada, placeholder que
   só a edição tem, sentido antigo × novo, %0,2f, %%→%, adaptação
   creditada × divergência, você + flexão tu) — nenhum texto de
   jogo real.
   Uso: node testes/testar-v404-linguas.js (sai com código 1 se falhar) */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const la = require('../src/language-audit');
const gl = require('../src/glossary');

let total = 0;
let passed = 0;

function check(name, fn) {
  total++;
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}
function langOf(result, code) {
  return result.perLanguage.find(function (l) { return l.code === code; });
}

/* ---------- H7 máscara ---------- */
function fixtureMascara() {
  const source = {};
  for (let i = 0; i < 5; i++) source['menu.k' + i] = 'Menu option number ' + i;
  for (let i = 0; i < 5; i++) source['level.k' + i] = 'Level description text ' + i;
  const hu = {};
  for (let i = 0; i < 5; i++) hu['menu.k' + i] = '#### ###### ###### ' + i;
  for (let i = 0; i < 3; i++) hu['level.k' + i] = '##### ########### #### ' + i;
  hu['level.k3'] = 'Valódi fordítás itt';
  /* level.k4 ausente */
  const pt = {};
  for (const k of Object.keys(source)) pt[k] = 'Texto traduzido ' + k;
  return la.auditLanguages({
    source: { code: 'en-US', messages: source },
    languages: [
      { code: 'hu', messages: hu },
      { code: 'pt-BR', messages: pt }
    ],
    declaredRates: { hu: 100 }
  });
}

function main() {
  console.log('[H7] máscara/pseudo-localização como quarto estado');
  const r7 = fixtureMascara();
  check('língua mascarada registrada: masked fora de translated e da cobertura real', function () {
    const hu = langOf(r7, 'hu');
    assert.strictEqual(hu.masked, 8);
    assert.strictEqual(hu.translated, 1);
    assert.strictEqual(hu.absent, 1);
    assert.strictEqual(hu.present, 9);
    assert.strictEqual(hu.maskedPct, 80);
    assert.strictEqual(hu.measuredCompletionPct, 10);
    assert.strictEqual(hu.realCoveragePct, 10);
    assert.strictEqual(hu.maskedKeys.length, 8);
    assert.strictEqual(hu.divergent, true, 'declarado 100 × medido 10 diverge');
  });
  check('máscara por sistema + sistema inteiro mascarado na estratigrafia', function () {
    const hu = langOf(r7, 'hu');
    assert.strictEqual(hu.bySystem.menu.masked, 5);
    assert.strictEqual(hu.bySystem.level.masked, 3);
    const menu = r7.stratigraphy.systems.find(function (s) { return s.system === 'menu'; });
    assert.deepStrictEqual(menu.fullyMaskedIn, ['hu']);
  });
  check('BBCode/placeholder preservados com resto em # é máscara', function () {
    assert.strictEqual(
      la.isMaskedTranslation('Damage {0} now', '[color=red]######[/color] {0}').masked, true);
    assert.strictEqual(
      la.isMaskedTranslation('Play the game', 'XXXXX XXXX').masked, true);
    assert.strictEqual(
      la.isMaskedTranslation('Play', '####').masked, true);
  });
  check('sem falso positivo: número/formato/nome curto/nome próprio/pontuação', function () {
    assert.strictEqual(la.isMaskedTranslation('Damage value', '1.000').masked, false);
    assert.strictEqual(la.isMaskedTranslation('Chance {0} percent', '{0}%').masked, false);
    assert.strictEqual(la.isMaskedTranslation('OK', '##').masked, false);
    assert.strictEqual(la.isMaskedTranslation('HUD', '###').masked, false);
    assert.strictEqual(la.isMaskedTranslation('The hero Lina', 'Lina').masked, false);
    assert.strictEqual(la.isMaskedTranslation('Wait for it', '— — —').masked, false);
    assert.strictEqual(la.isMaskedTranslation('Hello there', '').masked, false);
    assert.strictEqual(la.isMaskedTranslation('Hello there', 'Hello there').masked, false);
    assert.strictEqual(la.isMaskedTranslation('Hello there', 'Olá [ver nota]').masked, false);
  });
  check('irmãs: máscara não entra na base onde ambas traduziram', function () {
    const irmas = la.auditLanguages({
      source: { code: 'en-US', messages: { 'a.x': 'First text here', 'a.y': 'Second text here' } },
      languages: [
        { code: 'pt-BR', messages: { 'a.x': 'Primeiro texto', 'a.y': 'Segundo texto' } },
        { code: 'pt-PT', messages: { 'a.x': '######## #####', 'a.y': 'Segundo texto' } }
      ]
    });
    assert.strictEqual(irmas.siblings[0].baseBothTranslated, 1);
    assert.strictEqual(langOf(irmas, 'pt-PT').masked, 1);
  });

  console.log('[H10] printf alterado como classe própria');
  check('%0,2f é printf-alterado, não apagado/divergente', function () {
    const issues = la.classifyPlaceholderDivergence('Chance %.2f', 'Chance %0,2f');
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].kind, 'printf-alterado');
    assert.deepStrictEqual(issues[0].missing, ['%.2f']);
    assert.deepStrictEqual(issues[0].extra, ['%0,2f']);
  });
  check('%% → % é printf-alterado; %% preservado não flaga', function () {
    const issues = la.classifyPlaceholderDivergence('100%% chance', '100% de chance');
    assert.strictEqual(issues.length, 1);
    assert.strictEqual(issues[0].kind, 'printf-alterado');
    assert.deepStrictEqual(issues[0].missing, ['%%']);
    assert.deepStrictEqual(
      la.classifyPlaceholderDivergence('100%% chance', '100%% de chance'), []);
    assert.deepStrictEqual(
      la.classifyPlaceholderDivergence('100% chance', '100% de chance'), []);
  });
  check('%0.1f → %.1f e %d → %s são printf-alterado', function () {
    assert.strictEqual(
      la.classifyPlaceholderDivergence('Value %0.1f', 'Valor %.1f')[0].kind,
      'printf-alterado');
    assert.strictEqual(
      la.classifyPlaceholderDivergence('Count %d', 'Contagem %s')[0].kind,
      'printf-alterado');
  });
  check('preservado/reordenado/só-posicional sem falso positivo', function () {
    assert.deepStrictEqual(
      la.classifyPlaceholderDivergence('%s has %d items', '%d itens com %s'), []);
    assert.deepStrictEqual(
      la.classifyPlaceholderDivergence('%s and %s', '%2$s e %1$s'), []);
    assert.deepStrictEqual(
      la.classifyPlaceholderDivergence('Chance %.2f%%', 'Chance %.2f%%'), []);
  });
  check('printf apagado continua apagado; placeholderCounts traz printf-alterado', function () {
    assert.strictEqual(
      la.classifyPlaceholderDivergence('Damage %d now', 'Dano agora')[0].kind, 'apagado');
    const r = la.auditLanguages({
      source: { code: 'en-US', messages: { 'a.x': 'Chance %.2f', 'a.y': 'Value %0.1f' } },
      languages: [{ code: 'pt-PT', messages: { 'a.x': 'Chance %0,2f', 'a.y': 'Valor %.1f' } }]
    });
    assert.strictEqual(r.placeholderCounts['printf-alterado'], 2);
    assert.strictEqual(r.placeholders[0].base, 'en-US');
  });
  check('glossário: multiconjunto printf inteiro + só-posicional não diverge', function () {
    assert.strictEqual(gl.placeholdersDiffer('Chance %.2f', 'Chance %0,2f').differ, true);
    assert.strictEqual(gl.placeholdersDiffer('Value %0.1f', 'Valor %.1f').differ, true);
    assert.strictEqual(gl.placeholdersDiffer('%s e %s', '%2$s e %1$s').differ, false);
    assert.deepStrictEqual(gl.extractPlaceholders('Chance %.2f'), ['%.2f']);
  });

  console.log('[H8] fonte dupla gettext: duas bases nomeadas + inferência');
  const msgid = {
    'well.a': 'Retrieve {0} items',
    'well.b': 'Damage %s',
    'gate.a': 'Open the gate',
    'menu.a': 'Play now'
  };
  const edited = {
    'well.a': 'Send {0} {1} items up',
    'well.b': 'Damage %s and %d',
    'gate.a': 'Open the big gate',
    'menu.a': 'Play now'
  };
  const segueEditado = function (a, b) {
    return {
      'well.a': a + ' {0} {1} ' + b,
      'well.b': a + ' %s e %d',
      'gate.a': a + ' portão grande',
      'menu.a': a + ' agora'
    };
  };
  const dual = la.auditDualSource({
    msgid: { code: 'msgid', messages: msgid },
    edited: { code: 'en-US', messages: edited },
    languages: [
      { code: 'pt-BR', messages: segueEditado('Envie', 'itens') },
      { code: 'fr-FR', messages: segueEditado('Envoyez', 'objets') },
      { code: 'de-DE', messages: segueEditado('Sende', 'Gegenstände') },
      { code: 'it-IT', messages: segueEditado('Invia', 'oggetti') },
      { code: 'es-ES', messages: {
        'well.a': 'Recupera {0} objetos',
        'well.b': 'Daño %s',
        'gate.a': 'Open the gate',
        'menu.a': 'Jugar ahora'
      } },
      { code: 'en-US', messages: edited }
    ]
  });
  check('resíduo/placeholder contra as duas bases, base nomeada', function () {
    const pt = dual.perLanguage.find(function (l) { return l.code === 'pt-BR'; });
    assert.strictEqual(pt.byBase.msgid.base, 'msgid');
    assert.strictEqual(pt.byBase.editado.code, 'en-US');
    assert.strictEqual(pt.byBase.msgid.placeholderIssues, 2);
    assert.strictEqual(pt.byBase.editado.placeholderIssues, 0);
    const es = dual.perLanguage.find(function (l) { return l.code === 'es-ES'; });
    assert.strictEqual(es.byBase.msgid.placeholderIssues, 0);
    assert.strictEqual(es.byBase.editado.placeholderIssues, 2);
    assert.strictEqual(es.byBase.msgid.identical, 1, 'resíduo × msgid');
    assert.strictEqual(es.byBase.editado.identical, 0, 'resíduo some × editado');
    assert.strictEqual(dual.discriminating.placeholderChangedKeys, 2);
    assert.strictEqual(dual.discriminating.changedKeys, 3);
  });
  check('inferência da base entregue por evidência contável, confiança declarada', function () {
    assert.strictEqual(dual.inference.baseEntregue, 'editado');
    assert.strictEqual(dual.inference.votesEditado, 8);
    assert.strictEqual(dual.inference.votesMsgid, 2);
    assert.strictEqual(dual.inference.confidence, 'alta');
    const pt = dual.perLanguage.find(function (l) { return l.code === 'pt-BR'; });
    assert.strictEqual(pt.inferredBase, 'editado');
    assert.strictEqual(pt.evidence.votesEditado, 2);
    const en = dual.perLanguage.find(function (l) { return l.code === 'en-US'; });
    assert.strictEqual(en.isEditedLocale, true);
  });
  check('sem evidência nenhuma base é escolhida; empate é conflitante', function () {
    const sem = la.auditDualSource({
      msgid: msgid, edited: edited,
      languages: [{ code: 'pt-BR', messages: { 'menu.a': 'Jogar agora' } }]
    });
    assert.strictEqual(sem.inference.baseEntregue, null);
    assert.strictEqual(sem.inference.confidence, 'sem-evidência');
    const empate = la.auditDualSource({
      msgid: msgid, edited: edited,
      languages: [
        { code: 'pt-BR', messages: segueEditado('Envie', 'itens') },
        { code: 'es-ES', messages: {
          'well.a': 'Recupera {0} objetos', 'well.b': 'Daño %s' } }
      ]
    });
    assert.strictEqual(empate.inference.baseEntregue, null);
    assert.strictEqual(empate.inference.confidence, 'conflitante');
  });
  check('auditLanguages liga dualSource só quando pedido', function () {
    const com = la.auditLanguages({
      source: { code: 'en-US', messages: edited },
      languages: [{ code: 'pt-BR', messages: segueEditado('Envie', 'itens') }],
      dualSource: {
        msgid: { code: 'msgid', messages: msgid },
        edited: { code: 'en-US', messages: edited }
      }
    });
    assert.strictEqual(com.dualSource.ok, true);
    const sem = la.auditLanguages({
      source: { code: 'en-US', messages: edited },
      languages: [{ code: 'pt-BR', messages: segueEditado('Envie', 'itens') }]
    });
    assert.strictEqual(sem.dualSource, undefined);
  });

  console.log('[H9] camada semântica datada por discriminantes explícitos');
  const discriminants = [{
    id: 'poco',
    old: ['recuper'],
    new: ['envi'],
    byLanguage: {
      'de-DE': { old: ['holen'], new: ['senden'] },
      'it-IT': { old: ['recuper'], new: ['invi'] }
    }
  }];
  const camadaLinguas = [
    { code: 'es-ES', messages: {
      'well.a': 'Recuperar los objetos', 'well.b': 'Recupera el daño' } },
    { code: 'pt-BR', messages: {
      'well.a': 'Enviar os itens para cima', 'well.b': 'Envie o dano' } },
    { code: 'de-DE', messages: {
      'well.a': 'Gegenstände holen', 'well.b': 'Schaden holen' } },
    { code: 'it-IT', messages: {
      'well.a': 'Recuperare gli oggetti', 'well.b': 'Invia il danno' } },
    { code: 'fr-FR', messages: {
      'well.a': 'Objets du puits', 'well.b': 'Dégâts du puits' } }
  ];
  check('com discriminantes nomeia antiga/nova/mista/sem-evidência por contagem', function () {
    const camada = la.auditSemanticLayer({
      msgid: msgid, edited: edited,
      languages: camadaLinguas, discriminants: discriminants
    });
    const layerOf = function (code) {
      return camada.perLanguage.find(function (l) { return l.code === code; });
    };
    assert.strictEqual(camada.layerAsserted, true);
    assert.strictEqual(layerOf('es-ES').layer, 'antiga');
    assert.strictEqual(layerOf('es-ES').oldHits, 2);
    assert.strictEqual(layerOf('pt-BR').layer, 'nova');
    assert.strictEqual(layerOf('de-DE').layer, 'antiga', 'discriminante por língua');
    assert.strictEqual(layerOf('it-IT').layer, 'mista');
    assert.strictEqual(layerOf('fr-FR').layer, 'sem-evidência');
  });
  check('sem discriminantes: só candidatas declaradas, nunca afirma camada', function () {
    const camada = la.auditSemanticLayer({
      msgid: msgid, edited: edited, languages: camadaLinguas
    });
    assert.strictEqual(camada.discriminantsProvided, false);
    assert.strictEqual(camada.layerAsserted, false);
    assert.strictEqual(camada.candidateCount, 3);
    assert.ok(camada.candidates.some(function (c) { return c.key === 'well.a'; }));
    assert.ok(camada.perLanguage.every(function (l) { return l.layer === null; }));
    assert.ok(/candidatas/.test(camada.note));
  });

  console.log('[H11] crédito × regime');
  check('registrada sem crédito é sinal; adaptação confrontada com irmãs', function () {
    const regime = la.auditCreditRegime({
      registered: ['pt-BR', 'pt-PT', 'hu', 'vi-VN', 'es-XL'],
      credits: [
        { code: 'pt-BR', role: 'tradução', names: ['Equipe A'] },
        { code: 'pt-PT', role: 'adaptação', names: ['Equipe B'] },
        { code: 'es-XL', role: 'adaptação' }
      ],
      siblings: [
        { a: 'pt-BR', b: 'pt-PT', lexicalPct: 67.8, baseBothTranslated: 100 },
        { a: 'es-ES', b: 'es-XL', lexicalPct: 21.3, baseBothTranslated: 100 }
      ]
    });
    const entryOf = function (code) {
      return regime.perLanguage.find(function (l) { return l.code === code; });
    };
    assert.strictEqual(regime.confrontable, true);
    assert.strictEqual(entryOf('hu').signal, 'registrada-sem-crédito');
    assert.strictEqual(entryOf('vi-VN').credited, false);
    assert.strictEqual(entryOf('pt-BR').signal, null);
    assert.strictEqual(entryOf('pt-PT').confrontation,
      'adaptação-creditada-mas-divergência-alta');
    assert.strictEqual(entryOf('pt-PT').siblingDivergence.lexicalPct, 67.8);
    assert.strictEqual(entryOf('es-XL').confrontation, 'adaptação-compatível');
    assert.ok(/não prova/.test(regime.note));
  });
  check('sem créditos legíveis: não confrontável, nenhum sinal', function () {
    const regime = la.auditCreditRegime({
      registered: ['pt-BR', 'hu'], credits: null
    });
    assert.strictEqual(regime.confrontable, false);
    assert.ok(regime.perLanguage.every(function (l) {
      return l.signal === null && l.credited === null;
    }));
    assert.ok(/não confrontável/.test(regime.note));
    const vazio = la.auditCreditRegime({ registered: ['hu'], credits: [] });
    assert.strictEqual(vazio.confrontable, false);
  });
  check('créditos em mapa, crédito não registrado e adaptação sem irmãs', function () {
    const regime = la.auditCreditRegime({
      registered: ['pt-PT'],
      credits: { 'pt-PT': 'adaptação', 'xx-YY': { role: 'tradução' } }
    });
    assert.strictEqual(regime.perLanguage[0].confrontation,
      'sem-divergência-de-irmãs-medida');
    assert.deepStrictEqual(regime.unregisteredCredits, ['xx-YY']);
  });

  console.log('[H12] registro português por paradigma');
  check('paradigma tu: pronome+possessivo+flexão+imperativo contados', function () {
    const reg = la.detectPortugueseRegister(
      'Derrota o chefe com a tua espada. Tu tens força e queres lutar.');
    assert.strictEqual(reg.imperativeTu, 1);
    assert.strictEqual(reg.possessiveTu, 1);
    assert.strictEqual(reg.tu, 1);
    assert.strictEqual(reg.verbTu, 2);
    assert.strictEqual(reg.mixed, false);
  });
  check('paradigma você: você+imperativo você; seu/sua não conta', function () {
    const reg = la.detectPortugueseRegister(
      'Derrote o chefe com a sua espada. Você tem força.');
    assert.strictEqual(reg.voce, 1);
    assert.strictEqual(reg.imperativeVoce, 1);
    assert.strictEqual(reg.tuMarkers, 0);
    assert.strictEqual(reg.mixed, false);
  });
  check('mistura na mesma frase: você + flexão/possessivo tu', function () {
    const reg = la.detectPortugueseRegister(
      'Você moves a tua peça para o lado. Derrote o chefe.');
    assert.strictEqual(reg.mixed, true);
    assert.strictEqual(reg.mixedSentences.length, 1);
    assert.ok(reg.mixedSentences[0].voceMarkers >= 1);
    assert.ok(reg.mixedSentences[0].tuMarkers >= 2);
    const imp = la.detectPortugueseRegister('Derrote o chefe com a tua espada.');
    assert.strictEqual(imp.mixed, true, 'imperativo você + tua na mesma frase');
  });
  check('conservador: imperativo só inicial; te solto não conta', function () {
    const reg = la.detectPortugueseRegister('Ele derrota o chefe e te ajuda.');
    assert.strictEqual(reg.imperativeTu, 0);
    assert.strictEqual(reg.tuMarkers, 0);
    assert.strictEqual(reg.mixed, false);
  });
  check('auditPortugueseRegister agrega pt e pula outra base nomeando', function () {
    const reg = la.auditPortugueseRegister({
      languages: [
        { code: 'pt-PT', messages: {
          'a.x': 'Você moves a tua peça.',
          'a.y': 'Derrota o chefe com a tua espada.'
        } },
        { code: 'en-US', messages: { 'a.x': 'You move your piece.' } }
      ]
    });
    assert.strictEqual(reg.perLanguage.length, 1);
    assert.strictEqual(reg.perLanguage[0].mixedCount, 1);
    assert.strictEqual(reg.perLanguage[0].mixedSamples[0].key, 'a.x');
    assert.strictEqual(reg.perLanguage[0].imperativeTu, 1);
    assert.deepStrictEqual(reg.skipped, ['en-US']);
  });
  check('auditLanguages traz portugueseRegister só das línguas pt', function () {
    const r = la.auditLanguages({
      source: { code: 'en-US', messages: { 'a.x': 'Move your piece now' } },
      languages: [
        { code: 'pt-PT', messages: { 'a.x': 'Você moves a tua peça.' } },
        { code: 'hu', messages: { 'a.x': 'Mozgasd a bábudat.' } }
      ]
    });
    assert.strictEqual(r.portugueseRegister.length, 1);
    assert.strictEqual(r.portugueseRegister[0].code, 'pt-PT');
    assert.strictEqual(r.portugueseRegister[0].mixedCount, 1);
  });

  console.log('[integração] CSV + glossário');
  check('auditCsvTable: máscara na tabela e crédito×regime repassado', function () {
    const tabela = la.auditCsvTable({
      headers: ['keys', 'en', 'hu', 'pt_BR'],
      rows: [
        ['menu.play', 'Play the game now', '#### ### ####', 'Jogue agora'],
        ['menu.quit', 'Quit the game now', '#### ### ####', 'Saia agora']
      ],
      registeredCodes: ['hu', 'pt-BR'],
      credits: [{ code: 'pt-BR', role: 'tradução' }]
    });
    assert.strictEqual(tabela.ok, true);
    assert.strictEqual(langOf(tabela, 'hu').masked, 2);
    assert.strictEqual(langOf(tabela, 'hu').realCoveragePct, 0);
    assert.strictEqual(tabela.creditRegime.confrontable, true);
    assert.strictEqual(
      tabela.creditRegime.perLanguage.find(function (l) {
        return l.code === 'hu';
      }).signal, 'registrada-sem-crédito');
  });
  check('checkTranslation: printf-alterado e registro-misturado nomeados', function () {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v404-linguas-'));
    const csvPath = path.join(dir, 'traducao.csv');
    fs.writeFileSync(csvPath, [
      'key,source,Translation',
      'a.x,"Chance %.2f","Chance %0,2f"',
      'a.y,"Move your piece","Você moves a tua peça."',
      'a.z,"Play now","Jogue agora"',
      ''
    ].join('\n'), 'utf8');
    try {
      const r = gl.checkTranslation({ csvPath: csvPath });
      assert.strictEqual(r.ok, true);
      const ph = r.issues.find(function (i) { return i.type === 'placeholder'; });
      assert.ok(ph, 'issue placeholder presente');
      assert.ok(/printf-alterado/.test(ph.samples[0].detail), ph.samples[0].detail);
      const reg = r.issues.find(function (i) {
        return i.type === 'registro-misturado';
      });
      assert.ok(reg, 'issue registro-misturado presente');
      assert.strictEqual(reg.count, 1);
      assert.strictEqual(reg.samples[0].key, 'a.y');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  console.log('\n' + passed + '/' + total + ' testes PASS');
  process.exitCode = passed === total ? 0 : 1;
}

main();

'use strict';
/* Testes da auditoria de línguas (src/language-audit.js) — Scanner
   v4.0.3, itens D6–D11 do Estudo nº 4 (Dome Keeper).
   Só Node, sem Electron, sem rede; fixtures 100% sintéticas em
   memória, imitando os PADRÕES do gabarito (pt_PT 61% idêntica
   declarada 99%, en_US declarado 1%, {ciclos}, {), pipe de ícone,
   â€¦ na mesma chave em 2 línguas, sistema inteiro ausente) —
   nenhum texto de jogo real.
   Uso: node testes/testar-v403-linguas.js (sai com código 1 se falhar) */
const assert = require('assert');
const la = require('../src/language-audit');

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
function completionOf(result, code) {
  return result.completion.find(function (c) { return c.code === code; });
}

/* ---------- Fixture principal: o padrão Dome Keeper em 100 chaves ----------
   assignment.* (10) + menu.* (90). pt-PT idêntica em 61 (assignment
   inteiro + 51 de menu), traduzida em 39. nl-NL resíduo quase igual
   (60, sobreposição 60/61). da-DK resíduo em outro lugar (10).
   pt-BR traduz tudo; onde pt-PT também traduziu (39), 10 iguais,
   5 só caixa/pontuação, 24 divergência lexical. */
function fixturePrincipal() {
  const source = {};
  for (let i = 0; i < 10; i++) source['assignment.k' + i] = 'Assignment text ' + i;
  for (let i = 0; i < 90; i++) source['menu.k' + i] = 'Menu text ' + i;

  const ptPT = {}, ptBR = {}, nlNL = {}, daDK = {};
  for (const key of Object.keys(source)) {
    const i = Number(key.split('.k')[1]);
    const sistema = key.split('.')[0];
    /* pt-PT: assignment inteiro idêntico; menu k0–k50 idêntico. */
    if (sistema === 'assignment' || i <= 50) ptPT[key] = source[key];
    else ptPT[key] = 'Texto traduzido ' + i;
    /* nl-NL: assignment inteiro + menu k0–k49 idênticos. */
    if (sistema === 'assignment' || i <= 49) nlNL[key] = source[key];
    else nlNL[key] = 'Vertaalde tekst ' + i;
    /* da-DK: só menu k80–k89 idêntico, resíduo em outro lugar. */
    if (sistema === 'menu' && i >= 80) daDK[key] = source[key];
    else daDK[key] = 'Oversat tekst ' + i;
    /* pt-BR: traduz tudo; na base comum com pt-PT (menu k51–k89),
       k51–k60 igual ao pt-PT, k61–k65 só caixa/pontuação, resto lexical. */
    if (sistema === 'menu' && i >= 51 && i <= 60) ptBR[key] = 'Texto traduzido ' + i;
    else if (sistema === 'menu' && i >= 61 && i <= 65) ptBR[key] = 'TEXTO TRADUZIDO ' + i + '!!!';
    else ptBR[key] = 'Texto brasileiro ' + sistema + ' ' + i;
  }
  return la.auditLanguages({
    source: { code: 'en-US', messages: source },
    languages: [
      { code: 'pt-BR', messages: ptBR },
      { code: 'pt-PT', messages: ptPT },
      { code: 'nl-NL', messages: nlNL },
      { code: 'da-DK', messages: daDK }
    ],
    declaredRates: { en_US: 1, pt_PT: 99, 'pt-BR': 100 }
  });
}

function main() {
  const r = fixturePrincipal();

  console.log('[D6] completion declarado × medido');
  check('pt-PT: 61% idêntica, medido 39%, declarado 99% diverge', function () {
    const pt = langOf(r, 'pt-PT');
    assert.strictEqual(r.totalKeys, 100);
    assert.strictEqual(pt.identical, 61);
    assert.strictEqual(pt.translated, 39);
    assert.strictEqual(pt.identicalPct, 61);
    assert.strictEqual(pt.measuredCompletionPct, 39);
    assert.strictEqual(pt.declaredPct, 99);
    assert.strictEqual(pt.divergencePp, 60);
    assert.strictEqual(pt.divergent, true);
    const c = completionOf(r, 'pt-PT');
    assert.strictEqual(c.measuredPct, 39);
    assert.strictEqual(c.divergent, true);
  });
  check('en_US declarado 1% diverge da fonte medida 100% por definição', function () {
    const c = completionOf(r, 'en-US');
    assert.ok(c, 'fonte declarada entra no completion');
    assert.strictEqual(c.declaredPct, 1);
    assert.strictEqual(c.measuredPct, 100);
    assert.strictEqual(c.divergencePp, 99);
    assert.strictEqual(c.divergent, true);
  });
  check('declarado coerente (pt-BR 100 × medido 100) não diverge', function () {
    const c = completionOf(r, 'pt-BR');
    assert.strictEqual(c.divergencePp, 0);
    assert.strictEqual(c.divergent, false);
    assert.strictEqual(langOf(r, 'pt-BR').divergent, false);
  });
  check('completion só traz línguas com declarado', function () {
    assert.strictEqual(r.completion.length, 3);
    assert.strictEqual(completionOf(r, 'nl-NL'), undefined);
    assert.strictEqual(langOf(r, 'nl-NL').declaredPct, null);
    assert.strictEqual(langOf(r, 'nl-NL').divergencePp, null);
  });
  check('fração 0,99 normaliza para 99%; 1 continua 1% (caso en_US)', function () {
    assert.strictEqual(la.normalizeDeclaredRate(0.99), 99);
    assert.strictEqual(la.normalizeDeclaredRate(1), 1);
    assert.strictEqual(la.normalizeDeclaredRate('99%'), 99);
    assert.strictEqual(la.normalizeDeclaredRate('lixo'), null);
    const frac = la.auditLanguages({
      source: { code: 'en-US', messages: { 'a.x': 'One', 'a.y': 'Two' } },
      languages: [{ code: 'pt-PT', messages: { 'a.x': 'Um', 'a.y': 'Dois' } }],
      declaredRates: { pt_PT: 0.99 }
    });
    assert.strictEqual(completionOf(frac, 'pt-PT').declaredPct, 99);
    assert.strictEqual(completionOf(frac, 'pt-PT').divergent, false);
  });
  check('declarado sem texto acessível é não confrontável, nunca medido', function () {
    const semTexto = la.auditLanguages({
      source: { code: 'en-US', messages: { 'a.x': 'One' } },
      languages: [{ code: 'pt-BR', messages: { 'a.x': 'Um' } }],
      declaredRates: { hu_HU: 100 }
    });
    const c = completionOf(semTexto, 'hu_HU');
    assert.strictEqual(c.measuredPct, null);
    assert.strictEqual(c.divergencePp, null);
    assert.strictEqual(c.divergent, false);
    assert.ok(/não confrontável/.test(c.note));
  });

  console.log('[D7] estratigrafia do resíduo + Jaccard');
  check('assignment 100% idêntico em pt-PT e nl-NL aparece na estratigrafia', function () {
    const sys = r.stratigraphy.systems.find(function (s) { return s.system === 'assignment'; });
    assert.strictEqual(sys.total, 10);
    assert.ok(sys.fullyIdenticalIn.indexOf('pt-PT') >= 0);
    assert.ok(sys.fullyIdenticalIn.indexOf('nl-NL') >= 0);
    assert.strictEqual(sys.fullyIdenticalIn.indexOf('pt-BR'), -1);
    assert.deepStrictEqual(sys.fullyAbsentIn, []);
  });
  check('Jaccard alto entre resíduos parecidos (pt-PT × nl-NL), baixo entre diferentes', function () {
    const pares = r.stratigraphy.jaccard;
    const parecido = pares.find(function (p) {
      return [p.a, p.b].sort().join() === 'nl-NL,pt-PT';
    });
    assert.ok(parecido.jaccard > 0.9, 'jaccard=' + parecido.jaccard);
    assert.strictEqual(parecido.intersection, 60);
    assert.strictEqual(parecido.union, 61);
    const diferente = pares.find(function (p) {
      return [p.a, p.b].sort().join() === 'da-DK,pt-PT';
    });
    assert.ok(diferente.jaccard < 0.2, 'jaccard=' + diferente.jaccard);
    /* Ordenado desc; pt-BR sem resíduo não entra em par nenhum. */
    for (let i = 1; i < pares.length; i++) {
      assert.ok(pares[i - 1].jaccard >= pares[i].jaccard);
    }
    assert.ok(!pares.some(function (p) { return p.a === 'pt-BR' || p.b === 'pt-BR'; }));
  });
  check('jaccard() e systemOfKey() diretos', function () {
    assert.strictEqual(la.jaccard(new Set(['a', 'b']), ['b', 'c']), 1 / 3);
    assert.strictEqual(la.jaccard([], []), 1);
    assert.strictEqual(la.jaccard(['a'], []), 0);
    assert.strictEqual(la.systemOfKey('assignment.reward.title'), 'assignment');
    assert.strictEqual(la.systemOfKey('level/tutorial_1'), 'level');
    assert.strictEqual(la.systemOfKey('menu_start'), 'menu');
    assert.strictEqual(la.systemOfKey('demo'), 'demo');
  });

  console.log('[D11] ausente ≠ idêntica ≠ vazia, por sistema');
  const d11 = la.auditLanguages({
    source: {
      code: 'en-US',
      messages: {
        'level.a': 'Level A', 'level.b': 'Level B',
        'level.c': 'Level C', 'level.d': 'Level D',
        'menu.a': 'Menu A', 'menu.b': 'Menu B',
        'menu.c': 'Menu C', 'menu.d': 'Menu D'
      }
    },
    languages: [{
      code: 'it-IT',
      messages: {
        /* level inteiro ausente; menu: 1 idêntica, 1 vazia, 2 traduzidas */
        'menu.a': 'Menu A',
        'menu.b': '   ',
        'menu.c': 'Menu C italiano',
        'menu.d': '  Menu D italiano  '
      }
    }]
  });
  check('contagens separadas: ausente 4, vazia 1, idêntica 1, traduzida 2', function () {
    const it = langOf(d11, 'it-IT');
    assert.strictEqual(it.absent, 4);
    assert.strictEqual(it.empty, 1);
    assert.strictEqual(it.identical, 1);
    assert.strictEqual(it.translated, 2);
    assert.strictEqual(it.present, 4);
    assert.strictEqual(it.absent + it.present, d11.totalKeys);
    assert.strictEqual(it.measuredCompletionPct, 25);
    assert.deepStrictEqual(it.absentKeys.sort(),
      ['level.a', 'level.b', 'level.c', 'level.d']);
    assert.deepStrictEqual(it.residueKeys, ['menu.a']);
  });
  check('sistema inteiro ausente visível por sistema e na estratigrafia', function () {
    const it = langOf(d11, 'it-IT');
    assert.strictEqual(it.bySystem.level.absent, 4);
    assert.strictEqual(it.bySystem.level.total, 4);
    assert.strictEqual(it.bySystem.menu.empty, 1);
    assert.strictEqual(it.bySystem.menu.identical, 1);
    const sys = d11.stratigraphy.systems.find(function (s) { return s.system === 'level'; });
    assert.deepStrictEqual(sys.fullyAbsentIn, ['it-IT']);
    assert.deepStrictEqual(sys.fullyIdenticalIn, []);
  });
  check('trim das pontas: espaço de ponta não vira tradução nem resíduo novo', function () {
    const trim = la.auditLanguages({
      source: { code: 'en-US', messages: { 'a.x': 'Hello', 'a.y': 'World' } },
      languages: [{ code: 'pt-BR', messages: { 'a.x': '  Hello  ', 'a.y': ' Mundo ' } }]
    });
    const pt = langOf(trim, 'pt-BR');
    assert.strictEqual(pt.identical, 1);
    assert.strictEqual(pt.translated, 1);
  });

  console.log('[D8] placeholder é código, classificado');
  const d8 = la.auditLanguages({
    source: {
      code: 'en-US',
      messages: {
        'prop.damage': 'Damage {} per second',
        'furnace.cycles': '{cycles} cycles left',
        'spire.time': 'Time {}s',
        'dome.repair': 'Repair {0} now',
        'furnace.add': 'Add | to the furnace',
        'furnace.add2': 'Put | here',
        'ui.hello': 'Hello there',
        'ui.reorder': '{name} has {count} items',
        'ui.sentence': 'Press {name} to continue',
        'ui.separator': 'Yes or no',
        'ui.mixed': 'Scale {.percent} of %s [tag] <b>bold</b>'
      }
    },
    languages: [{
      code: 'pt-BR',
      messages: {
        'prop.damage': 'Dano por segundo',
        'furnace.cycles': '{ciclos} ciclos restantes',
        'spire.time': 'Tempo {0}s',
        'dome.repair': 'Reparar {) agora',
        'furnace.add': 'Adicionar ao forno',
        'furnace.add2': 'Colocar | | aqui',
        'ui.hello': 'Olá {name}',
        'ui.reorder': '{count} itens com {name}',
        'ui.sentence': 'Pressione {name} para continuar',
        'ui.separator': 'Sim | não',
        'ui.mixed': '<b>negrito</b> [tag] %s de {.percent}'
      }
    }]
  });
  function phOf(key) {
    return d8.placeholders.filter(function (p) { return p.key === key; });
  }
  check('apagado: {} some sem sobra', function () {
    assert.strictEqual(phOf('prop.damage')[0].kind, 'apagado');
    assert.deepStrictEqual(phOf('prop.damage')[0].missing, ['{}']);
  });
  check('renomeado: {cycles} → {ciclos}', function () {
    const p = phOf('furnace.cycles')[0];
    assert.strictEqual(p.kind, 'renomeado');
    assert.deepStrictEqual(p.missing, ['{cycles}']);
    assert.deepStrictEqual(p.extra, ['{ciclos}']);
  });
  check('trocado: {} → {0} (e {0} → {1} direto)', function () {
    assert.strictEqual(phOf('spire.time')[0].kind, 'trocado');
    const direto = la.classifyPlaceholderDivergence('Hit {0}', 'Acerto {1}');
    assert.strictEqual(direto[0].kind, 'trocado');
  });
  check('digitado: {) é fragmento quebrado, consumindo o {0} que faltou', function () {
    const p = phOf('dome.repair')[0];
    assert.strictEqual(p.kind, 'digitado');
    assert.deepStrictEqual(p.extra, ['{)']);
    assert.deepStrictEqual(p.missing, ['{0}']);
    assert.strictEqual(phOf('dome.repair').length, 1, 'sem apagado duplicado');
  });
  check('pipe-apagado e pipe-duplicado', function () {
    assert.strictEqual(phOf('furnace.add')[0].kind, 'pipe-apagado');
    assert.strictEqual(phOf('furnace.add2')[0].kind, 'pipe-duplicado');
    const grudado = la.classifyPlaceholderDivergence('Add | here', 'Adicionar || aqui');
    assert.strictEqual(grudado[0].kind, 'pipe-duplicado');
  });
  check('divergente: placeholder inventado sem falta correspondente', function () {
    assert.strictEqual(phOf('ui.hello')[0].kind, 'divergente');
    assert.deepStrictEqual(phOf('ui.hello')[0].extra, ['{name}']);
  });
  check('legítimo preservado/reordenado não aparece; pipe sem pipe na fonte idem', function () {
    assert.deepStrictEqual(phOf('ui.reorder'), []);
    assert.deepStrictEqual(phOf('ui.sentence'), []);
    assert.deepStrictEqual(phOf('ui.separator'), []);
    assert.deepStrictEqual(phOf('ui.mixed'), []);
    assert.deepStrictEqual(
      la.classifyPlaceholderDivergence('Hello {name}', '{name}, olá'), []);
  });
  check('placeholderCounts por kind soma as entradas', function () {
    const soma = Object.values(d8.placeholderCounts).reduce(function (a, b) { return a + b; }, 0);
    assert.strictEqual(soma, d8.placeholders.length);
    assert.strictEqual(d8.placeholderCounts.renomeado, 1);
    assert.strictEqual(d8.placeholderCounts['pipe-apagado'], 1);
  });
  check('extractPlaceholdersDetailed reconhece os tipos', function () {
    const tokens = la.extractPlaceholdersDetailed(
      'Scale {.percent} {} {0} {name} %s [tag] <b>x</b> | fim');
    const kinds = tokens.map(function (t) { return t.kind; });
    assert.ok(kinds.indexOf('percentual') >= 0);
    assert.ok(kinds.indexOf('vazio') >= 0);
    assert.ok(kinds.indexOf('posicional') >= 0);
    assert.ok(kinds.indexOf('nomeado') >= 0);
    assert.ok(kinds.indexOf('printf') >= 0);
    assert.ok(kinds.indexOf('tag-colchete') >= 0);
    assert.ok(kinds.indexOf('tag-html') >= 0);
    assert.ok(kinds.indexOf('pipe-icone') >= 0);
    /* Pipe grudado em texto comum não é token. */
    assert.deepStrictEqual(la.extractPlaceholdersDetailed('sim|não'), []);
  });

  console.log('[D9] variantes irmãs com base honesta');
  check('pt-BR × pt-PT: base só onde ambas traduziram (39), caixa/pontuação separada', function () {
    const par = r.siblings.find(function (s) { return s.a === 'pt-BR' && s.b === 'pt-PT'; });
    assert.ok(par);
    assert.strictEqual(par.baseBothTranslated, 39);
    assert.strictEqual(par.identical, 10);
    assert.strictEqual(par.casePunctuationOnly, 5);
    assert.strictEqual(par.lexicalDivergent, 24);
    assert.strictEqual(par.identicalPct, 25.6);
    assert.strictEqual(par.lexicalPct, 61.5);
  });
  check('ambas idênticas à fonte não entram na base (resíduo não infla)', function () {
    const irmas = la.auditLanguages({
      source: {
        code: 'en-US',
        messages: { 'a.x': 'One', 'a.y': 'Two', 'a.z': 'Three', 'a.w': 'Four' }
      },
      languages: [
        { code: 'es-ES', messages: { 'a.x': 'Uno', 'a.y': 'Two', 'a.z': 'Tres', 'a.w': 'Cuatro' } },
        { code: 'es-419', messages: { 'a.x': 'Uno', 'a.y': 'Two', 'a.z': 'TRES!', 'a.w': 'Cuatro distinto' } },
        { code: 'fr-FR', messages: { 'a.x': 'Un', 'a.y': 'Deux', 'a.z': 'Trois', 'a.w': 'Quatre' } }
      ]
    });
    assert.strictEqual(irmas.siblings.length, 1, 'só o par es-ES × es-419');
    const par = irmas.siblings[0];
    assert.strictEqual(par.baseBothTranslated, 3, 'a.y idêntica à fonte fora da base');
    assert.strictEqual(par.identical, 1);
    assert.strictEqual(par.casePunctuationOnly, 1);
    assert.strictEqual(par.lexicalDivergent, 1);
  });

  console.log('[D10] mojibake e defeito de pipeline');
  const d10 = la.auditLanguages({
    source: {
      code: 'en-US',
      messages: {
        'options.rebind': 'Press a key…',
        'options.sound': 'Sound volume',
        'menu.title': 'Main menu'
      }
    },
    languages: [
      {
        code: 'pt-PT',
        messages: {
          'options.rebind': 'Prime uma teclaâ€¦',
          'options.sound': 'Volume do som',
          'menu.title': 'Menu principal'
        }
      },
      {
        code: 'hu-HU',
        messages: {
          'options.rebind': 'Nyomj egy gombotâ€¦',
          'options.sound': 'Hangerő',
          'menu.title': 'Főmenü'
        }
      },
      {
        code: 'pt-BR',
        messages: {
          'options.rebind': 'Pressione uma tecla…',
          'options.sound': 'Ação, coração, mãe, irmãs, você, SÃO PAULO',
          'menu.title': 'Menu principal'
        }
      }
    ]
  });
  check('â€¦ na mesma chave em pt-PT e hu-HU = pipelineSuspect', function () {
    const cruzado = d10.mojibakeByKey.find(function (m) { return m.key === 'options.rebind'; });
    assert.ok(cruzado);
    assert.strictEqual(cruzado.pipelineSuspect, true);
    assert.deepStrictEqual(cruzado.codes.sort(), ['hu-HU', 'pt-PT']);
    const entrada = d10.mojibake.find(function (m) { return m.code === 'pt-PT'; });
    assert.strictEqual(entrada.pattern, 'â€¦');
    assert.ok(entrada.sample.indexOf('â€¦') >= 0);
  });
  check('português legítimo sem flag (ã ç é, ÃO/ÃE/ÃS maiúsculos)', function () {
    assert.deepStrictEqual(
      la.detectMojibake('Ação, coração, mãe, irmãs, você, SÃO PAULO, pães'), []);
    assert.ok(!d10.mojibake.some(function (m) { return m.code === 'pt-BR'; }));
  });
  check('Ã©/Ã£/Ã§ e U+FFFD flagam', function () {
    assert.ok(la.detectMojibake('coraÃ§Ã£o').indexOf('Ã§') >= 0);
    assert.ok(la.detectMojibake('vocÃª').indexOf('Ãª') >= 0);
    assert.ok(la.detectMojibake('quebrado � aqui').indexOf('U+FFFD') >= 0);
  });

  console.log('[CSV] auditCsvTable multilíngue');
  check('keys,en,pt_BR,pt_PT monta fonte/línguas e audita', function () {
    const tabela = la.auditCsvTable({
      headers: ['keys', 'en', 'pt_BR', 'pt_PT'],
      rows: [
        ['menu.play', 'Play', 'Jogar', 'Jogar'],
        ['menu.quit', 'Quit', 'Sair', 'Quit'],
        ['level.start', 'Start level', 'Iniciar fase', undefined],
        ['level.end', 'End', '', 'Fim']
      ],
      declaredRates: { pt_PT: 99 }
    });
    assert.strictEqual(tabela.ok, true);
    assert.strictEqual(tabela.table.keyColumn, 'keys');
    assert.strictEqual(tabela.table.sourceCode, 'en');
    const ptPT = langOf(tabela, 'pt-PT');
    assert.strictEqual(ptPT.identical, 1);
    assert.strictEqual(ptPT.absent, 1, 'célula undefined = ausente, não vazia');
    assert.strictEqual(ptPT.translated, 2);
    assert.strictEqual(langOf(tabela, 'pt-BR').empty, 1, "célula '' = vazia");
    assert.strictEqual(completionOf(tabela, 'pt-PT').divergent, true);
  });
  check('headers por nome (English/Portuguese_Brazil) e rows como objetos', function () {
    const tabela = la.auditCsvTable({
      headers: ['key', 'English', 'Portuguese_Brazil', 'hu_HU'],
      rows: [{ key: 'a.x', English: 'One', Portuguese_Brazil: 'Um', hu_HU: 'Egy' }]
    });
    assert.strictEqual(tabela.ok, true);
    assert.strictEqual(tabela.table.sourceCode, 'en');
    assert.ok(langOf(tabela, 'pt-BR'));
    assert.ok(langOf(tabela, 'hu-HU'));
  });
  check('tabela que não é de línguas devolve ok:false sem inventar', function () {
    const nao = la.auditCsvTable({
      headers: ['nome', 'preco', 'estoque'],
      rows: [['cafe', '10', '3']]
    });
    assert.strictEqual(nao.ok, false);
    assert.ok(/não é tabela de línguas/.test(nao.message));
  });

  console.log('[limites] sampleLimit e entrada inválida');
  check('sampleLimit corta listas, nunca contagens', function () {
    const limitado = la.auditLanguages({
      source: { code: 'en-US', messages: { 'a.x': 'One', 'a.y': 'Two', 'a.z': 'Three' } },
      languages: [{ code: 'pt-PT', messages: { 'a.x': 'One', 'a.y': 'Two', 'a.z': 'Three' } }],
      sampleLimit: 2
    });
    const pt = langOf(limitado, 'pt-PT');
    assert.strictEqual(pt.identical, 3);
    assert.strictEqual(pt.residueKeys.length, 2);
    assert.ok(limitado.notes.some(function (n) { return /sampleLimit=2/.test(n); }));
  });
  check('fonte sem mensagens devolve ok:false', function () {
    assert.strictEqual(la.auditLanguages({}).ok, false);
    assert.strictEqual(la.auditLanguages({ source: { code: 'en-US' } }).ok, false);
  });
  check('notes declaram bases e limites em pt-BR', function () {
    assert.ok(r.notes.length >= 5);
    assert.ok(r.notes.some(function (n) { return /totalKeys=100/.test(n); }));
    assert.ok(r.notes.some(function (n) { return /ausente.*vazia.*idêntica/.test(n); }));
  });

  console.log('\n' + passed + '/' + total + ' testes PASS');
  process.exitCode = passed === total ? 0 : 1;
}

main();

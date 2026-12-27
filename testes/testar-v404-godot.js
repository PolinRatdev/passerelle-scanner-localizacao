'use strict';
/* Testes v4.0.4 — frente Godot gettext/índice (Lucie David,
   Engenharia): H1 .po no índice do .pck (pt_BR ≠ pt_PT, cz/es_XL
   sem inventar locale, edited_english.po candidato a morto),
   H2 registro do projeto aceitando .po/.csv/.translation com
   confronto registrada × morta por língua e por arquivo,
   H4 parser gettext puro defensivo (cabeçalho, multilinha,
   escapes, fuzzy, obsoletas #~ fora da contagem, duplicatas,
   vazias/idênticas/mascaradas, tetos, degradação honesta),
   H5 counts.gdc ao lado de counts.gd,
   H6 fonte seguindo .import até .fontdata/.res provado.
   Fixtures 100% sintéticas — nenhum texto/arquivo de jogo real
   (a estrutura tipo Halls of Torment é imitada: translation/*.po
   registrados + edited_english.po morto na raiz).
   Uso: node testes/testar-v404-godot.js (sai 1 se falhar).
   A ligação no package.json é da coordenação. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const crypto = require('crypto');
const godotPck = require('../src/godot-pck');
const gettextPo = require('../src/gettext-po');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v404-godot-'));
let total = 0, passed = 0;
function check(name, fn) {
  total++;
  try { fn(); passed++; console.log('  PASS ' + name); }
  catch (e) { console.log('  FAIL ' + name + ' — ' + e.message); }
}
function codes(analysis) {
  return analysis.languages.map(function (l) { return l.code; });
}
function byLocale(analysis, locale) {
  return analysis.languages.find(function (l) { return l.locale === locale; });
}

/* ---------- H1: .po no índice ---------- */
console.log('[H1] .po no índice: línguas, candidatos, counts.po');
const hallsLike = godotPck.analyzePckEntries([
  { path: 'translation/cz.po' },
  { path: 'translation/de.po' },
  { path: 'translation/en_US.po' },
  { path: 'translation/es_ES.po' },
  { path: 'translation/es_XL.po' },
  { path: 'translation/fr.po' },
  { path: 'translation/pt_BR.po' },
  { path: 'translation/pt_PT.po' },
  { path: 'translation/zh_CN.po' },
  { path: 'edited_english.po' },
  { path: 'main.gdc' },
  { path: 'ui/menu.gdc' },
  { path: 'fonts/ja.fontdata' }
]);
check('pt-BR ≠ pt-PT pelos .po, source po, sources [po]', function () {
  assert.ok(codes(hallsLike).indexOf('pt-BR') >= 0, codes(hallsLike).join(','));
  assert.ok(codes(hallsLike).indexOf('pt-PT') >= 0);
  const ptBr = byLocale(hallsLike, 'pt_BR');
  assert.strictEqual(ptBr.source, 'po');
  assert.deepStrictEqual(ptBr.sources, ['po']);
  assert.deepStrictEqual(ptBr.files, ['translation/pt_BR.po']);
});
check('cz continua cz e es_XL continua es_XL (sem inventar locale)', function () {
  assert.ok(byLocale(hallsLike, 'cz'), JSON.stringify(hallsLike.languages));
  assert.strictEqual(byLocale(hallsLike, 'cz').code, 'cz');
  assert.ok(byLocale(hallsLike, 'es_XL'));
  assert.strictEqual(byLocale(hallsLike, 'es_XL').code, 'es-XL');
  assert.ok(!byLocale(hallsLike, 'cs'));
  assert.ok(!byLocale(hallsLike, 'es_419'));
});
check('edited_english.po: em poFiles e candidato, nenhuma língua inventada', function () {
  assert.strictEqual(hallsLike.poFiles.length, 10);
  assert.ok(hallsLike.poFiles.indexOf('edited_english.po') >= 0);
  assert.deepStrictEqual(hallsLike.unregisteredPoCandidates,
    ['edited_english.po']);
  assert.strictEqual(hallsLike.languages.length, 9);
});
check('counts.po ao lado dos atuais; counts.gdc (H5), gd só .gd', function () {
  assert.deepStrictEqual(hallsLike.counts, {
    translation: 0, po: 10, csv: 0, gd: 0, gdc: 2, fontdata: 1,
    gdextension: 0, total: 13
  });
});
check('.po sem locale em pasta de tradução também é candidato', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'translation/english.po' },
    { path: 'translation/main.po' },
    { path: 'translation/to_do.po' },
    { path: 'translation/fr.po' }
  ]);
  assert.deepStrictEqual(codes(a), ['fr']);
  assert.deepStrictEqual(a.unregisteredPoCandidates.slice().sort(),
    ['translation/english.po', 'translation/main.po', 'translation/to_do.po']);
});
check('.po com locale fora de pasta de tradução: língua E candidato', function () {
  const a = godotPck.analyzePckEntries([{ path: 'pt_BR.po' }]);
  assert.deepStrictEqual(codes(a), ['pt-BR']);
  assert.deepStrictEqual(a.unregisteredPoCandidates, ['pt_BR.po']);
});
check('padrões de nome .po: pasta de locale, prefixo, caixa, .PO', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'locales/pt_BR/messages.po' },
    { path: 'i18n/texts_es_419.po' },
    { path: 'translation/PT_br.po' },
    { path: 'translation/fr_FR.PO' },
    { path: 'gettext/de.po' }
  ]);
  assert.deepStrictEqual(codes(a).sort(),
    ['de', 'es-419', 'fr-FR', 'pt-BR']);
  assert.deepStrictEqual(a.unregisteredPoCandidates, []);
  assert.strictEqual(byLocale(a, 'pt_BR').files.length, 2);
});
check('mesma língua em .translation e .po: um registro, dois sources', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'translation/pt_BR.po' },
    { path: 'loc/localization_pt_BR.pt_BR.translation' }
  ]);
  assert.strictEqual(a.languages.length, 1);
  assert.strictEqual(a.languages[0].source, 'translation');
  assert.deepStrictEqual(a.languages[0].sources.slice().sort(),
    ['po', 'translation']);
  assert.strictEqual(a.languages[0].files.length, 2);
});
check('.po cifrado conta (nome é evidência); remoção não conta', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'translation/pt_BR.po', encrypted: true },
    { path: 'translation/el_GR.po', removal: true },
    { path: 'edited_english.po', removal: true }
  ]);
  assert.deepStrictEqual(codes(a), ['pt-BR']);
  assert.strictEqual(a.counts.po, 1);
  assert.deepStrictEqual(a.unregisteredPoCandidates, []);
  assert.strictEqual(a.counts.total, 3);
});
check('regressão D1: .translation segue igual (source/sources/counts)', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'loc/localization_pt_BR.pt_BR.translation' },
    { path: 'loc/localization.csv' },
    { path: 'main.gd' },
    { path: 'main.gdshader' }
  ]);
  assert.deepStrictEqual(codes(a), ['pt-BR']);
  assert.strictEqual(a.languages[0].source, 'translation');
  assert.deepStrictEqual(a.languages[0].sources, ['translation']);
  assert.strictEqual(a.counts.translation, 1);
  assert.strictEqual(a.counts.gd, 1); /* .gdshader não é .gd */
  assert.strictEqual(a.counts.gdc, 0);
  assert.deepStrictEqual(a.localizationCsvs, ['loc/localization.csv']);
});

/* ---------- H2: registro do projeto ---------- */
console.log('[H2] registro aceita .po/.csv/.translation e confronta');
const projectText = [
  '[internationalization]',
  'locale/translations=PackedStringArray("res://translation/pt_BR.po", ' +
    '"res://translation/pt_PT.po", "res://translation/cz.po", ' +
    '"res://translation/es_XL.po", "res://loc/localization.csv", ' +
    '"res://loc/fr_FR.translation")',
  'locale/translations_pot_files=PackedStringArray("res://ui/menu.tscn", ' +
    '"res://translation/fantasma.po")',
  'locale/locale_filter=PackedStringArray("pt_BR", "cz", "es_XL")',
  'outra/chave="res://dados/tabela.csv"',
  ''
].join('\n');
const registered = godotPck.parseProjectTranslations(projectText);
check('registeredPaths/Locales dos três formatos, cz/es_XL preservados', function () {
  assert.deepStrictEqual(registered.registeredLocales,
    ['pt_BR', 'pt_PT', 'cz', 'es_XL', 'fr_FR']);
  assert.strictEqual(registered.registeredPaths.length, 6);
  assert.ok(registered.registeredPaths.indexOf('res://translation/cz.po') >= 0);
  assert.strictEqual(registered.registryRead, true);
});
check('pot_files e outra chave não viram registro; locale_filter lê cz', function () {
  assert.ok(!registered.registeredPaths.some(function (p) {
    return /fantasma|tabela/.test(p);
  }), registered.registeredPaths.join(','));
  assert.deepStrictEqual(registered.localeFilter, ['pt_BR', 'cz', 'es_XL']);
});
check('atribuição multilinha PackedStringArray fecha no parêntese', function () {
  const text = 'locale/translations=PackedStringArray(\n' +
    '"res://translation/pt_BR.po",\n"res://translation/de.po")\n' +
    'locale/fallback="en"\noutra="res://x/y.po"\n';
  const r = godotPck.parseProjectTranslations(text);
  assert.deepStrictEqual(r.registeredLocales, ['pt_BR', 'de']);
});
check('strings do project.binary: .po conta, CSV genérico não', function () {
  const strings = [
    'internationalization', 'locale/translations',
    'res://translation/pt_BR.po', 'res://translation/cz.po',
    'res://dados/tabela.csv', 'res://loc/localization.csv',
    'res://translation/messages.pot', 'res://translation/pt_BR.po.import'
  ];
  const r = godotPck.parseProjectTranslations(strings.join('\n'));
  assert.deepStrictEqual(r.registeredLocales, ['pt_BR', 'cz']);
  assert.deepStrictEqual(r.registeredPaths, [
    'res://translation/pt_BR.po', 'res://translation/cz.po',
    'res://loc/localization.csv'
  ]);
  assert.strictEqual(r.registryRead, true);
});
check('sem evidência: vazio e registryRead false, sem inventar', function () {
  assert.deepStrictEqual(godotPck.parseProjectTranslations(''), {
    registeredLocales: [], registeredPaths: [], localeFilter: [],
    registryRead: false
  });
  assert.deepStrictEqual(godotPck.parseProjectTranslations(null)
    .registeredLocales, []);
});
check('registro lido e vazio é fato: registryRead true, listas vazias', function () {
  const r = godotPck.parseProjectTranslations(
    'locale/translations=PackedStringArray()\n');
  assert.deepStrictEqual(r.registeredPaths, []);
  assert.strictEqual(r.registryRead, true);
});
check('confronto: registrada × morta por língua e por arquivo', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'translation/pt_BR.po' },
    { path: 'translation/cz.po' },
    { path: 'translation/el_GR.po' },
    { path: 'edited_english.po' },
    { path: 'loc/localization.csv' }
  ]);
  const r = godotPck.confrontRegistered(a, registered);
  const status = {};
  r.languages.forEach(function (l) { status[l.locale] = l.status; });
  assert.strictEqual(status.pt_BR, 'registrada');
  assert.strictEqual(status.cz, 'registrada');
  assert.strictEqual(status.el_GR, 'morta');
  assert.deepStrictEqual(r.deadLocales, ['el_GR']);
  assert.deepStrictEqual(r.deadFiles.slice().sort(),
    ['edited_english.po', 'translation/el_GR.po']);
  assert.deepStrictEqual(r.deadPoCandidates, ['edited_english.po']);
  /* CSV-fonte presente nunca sai morto; registrado ausente é fato. */
  assert.ok(r.deadFiles.indexOf('loc/localization.csv') < 0);
  assert.ok(r.missingFiles.indexOf('res://translation/pt_PT.po') >= 0);
  assert.ok(r.missingFiles.indexOf('res://loc/localization.csv') < 0);
  assert.deepStrictEqual(r.missingLocales.slice().sort(),
    ['es_XL', 'fr_FR', 'pt_PT']);
  assert.strictEqual(r.registryRead, true);
});
check('sem registro legível: registro-nao-lido, nenhuma morta inventada', function () {
  const r = godotPck.confrontRegistered(hallsLike, null);
  assert.strictEqual(r.registryRead, false);
  assert.deepStrictEqual(r.deadLocales, []);
  assert.deepStrictEqual(r.deadFiles, []);
  assert.deepStrictEqual(r.deadPoCandidates, []);
  assert.ok(r.languages.every(function (l) {
    return l.status === 'registro-nao-lido';
  }));
});
check('registro vazio lido: tudo morto de verdade (língua e arquivo)', function () {
  const empty = godotPck.parseProjectTranslations(
    'locale/translations=PackedStringArray()\n');
  const r = godotPck.confrontRegistered(hallsLike, empty);
  assert.strictEqual(r.registeredCount, 0);
  assert.strictEqual(r.deadLocales.length, 9);
  assert.strictEqual(r.deadFiles.length, 10);
  assert.deepStrictEqual(r.deadPoCandidates, ['edited_english.po']);
});
check('confronto só com locales (lista): língua sim, arquivo não inventa', function () {
  const r = godotPck.confrontRegistered(hallsLike, ['pt-BR', 'cz']);
  assert.strictEqual(r.registeredCount, 2);
  assert.ok(r.deadLocales.indexOf('pt_PT') >= 0);
  assert.deepStrictEqual(r.deadFiles, []);
});

/* ---------- H4: parser gettext ---------- */
console.log('[H4] parser .po: cabeçalho, estados, fósseis, tetos');
const PO_PT = [
  '# comentário do tradutor',
  'msgid ""',
  'msgstr ""',
  '"Project-Id-Version: jogo-sintetico 1.0\\n"',
  '"Language: pt_BR\\n"',
  '"Content-Type: text/plain; charset=UTF-8\\n"',
  '',
  '#: ui/menu.gd:10',
  'msgid "Play"',
  'msgstr "Jogar"',
  '',
  'msgid "Settings"',
  'msgstr ""',
  '',
  'msgid "MENU"',
  'msgstr "MENU"',
  '',
  'msgid "Long sentence about the old tower"',
  'msgstr "##### ######## ##### ### ### #####"',
  '',
  '#, fuzzy',
  'msgid "Continue"',
  'msgstr "Continuar"',
  '',
  'msgctxt "botao"',
  'msgid "Open"',
  'msgstr "Abrir"',
  '',
  'msgctxt "porta"',
  'msgid "Open"',
  'msgstr "Aberta"',
  '',
  '#~ msgid "Removed quest"',
  '#~ msgstr "Missao removida"',
  '',
  '#~ msgid "Another fossil"',
  '#~ msgstr ""',
  ''
].join('\n');
check('cabeçalho: declaredLocale pt_BR, header, fora das contagens', function () {
  const r = gettextPo.parseGettextPo(PO_PT);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.declaredLocale, 'pt_BR');
  assert.strictEqual(r.declaredLocaleNormalized, 'pt_BR');
  assert.strictEqual(r.header['Project-Id-Version'], 'jogo-sintetico 1.0');
  assert.strictEqual(r.headerFuzzy, false);
});
check('contagens: únicas, vazia, idêntica, mascarada, fuzzy, fósseis', function () {
  const r = gettextPo.parseGettextPo(PO_PT);
  assert.strictEqual(r.uniqueKeys, 7); /* Open ×2 ctx = 2 chaves */
  assert.strictEqual(r.totalMessages, 7);
  assert.strictEqual(r.emptyCount, 1);
  assert.strictEqual(r.identicalCount, 1);
  assert.strictEqual(r.maskedCount, 1);
  assert.strictEqual(r.fuzzyCount, 1);
  assert.strictEqual(r.filledCount, 6);
  assert.strictEqual(r.translatedCount, 4);
  assert.strictEqual(r.obsoleteCount, 2);
  assert.strictEqual(r.messages.length, 7);
  assert.ok(!r.messages.some(function (m) { return m.msgid === ''; }));
  assert.ok(!r.messages.some(function (m) {
    return /Removed|fossil/.test(m.msgid);
  }));
});
check('declaredLocale preserva cz/es_XL e vazio vira null', function () {
  const mk = function (lang) {
    return 'msgid ""\nmsgstr "Language: ' + lang + '\\n"\n\n' +
      'msgid "Play"\nmsgstr "X"\n';
  };
  assert.strictEqual(gettextPo.parseGettextPo(mk('cz')).declaredLocale, 'cz');
  assert.strictEqual(gettextPo.parseGettextPo(mk('es_XL')).declaredLocale, 'es_XL');
  assert.strictEqual(gettextPo.parseGettextPo(mk('pt-BR'))
    .declaredLocaleNormalized, 'pt_BR');
  assert.strictEqual(gettextPo.parseGettextPo(mk('')).declaredLocale, null);
});
check('cabeçalho fuzzy residual é declarado, não conta como fuzzy', function () {
  const po = '#, fuzzy\nmsgid ""\nmsgstr "Language: hu\\n"\n\n' +
    'msgid "Play"\nmsgstr "Jatszas"\n';
  const r = gettextPo.parseGettextPo(po);
  assert.strictEqual(r.headerFuzzy, true);
  assert.strictEqual(r.fuzzyCount, 0);
});
check('multilinha e escapes: concatenação, \\n, aspas, barra, tab', function () {
  const po = 'msgid ""\nmsgstr "Language: pt_BR\\n"\n\n' +
    'msgid "First line\\n"\n"second \\"quoted\\" line"\n' +
    'msgstr "Primeira\\n"\n"segunda\\tcom tab e barra \\\\" \n';
  const r = gettextPo.parseGettextPo(po);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.messages[0].msgid, 'First line\nsecond "quoted" line');
  assert.strictEqual(r.messages[0].msgstr, 'Primeira\nsegunda\tcom tab e barra \\');
});
check('plural: msgid_plural/msgstr[n] contados e alinháveis', function () {
  const po = 'msgid ""\nmsgstr "Language: pt_BR\\n"\n\n' +
    'msgid "one coin"\nmsgid_plural "%d coins"\n' +
    'msgstr[0] "uma moeda"\nmsgstr[1] "%d moedas"\n';
  const r = gettextPo.parseGettextPo(po);
  assert.strictEqual(r.uniqueKeys, 1);
  assert.strictEqual(r.pluralCount, 1);
  assert.strictEqual(r.translatedCount, 1);
  assert.deepStrictEqual(r.messages[0].msgstrForms,
    ['uma moeda', '%d moedas']);
  assert.strictEqual(r.messages[0].msgidPlural, '%d coins');
});
check('duplicatas declaradas: 1ª ocorrência manda nas contagens', function () {
  const po = 'msgid ""\nmsgstr "Language: de\\n"\n\n' +
    'msgid "Play"\nmsgstr "Spielen"\n\n' +
    'msgid "Play"\nmsgstr ""\n\n' +
    'msgid "Play"\nmsgstr "Spielen"\n';
  const r = gettextPo.parseGettextPo(po);
  assert.strictEqual(r.uniqueKeys, 1);
  assert.strictEqual(r.totalMessages, 3);
  assert.strictEqual(r.duplicateKeys, 1);
  assert.strictEqual(r.duplicateCount, 2);
  assert.deepStrictEqual(r.duplicates, ['Play']);
  assert.strictEqual(r.emptyCount, 0);
  assert.strictEqual(r.messages.length, 1);
  assert.ok(r.warnings.length > 0);
});
check('máscara conservadora: formato/nome/curto não viram máscara', function () {
  const isMasked = gettextPo.isMaskedText;
  assert.strictEqual(isMasked('##### ########', 'Long sentence here'), true);
  assert.strictEqual(isMasked('[color=red]#####[/color] {p1}',
    '[color=red]Danger[/color] {p1}'), true);
  assert.strictEqual(isMasked('%0.2f/s', '%0.2f/s'), false);
  assert.strictEqual(isMasked('100%', '100%'), false);
  assert.strictEqual(isMasked('MENU', 'MENU'), false);
  assert.strictEqual(isMasked('###', '###'), false);
  assert.strictEqual(isMasked('##', 'HP'), false);
  assert.strictEqual(isMasked('Jogar', 'Play'), false);
  assert.strictEqual(isMasked('', 'Play'), false);
});
check('teto de mensagens: lista trunca, contagem continua exata', function () {
  let po = 'msgid ""\nmsgstr "Language: fr\\n"\n\n';
  for (let i = 0; i < 10; i++) {
    po += 'msgid "key ' + i + '"\nmsgstr "valeur ' + i + '"\n\n';
  }
  const r = gettextPo.parseGettextPo(po, { maxMessages: 3 });
  assert.strictEqual(r.uniqueKeys, 10);
  assert.strictEqual(r.messages.length, 3);
  assert.strictEqual(r.messagesTruncated, true);
});
check('degradação: grande, binário, lixo e tipo errado sem lançar', function () {
  const big = gettextPo.parseGettextPo('msgid "x"\nmsgstr "y"\n',
    { maxBytes: 4 });
  assert.strictEqual(big.ok, false);
  assert.ok(/teto/.test(big.error), big.error);
  const bin = gettextPo.parseGettextPo(Buffer.from([0x00, 0x9f, 0xff, 0x01]));
  assert.strictEqual(bin.ok, false);
  assert.ok(bin.error.length > 10);
  const junk = gettextPo.parseGettextPo('isto nao e um po\nso texto solto\n');
  assert.strictEqual(junk.ok, false);
  assert.strictEqual(gettextPo.parseGettextPo(null).ok, false);
  assert.strictEqual(gettextPo.parseGettextPo(42).ok, false);
});
check('vazio é lido como vazio; Latin-1 com msgid é declarado', function () {
  const empty = gettextPo.parseGettextPo('');
  assert.strictEqual(empty.ok, true);
  assert.strictEqual(empty.uniqueKeys, 0);
  const latin = Buffer.from(
    'msgid ""\nmsgstr "Language: pt_BR\\n"\n\nmsgid "Cafe"\n' +
    'msgstr "Caf\xe9"\n', 'latin1');
  const r = gettextPo.parseGettextPo(latin);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.encoding, 'latin1');
  assert.strictEqual(r.messages[0].msgstr, 'Café');
});
check('malformado parcial degrada com aviso, entradas boas sobrevivem', function () {
  const po = 'msgid ""\nmsgstr "Language: it\\n"\n\n' +
    'msgid "Play"\nmsgstr "Gioca"\n\n' +
    'linha quebrada aqui\n' +
    'msgid "Broken\nmsgstr "x"\n';
  const r = gettextPo.parseGettextPo(po);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.uniqueKeys, 1);
  assert.ok(r.malformedCount >= 1);
});
check('reexportado em godot-pck p/ integração (parseGettextPo/isMaskedText)', function () {
  assert.strictEqual(godotPck.parseGettextPo, gettextPo.parseGettextPo);
  assert.strictEqual(godotPck.isMaskedText, gettextPo.isMaskedText);
});

/* ---------- H6: fontes via .import ---------- */
console.log('[H6] fonte segue .import até .fontdata/.res provado');
check('destino .res com hash casa pelo nome do .import de fonte', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'fonts/principal.ttf.import' },
    { path: '.godot/imported/principal.ttf-0123456789abcdef0123456789abcdef.res' },
    { path: 'fonts/ja.fontdata' },
    { path: 'data/personagem.res' }
  ]);
  assert.deepStrictEqual(a.fontFiles, [
    '.godot/imported/principal.ttf-0123456789abcdef0123456789abcdef.res',
    'fonts/ja.fontdata'
  ]);
  const detail = a.fontDetails[0];
  assert.strictEqual(detail.kind, 'res');
  assert.strictEqual(detail.evidence, 'import-nome');
  assert.strictEqual(detail.sourceImport, 'fonts/principal.ttf.import');
  assert.strictEqual(a.counts.fontdata, 1);
});
check('.res sem evidência não vira fonte; import de textura não prova', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'data/personagem.res' },
    { path: 'textures/hero.png.import' },
    { path: '.godot/imported/hero.png-0123456789abcdef.res' },
    { path: 'fonts/ausente.ttf.import' }
  ]);
  assert.deepStrictEqual(a.fontFiles, []);
  assert.deepStrictEqual(a.fontDetails, []);
});
check('conteúdo do .import manda: dest_files exato, evidence conteúdo', function () {
  const importText = [
    '[remap]',
    'importer="font_data_dynamic"',
    'type="FontFile"',
    'path="res://.godot/imported/titulo.ttf-abcdef0123456789.res"',
    '',
    '[deps]',
    'source_file="res://fonts/titulo.ttf"',
    'dest_files=["res://.godot/imported/titulo.ttf-abcdef0123456789.res"]',
    ''
  ].join('\n');
  const a = godotPck.analyzePckEntries([
    { path: 'fonts/titulo.ttf.import' },
    { path: '.godot/imported/titulo.ttf-abcdef0123456789.res' }
  ], { importTexts: { 'fonts/titulo.ttf.import': importText } });
  assert.strictEqual(a.fontDetails.length, 1);
  assert.strictEqual(a.fontDetails[0].evidence, 'import-conteudo');
  assert.strictEqual(a.fontDetails[0].kind, 'res');
});
check('readImportText sob demanda; erro do callback cai p/ nome', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'fonts/titulo.otf.import' },
    { path: '.godot/imported/titulo.otf-abcdef0123456789.fontdata' }
  ], { readImportText: function () { throw new Error('ilegível'); } });
  assert.strictEqual(a.fontFiles.length, 1);
  assert.strictEqual(a.fontDetails[0].evidence, 'import-nome');
  assert.strictEqual(a.fontDetails[0].kind, 'fontdata');
});
check('.remap de fonte e irmão de mesmo stem também provam destino', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'fonts/serifa.ttf.remap' },
    { path: '.godot/imported/serifa.ttf-abcdef0123456789.res' },
    { path: 'fonts/mono.woff2.import' },
    { path: 'fonts/mono.res' },
    { path: 'outra/mono.res' }
  ]);
  assert.deepStrictEqual(a.fontFiles, [
    '.godot/imported/serifa.ttf-abcdef0123456789.res',
    'fonts/mono.res'
  ]);
  assert.strictEqual(a.fontDetails[0].evidence, 'remap-nome');
  assert.strictEqual(a.fontDetails[1].evidence, 'import-nome-irmao');
});
check('parseGodotImport puro: campos, dest_files, lixo degrada vazio', function () {
  const parsed = godotPck.parseGodotImport(
    '[remap]\nimporter="texture"\ntype="CompressedTexture2D"\n' +
    '[deps]\nsource_file="res://a/b.png"\n' +
    'dest_files=["res://.godot/imported/b.png-0123456789abcdef.ctex"]\n');
  assert.strictEqual(parsed.importer, 'texture');
  assert.strictEqual(parsed.sourceFile, 'a/b.png');
  assert.deepStrictEqual(parsed.destFiles,
    ['.godot/imported/b.png-0123456789abcdef.ctex']);
  assert.deepStrictEqual(godotPck.parseGodotImport(null).destFiles, []);
  assert.deepStrictEqual(godotPck.parseGodotImport('lixo').destFiles, []);
});
check('fonte crua e .fontdata seguem em fontFiles (regressão)', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'fonts/crua.ttf' },
    { path: 'fonts/dados.fontdata' }
  ]);
  assert.deepStrictEqual(a.fontFiles, ['fonts/crua.ttf', 'fonts/dados.fontdata']);
  assert.strictEqual(a.fontDetails[0].evidence, 'extensao');
  assert.strictEqual(a.counts.fontdata, 1);
});

/* ---------- ponta a ponta: .pck sintético com .po ---------- */
console.log('[H1+H4] .pck sintético: índice, leitura sob teto, parse');
function buildPckV2(entries) {
  const headerSize = 20 + 12 + 64;
  const prepared = entries.map(function (e) {
    return { path: e.path, data: Buffer.from(e.data, 'utf8') };
  });
  const dirSize = 4 + prepared.reduce(function (sum, e) {
    return sum + 4 + Math.ceil(Buffer.byteLength(e.path) / 4) * 4 + 36;
  }, 0);
  const fileBase = headerSize + dirSize;
  const dirParts = [];
  const count = Buffer.alloc(4);
  count.writeUInt32LE(prepared.length, 0);
  dirParts.push(count);
  let cumulative = 0;
  for (const e of prepared) {
    const rawPath = Buffer.from(e.path, 'utf8');
    const pad = (4 - (rawPath.length % 4)) % 4;
    const field = Buffer.alloc(4 + rawPath.length + pad);
    field.writeUInt32LE(rawPath.length, 0);
    rawPath.copy(field, 4);
    const fixed = Buffer.alloc(36);
    fixed.writeBigUInt64LE(BigInt(cumulative), 0);
    fixed.writeBigUInt64LE(BigInt(e.data.length), 8);
    crypto.createHash('md5').update(e.data).digest().copy(fixed, 16);
    dirParts.push(field, fixed);
    cumulative += e.data.length;
  }
  const header = Buffer.alloc(headerSize);
  header.write('GDPC', 0, 'latin1');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(4, 8);
  header.writeUInt32LE(3, 12);
  header.writeUInt32LE(1, 16);
  header.writeUInt32LE(0, 20);
  header.writeBigUInt64LE(BigInt(fileBase), 24);
  return Buffer.concat([header].concat(dirParts)
    .concat(prepared.map(function (e) { return e.data; })));
}
const pckPath = path.join(tmp, 'sintetico.pck');
fs.writeFileSync(pckPath, buildPckV2([
  { path: 'translation/pt_BR.po', data: PO_PT },
  { path: 'translation/pt_PT.po', data: PO_PT.replace('pt_BR', 'pt_PT') },
  { path: 'edited_english.po', data: PO_PT },
  { path: 'project.binary', data: 'locale/translations\0' +
    'res://translation/pt_BR.po\0res://translation/pt_PT.po\0' },
  { path: 'main.gdc', data: 'GDSC-falso' }
]));
check('índice do .pck: línguas .po, candidato, gdc, registro binário', function () {
  const parsed = godotPck.parsePckIndex(pckPath);
  assert.strictEqual(parsed.ok, true, parsed.error);
  const a = godotPck.analyzePckEntries(parsed.entries);
  assert.deepStrictEqual(codes(a).sort(), ['pt-BR', 'pt-PT']);
  assert.deepStrictEqual(a.unregisteredPoCandidates, ['edited_english.po']);
  assert.strictEqual(a.counts.po, 3);
  assert.strictEqual(a.counts.gdc, 1);
  const proj = parsed.entries.find(function (e) {
    return e.path === 'project.binary';
  });
  const strings = godotPck.extractPrintableStrings(
    godotPck.readPckEntry(pckPath, proj));
  const reg = godotPck.parseProjectTranslations(strings.join('\n'));
  const r = godotPck.confrontRegistered(a, reg);
  assert.strictEqual(r.registeredCount, 2);
  assert.deepStrictEqual(r.deadPoCandidates, ['edited_english.po']);
  assert.deepStrictEqual(r.deadLocales, []);
});
check('ler .po do índice sob teto e parsear: esforço exato sintético', function () {
  const parsed = godotPck.parsePckIndex(pckPath);
  const entry = parsed.entries.find(function (e) {
    return e.path === 'translation/pt_BR.po';
  });
  const buf = godotPck.readPckEntry(pckPath, entry);
  const r = godotPck.parseGettextPo(buf);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.uniqueKeys, 7);
  assert.strictEqual(r.declaredLocale, 'pt_BR');
  assert.strictEqual(godotPck.readPckEntry(pckPath, entry,
    { maxBytes: 8 }), null);
});

console.log('\n' + passed + '/' + total + ' testes PASS');
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignora */ }
process.exitCode = passed === total ? 0 : 1;

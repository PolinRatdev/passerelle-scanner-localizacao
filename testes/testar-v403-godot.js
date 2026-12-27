'use strict';
/* Testes v4.0.3 — frente Godot .pck (Manon Laurent, Engenharia):
   D1 diretório GDPC lido sem extrair (línguas .translation com
   pt_BR ≠ pt_PT, CSV de localização, .fontdata, contagens),
   registro do projeto confrontado (registrada × morta ×
   registro-nao-lido), diretório/entrada cifrados declarados,
   formatos 0/1/3/4, PCK embutido em executável, degradação honesta
   de truncado/magic errado/formato futuro.
   Fixtures 100% sintéticas construídas aqui em tmp — nenhum arquivo
   de jogo real (o tipo Dome Keeper é imitado pela estrutura:
   36 .translation, 34 registradas, el_GR/hr_HR mortas).
   Uso: node testes/testar-v403-godot.js (sai 1 se falhar).
   A ligação no package.json é da coordenadora. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const crypto = require('crypto');
const godotPck = require('../src/godot-pck');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v403-godot-'));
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
  return p;
}

/* ---------- construtor sintético de PCK ---------- */
/* entries: [{ path, data (Buffer|string), flags }]
   opts: { format, version:[major,minor,patch], packFlags,
     padding: 'pad'|'none'|'included', prefix: Buffer (exe hospedeiro),
     directoryAtEnd, corruptDirectory, magic, fileCountOverride }
   Layout espelha o Godot: cabeçalho, diretório, dados com
   file_base no início dos dados (formato ≥2); formato 3 pode pôr o
   diretório no fim via directory_offset. */
function buildPck(entries, opts) {
  opts = opts || {};
  const format = opts.format == null ? 2 : opts.format;
  const version = opts.version || [4, 2, 2];
  const packFlags = opts.packFlags || 0;
  const padding = opts.padding || 'pad';
  const prefix = opts.prefix || Buffer.alloc(0);
  const salt = format === 4 && (packFlags & 1) && (packFlags & 4) ? 32 : 0;
  const headerSize = 4 + 4 + 12 + (format >= 2 ? 12 : 0) +
    (format >= 3 ? 8 : 0) + salt + 64;
  const prepared = entries.map(function (e) {
    return {
      path: e.path,
      data: Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data == null ? '' : e.data)),
      flags: e.flags || 0
    };
  });
  function pathFieldSize(p) {
    const len = Buffer.byteLength(p, 'utf8');
    if (padding === 'none') return 4 + len;
    return 4 + Math.ceil(len / 4) * 4; /* 'pad' e 'included' ocupam igual */
  }
  const dirSize = 4 + prepared.reduce(function (sum, e) {
    return sum + pathFieldSize(e.path) + 8 + 8 + 16 + (format >= 2 ? 4 : 0);
  }, 0);
  const dataSize = prepared.reduce(function (sum, e) { return sum + e.data.length; }, 0);
  const directoryAtEnd = !!opts.directoryAtEnd;
  const dirStartRel = directoryAtEnd ? headerSize + dataSize : headerSize;
  const dataStartRel = directoryAtEnd ? headerSize : headerSize + dirSize;
  const relative = (packFlags & 2) !== 0;
  const fileBase = format >= 2
    ? (relative ? dataStartRel : prefix.length + dataStartRel) : 0;

  let cumulative = 0;
  const dirParts = [];
  const countBuf = Buffer.alloc(4);
  countBuf.writeUInt32LE(
    opts.fileCountOverride == null ? prepared.length : opts.fileCountOverride, 0);
  dirParts.push(countBuf);
  for (const e of prepared) {
    const rawPath = Buffer.from(e.path, 'utf8');
    let field;
    if (padding === 'none') {
      field = Buffer.alloc(4 + rawPath.length);
      field.writeUInt32LE(rawPath.length, 0);
      rawPath.copy(field, 4);
    } else if (padding === 'included') {
      const paddedLen = Math.ceil(rawPath.length / 4) * 4;
      field = Buffer.alloc(4 + paddedLen);
      field.writeUInt32LE(paddedLen, 0); /* padding dentro do path_len */
      rawPath.copy(field, 4);
    } else {
      const pad = (4 - (rawPath.length % 4)) % 4;
      field = Buffer.alloc(4 + rawPath.length + pad);
      field.writeUInt32LE(rawPath.length, 0);
      rawPath.copy(field, 4);
    }
    const storedOffset = format >= 2
      ? cumulative
      : prefix.length + dataStartRel + cumulative; /* absoluto no hospedeiro */
    const fixed = Buffer.alloc(8 + 8 + 16 + (format >= 2 ? 4 : 0));
    fixed.writeBigUInt64LE(BigInt(storedOffset), 0);
    fixed.writeBigUInt64LE(BigInt(e.data.length), 8);
    crypto.createHash('md5').update(e.data).digest().copy(fixed, 16);
    if (format >= 2) fixed.writeUInt32LE(e.flags, 32);
    dirParts.push(field, fixed);
    cumulative += e.data.length;
  }
  let directory = Buffer.concat(dirParts);
  if (opts.corruptDirectory) directory = Buffer.alloc(directory.length, 0xab);
  const data = Buffer.concat(prepared.map(function (e) { return e.data; }));

  const header = Buffer.alloc(headerSize);
  header.write(opts.magic || 'GDPC', 0, 'latin1');
  header.writeUInt32LE(format, 4);
  header.writeUInt32LE(version[0], 8);
  header.writeUInt32LE(version[1], 12);
  header.writeUInt32LE(version[2], 16);
  let at = 20;
  if (format >= 2) {
    header.writeUInt32LE(packFlags, at); at += 4;
    header.writeBigUInt64LE(BigInt(fileBase), at); at += 8;
  }
  if (format >= 3) {
    header.writeBigUInt64LE(BigInt(dirStartRel), at); at += 8;
  }
  /* salt (se houver) + reservados já são zeros no Buffer.alloc. */
  const body = directoryAtEnd
    ? Buffer.concat([header, data, directory])
    : Buffer.concat([header, directory, data]);
  return {
    buffer: Buffer.concat([prefix, body]),
    headerSize: headerSize,
    dirSize: dirSize,
    fileBase: fileBase,
    directoryOffset: format >= 3 ? dirStartRel : null,
    dataStart: prefix.length + dataStartRel
  };
}

/* ---------- fixture tipo Dome Keeper (estrutura, dados falsos) ---------- */
const LOCALES_36 = [
  'en_US', 'de_DE', 'es_ES', 'fr_FR', 'it_IT', 'ja_JP', 'ko_KR',
  'pt_BR', 'ru_RU', 'zh_CN', 'zh_TW', 'pt_PT', 'es_AR', 'pl_PL',
  'cs_CZ', 'nl_NL', 'da_DK', 'sv_SE', 'nb_NO', 'fi_FI', 'tr_TR',
  'uk_UA', 'hu_HU', 'ro_RO', 'bg_BG', 'sk_SK', 'sl_SI', 'hr_HR',
  'el_GR', 'et_EE', 'lv_LV', 'lt_LT', 'he_IL', 'id_ID', 'vi_VN',
  'fil_PH'
];
assert.strictEqual(LOCALES_36.length, 36);
const REGISTERED_34 = LOCALES_36.filter(function (l) {
  return l !== 'el_GR' && l !== 'hr_HR';
});
const translationPath = function (locale) {
  return 'res://systems/localization/translations/localization_' +
    locale + '.' + locale + '.translation';
};
const CSV_TEXT = 'keys,en,description\nmenu.start,Start,botão principal\n';
const COMPLETION_TEXT = JSON.stringify({ pt_BR: 0.99, pt_PT: 0.39 });
/* project.binary falso: strings separadas por NUL, como no binário. */
const projectBinary = Buffer.concat([
  Buffer.from([0x02, 0x00, 0x71, 0x00]),
  Buffer.from('internationalization\0locale/translations\0', 'utf8'),
  Buffer.from(REGISTERED_34.map(translationPath).join('\0') + '\0', 'utf8'),
  Buffer.from([0x00, 0xff, 0x10])
]);
const domeEntries = LOCALES_36.map(function (locale) {
  return { path: translationPath(locale), data: 'RSRC-falso-' + locale };
}).concat([
  { path: 'res://systems/localization/localization.csv', data: CSV_TEXT },
  { path: 'res://systems/localization/translations/completion_rates.json', data: COMPLETION_TEXT },
  { path: 'project.binary', data: projectBinary },
  { path: 'res://systems/localization/FixCsv.gd', data: 'extends Node\n' },
  { path: 'res://ui/LanguageSelectPanel.gd', data: 'extends Panel\n' },
  { path: 'res://main.gd', data: 'extends Node\n' },
  { path: 'res://fonts/main.pt_BR.fontdata', data: 'FONTDATA-falso-1' },
  { path: 'res://fonts/main.ja_JP.fontdata', data: 'FONTDATA-falso-2' },
  { path: 'res://fonts/titulo.fontdata', data: 'FONTDATA-falso-3' },
  { path: 'res://fonts/fallback.fontdata', data: 'FONTDATA-falso-4' },
  { path: 'res://addons/gdgifexporter_custom/gif.gdextension', data: '[configuration]\n' }
]);
const domeBuilt = buildPck(domeEntries, { format: 2, version: [4, 2, 2] });
const domePath = w('dome-like/jogo.pck', domeBuilt.buffer);
const dome = godotPck.parsePckIndex(domePath);
const domeAnalysis = godotPck.analyzePckEntries(dome.entries);

console.log('[D1] PCK v2 tipo Dome Keeper: diretório, línguas, contagens');
check('cabeçalho v2: ok, Godot 4.2.2, flags 0, file_base após o diretório', function () {
  assert.strictEqual(dome.ok, true, dome.error);
  assert.strictEqual(dome.formatVersion, 2);
  assert.strictEqual(dome.engineVersion, '4.2.2');
  assert.strictEqual(dome.packFlags, 0);
  assert.strictEqual(dome.directoryEncrypted, false);
  assert.strictEqual(dome.sparseBundle, false);
  assert.strictEqual(dome.directoryOffset, null);
  assert.strictEqual(dome.baseOffset, 0);
  assert.strictEqual(dome.fileBase, domeBuilt.fileBase);
  assert.strictEqual(dome.fileBase, domeBuilt.headerSize + domeBuilt.dirSize);
  assert.strictEqual(dome.error, null);
});
check('47 entradas, nenhuma cifrada/removida, caminho normalizado sem res://', function () {
  assert.strictEqual(dome.fileCount, 47);
  assert.strictEqual(dome.entries.length, 47);
  assert.strictEqual(dome.encryptedEntries, 0);
  assert.strictEqual(dome.removalEntries, 0);
  assert.strictEqual(dome.entries[0].path,
    'systems/localization/translations/localization_en_US.en_US.translation');
  assert.strictEqual(dome.entries[0].storedOffset, 0);
  assert.strictEqual(dome.entries[0].offset, dome.fileBase);
  assert.strictEqual(dome.entries[0].encrypted, false);
});
check('36 línguas detectadas, pt-BR ≠ pt-PT, source translation', function () {
  assert.strictEqual(domeAnalysis.languages.length, 36);
  const codes = domeAnalysis.languages.map(function (l) { return l.code; });
  assert.ok(codes.indexOf('pt-BR') >= 0, codes.join(','));
  assert.ok(codes.indexOf('pt-PT') >= 0, codes.join(','));
  assert.ok(codes.indexOf('el-GR') >= 0);
  assert.ok(codes.indexOf('hr-HR') >= 0);
  assert.ok(codes.indexOf('fil-PH') >= 0);
  const ptBr = domeAnalysis.languages.find(function (l) { return l.code === 'pt-BR'; });
  assert.strictEqual(ptBr.locale, 'pt_BR');
  assert.strictEqual(ptBr.source, 'translation');
  assert.deepStrictEqual(ptBr.files,
    ['systems/localization/translations/localization_pt_BR.pt_BR.translation']);
});
check('contagens e evidências: csv, gd, fontdata, gdextension, completion, projeto', function () {
  assert.deepStrictEqual(domeAnalysis.counts, {
    translation: 36, po: 0, csv: 1, gd: 3, gdc: 0, fontdata: 4, gdextension: 1, total: 47
  });
  assert.strictEqual(domeAnalysis.translationFiles.length, 36);
  assert.deepStrictEqual(domeAnalysis.localizationCsvs,
    ['systems/localization/localization.csv']);
  assert.strictEqual(domeAnalysis.fontFiles.length, 4);
  assert.deepStrictEqual(domeAnalysis.completionFiles,
    ['systems/localization/translations/completion_rates.json']);
  assert.deepStrictEqual(domeAnalysis.projectFiles, ['project.binary']);
});
check('readPckEntry lê CSV e completion pequenos pelo offset resolvido', function () {
  const csv = dome.entries.find(function (e) { return /\.csv$/.test(e.path); });
  assert.strictEqual(godotPck.readPckEntry(domePath, csv).toString('utf8'), CSV_TEXT);
  const comp = dome.entries.find(function (e) { return /completion/.test(e.path); });
  assert.strictEqual(godotPck.readPckEntry(domePath, comp).toString('utf8'), COMPLETION_TEXT);
});

console.log('[D1] registro do projeto × arquivos: mortas e não-lido');
const projectEntry = dome.entries.find(function (e) { return e.path === 'project.binary'; });
const projectStrings = godotPck.extractPrintableStrings(
  godotPck.readPckEntry(domePath, projectEntry));
const registered = godotPck.parseProjectTranslations(projectStrings.join('\n'));
check('strings do project.binary: 34 registradas, el_GR/hr_HR fora', function () {
  assert.strictEqual(registered.registeredLocales.length, 34,
    registered.registeredLocales.join(','));
  assert.strictEqual(registered.registeredPaths.length, 34);
  assert.ok(registered.registeredLocales.indexOf('pt_BR') >= 0);
  assert.ok(registered.registeredLocales.indexOf('el_GR') < 0);
  assert.ok(registered.registeredLocales.indexOf('hr_HR') < 0);
});
check('confronto: el_GR/hr_HR mortas, pt_BR registrada, registeredCount 34', function () {
  const r = godotPck.confrontRegistered(domeAnalysis, registered);
  assert.strictEqual(r.registeredCount, 34);
  assert.deepStrictEqual(r.deadLocales.slice().sort(), ['el_GR', 'hr_HR']);
  const byLocale = {};
  r.languages.forEach(function (l) { byLocale[l.locale] = l.status; });
  assert.strictEqual(byLocale.pt_BR, 'registrada');
  assert.strictEqual(byLocale.pt_PT, 'registrada');
  assert.strictEqual(byLocale.el_GR, 'morta');
  assert.strictEqual(byLocale.hr_HR, 'morta');
  assert.deepStrictEqual(r.missingLocales, []);
  /* análise original não é mutada */
  assert.strictEqual(domeAnalysis.languages[0].status, undefined);
});
check('sem registro: tudo registro-nao-lido, nenhuma morta inventada', function () {
  for (const reg of [null, { registeredLocales: [], registeredPaths: [], localeFilter: [] }, []]) {
    const r = godotPck.confrontRegistered(domeAnalysis, reg);
    assert.strictEqual(r.registeredCount, 0);
    assert.deepStrictEqual(r.deadLocales, []);
    assert.ok(r.languages.every(function (l) { return l.status === 'registro-nao-lido'; }));
  }
});
check('registrada sem arquivo aparece em missingLocales, sem virar morta', function () {
  const r = godotPck.confrontRegistered(domeAnalysis,
    REGISTERED_34.concat(['ar_SA']));
  assert.strictEqual(r.registeredCount, 35);
  assert.deepStrictEqual(r.missingLocales, ['ar_SA']);
  assert.deepStrictEqual(r.deadLocales.slice().sort(), ['el_GR', 'hr_HR']);
});

console.log('[D1] project.godot em texto e nomes de locale');
check('PackedStringArray + locale_filter parseiam do texto', function () {
  const text = [
    '[internationalization]',
    'locale/translations=PackedStringArray("res://loc/localization_pt_BR.pt_BR.translation", "res://loc/fr_FR.translation")',
    'locale/fallback="en"',
    'locale/locale_filter=PackedStringArray("pt_BR", "fr_FR")',
    ''
  ].join('\n');
  const r = godotPck.parseProjectTranslations(text);
  assert.deepStrictEqual(r.registeredLocales, ['pt_BR', 'fr_FR']);
  assert.deepStrictEqual(r.registeredPaths, [
    'res://loc/localization_pt_BR.pt_BR.translation',
    'res://loc/fr_FR.translation'
  ]);
  assert.deepStrictEqual(r.localeFilter, ['pt_BR', 'fr_FR']);
});
check('sem evidência: listas vazias, sem inventar registro', function () {
  assert.deepStrictEqual(godotPck.parseProjectTranslations(''),
    { registeredLocales: [], registeredPaths: [], localeFilter: [], registryRead: false });
  assert.deepStrictEqual(godotPck.parseProjectTranslations(null),
    { registeredLocales: [], registeredPaths: [], localeFilter: [], registryRead: false });
  assert.deepStrictEqual(
    godotPck.parseProjectTranslations('[application]\nconfig/name="Jogo"\n')
      .registeredLocales, []);
});
check('padrões de nome: fim, meio, pasta, minúsculas, es_419, zh_Hans', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'translations/fr_FR.translation' },
    { path: 'loc/texts_es_419_v2.translation' },
    { path: 'loc/pt_br.translation' },
    { path: 'loc/zh_Hans.translation' },
    { path: 'loc/localization_de.translation' },
    { path: 'translations/it/strings.translation' },
    { path: 'en.translation' }
  ]);
  const codes = a.languages.map(function (l) { return l.code; }).sort();
  assert.deepStrictEqual(codes,
    ['de', 'en', 'es-419', 'fr-FR', 'it', 'pt-BR', 'zh-Hans']);
  const zh = a.languages.find(function (l) { return l.code === 'zh-Hans'; });
  assert.strictEqual(zh.locale, 'zh_Hans');
});
check('nome ambíguo não inventa língua, mas conta como .translation', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'loc/strings.translation' },
    { path: 'loc/main.translation' },
    { path: 'data/ui.translation' },
    { path: 'loc/to_do.translation' }
  ]);
  assert.deepStrictEqual(a.languages, []);
  assert.strictEqual(a.counts.translation, 4);
  assert.strictEqual(a.translationFiles.length, 4);
});
check('CSV de localização por token: block/clock fora, strings/localization dentro', function () {
  const a = godotPck.analyzePckEntries([
    { path: 'data/block.csv' },
    { path: 'data/clock.csv' },
    { path: 'data/dialogue.csv' },
    { path: 'loc/en_strings.csv' },
    { path: 'systems/localization/textos.csv' }
  ]);
  assert.strictEqual(a.counts.csv, 5);
  assert.deepStrictEqual(a.localizationCsvs,
    ['loc/en_strings.csv', 'systems/localization/textos.csv']);
});
check('análise vazia é honesta: zeros e listas vazias', function () {
  const a = godotPck.analyzePckEntries([]);
  assert.deepStrictEqual(a.languages, []);
  assert.deepStrictEqual(a.counts,
    { translation: 0, po: 0, csv: 0, gd: 0, gdc: 0, fontdata: 0, gdextension: 0, total: 0 });
  assert.deepStrictEqual(godotPck.analyzePckEntries(null).languages, []);
});

console.log('[D1] cifragem declarada: diretório e entrada');
check('diretório cifrado: ok, declarado, entries vazias, error null', function () {
  const built = buildPck(domeEntries.slice(0, 3),
    { format: 2, packFlags: 1, corruptDirectory: true });
  const r = godotPck.parsePckIndex(w('cifrado/diretorio.pck', built.buffer));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.directoryEncrypted, true);
  assert.deepStrictEqual(r.entries, []);
  assert.strictEqual(r.error, null);
  assert.strictEqual(r.engineVersion, '4.2.2');
});
const encBuilt = buildPck([
  { path: 'loc/localization_pt_BR.pt_BR.translation', data: 'segredo', flags: 1 },
  { path: 'loc/localization.csv', data: CSV_TEXT, flags: 0 }
], { format: 2 });
const encPath = w('cifrado/entrada.pck', encBuilt.buffer);
check('entrada cifrada contada, língua ainda detectada, leitura null', function () {
  const r = godotPck.parsePckIndex(encPath);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.encryptedEntries, 1);
  assert.strictEqual(r.entries[0].encrypted, true);
  const a = godotPck.analyzePckEntries(r.entries);
  assert.deepStrictEqual(a.languages.map(function (l) { return l.code; }), ['pt-BR']);
  assert.strictEqual(godotPck.readPckEntry(encPath, r.entries[0]), null);
  assert.strictEqual(
    godotPck.readPckEntry(encPath, r.entries[1]).toString('utf8'), CSV_TEXT);
});
check('readPckEntry: teto padrão 4 MiB e teto pedido devolvem null', function () {
  const r = godotPck.parsePckIndex(encPath);
  assert.strictEqual(godotPck.readPckEntry(encPath, r.entries[1], { maxBytes: 4 }), null);
  assert.strictEqual(godotPck.readPckEntry(encPath,
    { offset: 0, size: 5 * 1024 * 1024, encrypted: false }), null);
  assert.strictEqual(godotPck.readPckEntry(encPath, null), null);
  assert.strictEqual(godotPck.readPckEntry(path.join(tmp, 'nao-existe.pck'),
    r.entries[1]), null);
});

console.log('[D1] formatos 0/1, 3 e 4');
check('formato 1: sem flags/file_base, offset absoluto, leitura funciona', function () {
  const built = buildPck([
    { path: 'loc/fr_FR.translation', data: 'RSRC-falso-fr' },
    { path: 'loc/localization.csv', data: CSV_TEXT }
  ], { format: 1, version: [3, 5, 1] });
  const p = w('formatos/v1.pck', built.buffer);
  const r = godotPck.parsePckIndex(p);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.formatVersion, 1);
  assert.strictEqual(r.engineVersion, '3.5.1');
  assert.strictEqual(r.packFlags, 0);
  assert.strictEqual(r.fileBase, 0);
  assert.strictEqual(r.entries[1].offset, r.entries[1].storedOffset);
  assert.strictEqual(godotPck.readPckEntry(p, r.entries[1]).toString('utf8'), CSV_TEXT);
  assert.deepStrictEqual(
    godotPck.analyzePckEntries(r.entries).languages.map(function (l) { return l.code; }),
    ['fr-FR']);
});
check('formato 0 também lê (mesmo layout do 1)', function () {
  const built = buildPck([{ path: 'a.txt', data: 'oi' }],
    { format: 0, version: [3, 2, 0] });
  const r = godotPck.parsePckIndex(w('formatos/v0.pck', built.buffer));
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.fileCount, 1);
});
check('formato 3: directory_offset no fim, dados logo após o cabeçalho', function () {
  const built = buildPck([
    { path: 'loc/pt_BR.translation', data: 'RSRC-falso-pt' },
    { path: 'loc/localization.csv', data: CSV_TEXT }
  ], { format: 3, version: [4, 3, 0], directoryAtEnd: true });
  const p = w('formatos/v3.pck', built.buffer);
  const r = godotPck.parsePckIndex(p);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.formatVersion, 3);
  assert.strictEqual(r.directoryOffset, built.directoryOffset);
  assert.strictEqual(r.fileBase, built.headerSize);
  assert.strictEqual(r.entries[0].offset, built.headerSize);
  assert.strictEqual(godotPck.readPckEntry(p, r.entries[1]).toString('utf8'), CSV_TEXT);
});
check('formato 4 cifrado+sparse: salt pulado, fato declarado', function () {
  const built = buildPck([{ path: 'loc/pt_BR.translation', data: 'x' }],
    { format: 4, version: [4, 4, 0], packFlags: 1 | 4, corruptDirectory: true });
  const r = godotPck.parsePckIndex(w('formatos/v4-cifrado.pck', built.buffer));
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.formatVersion, 4);
  assert.strictEqual(r.directoryEncrypted, true);
  assert.strictEqual(r.sparseBundle, true);
  assert.deepStrictEqual(r.entries, []);
  assert.strictEqual(r.error, null);
});
check('formato 4: remoção e delta contados, fora da análise e da leitura', function () {
  const built = buildPck([
    { path: 'loc/pt_BR.translation', data: 'RSRC-falso' },
    { path: 'loc/el_GR.translation', data: '', flags: 2 },
    { path: 'loc/hr_HR.translation', data: 'delta', flags: 4 }
  ], { format: 4, version: [4, 4, 0], packFlags: 4 });
  const p = w('formatos/v4.pck', built.buffer);
  const r = godotPck.parsePckIndex(p);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.sparseBundle, true);
  assert.strictEqual(r.removalEntries, 1);
  assert.strictEqual(r.entries[1].removal, true);
  assert.strictEqual(r.entries[2].delta, true);
  assert.strictEqual(godotPck.readPckEntry(p, r.entries[1]), null);
  assert.strictEqual(godotPck.readPckEntry(p, r.entries[2]), null);
  const a = godotPck.analyzePckEntries(r.entries);
  assert.deepStrictEqual(a.languages.map(function (l) { return l.code; }).sort(),
    ['hr-HR', 'pt-BR']); /* el_GR removida não conta como presente */
  assert.strictEqual(a.counts.total, 3);
  assert.strictEqual(a.counts.translation, 2);
});

console.log('[D1] PCK embutido em executável e variantes de padding');
check('embutido relativo (bit1): baseOffset soma, CSV pequeno lê', function () {
  const prefix = Buffer.alloc(4096, 0x4d);
  prefix.write('MZ', 0, 'latin1');
  const built = buildPck([
    { path: 'loc/pt_BR.translation', data: 'RSRC-falso' },
    { path: 'loc/localization.csv', data: CSV_TEXT }
  ], { format: 2, packFlags: 2, prefix: prefix });
  const p = w('embutido/jogo.exe', built.buffer);
  const r = godotPck.parsePckIndex(p, { baseOffset: prefix.length });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.baseOffset, prefix.length);
  assert.strictEqual(r.fileBase, built.fileBase); /* relativo, como gravado */
  assert.strictEqual(r.entries[1].offset,
    prefix.length + built.fileBase + r.entries[1].storedOffset);
  assert.strictEqual(godotPck.readPckEntry(p, r.entries[1]).toString('utf8'), CSV_TEXT);
});
check('embutido sem bit1: file_base já absoluto, baseOffset não soma de novo', function () {
  const prefix = Buffer.alloc(2048, 0x4d);
  const built = buildPck([
    { path: 'loc/localization.csv', data: CSV_TEXT }
  ], { format: 2, packFlags: 0, prefix: prefix });
  const p = w('embutido/jogo-absoluto.exe', built.buffer);
  const r = godotPck.parsePckIndex(p, { baseOffset: prefix.length });
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.entries[0].offset, built.dataStart);
  assert.strictEqual(godotPck.readPckEntry(p, r.entries[0]).toString('utf8'), CSV_TEXT);
});
check('padding ausente e padding incluso no path_len também leem', function () {
  for (const padding of ['none', 'included']) {
    const built = buildPck([
      { path: 'loc/pt_BR.translation', data: 'RSRC-falso' },
      { path: 'loc/localization.csv', data: CSV_TEXT },
      { path: 'a.txt', data: 'oi' }
    ], { format: 2, padding: padding });
    const p = w('padding/' + padding + '.pck', built.buffer);
    const r = godotPck.parsePckIndex(p);
    assert.strictEqual(r.ok, true, padding + ': ' + r.error);
    assert.strictEqual(r.fileCount, 3);
    assert.strictEqual(
      godotPck.readPckEntry(p, r.entries[1]).toString('utf8'), CSV_TEXT, padding);
  }
});

console.log('[D1] degradação honesta: nunca lança, motivo em pt-BR');
function expectDegraded(name, filePath, opts) {
  check(name, function () {
    const r = godotPck.parsePckIndex(filePath, opts);
    assert.strictEqual(r.ok, false);
    assert.deepStrictEqual(r.entries, []);
    assert.strictEqual(typeof r.error, 'string');
    assert.ok(r.error.length > 10, r.error);
  });
}
expectDegraded('magic errado degrada',
  w('ruim/magic.pck', buildPck([{ path: 'a.txt', data: 'oi' }],
    { magic: 'XXXX' }).buffer));
expectDegraded('diretório truncado no meio da entrada degrada',
  w('ruim/truncado.pck', domeBuilt.buffer.slice(0, domeBuilt.headerSize + 40)));
expectDegraded('arquivo vazio degrada', w('ruim/vazio.pck', Buffer.alloc(0)));
expectDegraded('arquivo inexistente degrada sem lançar',
  path.join(tmp, 'ruim', 'nao-existe.pck'));
check('formato futuro degrada declarando a versão, sem afirmar ausência', function () {
  const built = buildPck([{ path: 'a.txt', data: 'oi' }],
    { format: 9, version: [5, 0, 0] });
  const r = godotPck.parsePckIndex(w('ruim/futuro.pck', built.buffer));
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.formatVersion, 9);
  assert.ok(/futuro/.test(r.error), r.error);
  assert.deepStrictEqual(r.entries, []);
});
expectDegraded('contagem absurda degrada',
  w('ruim/contagem.pck', buildPck([{ path: 'a.txt', data: 'oi' }],
    { fileCountOverride: 999999999 }).buffer));
check('tetos pedidos são respeitados (maxEntries/maxPathLength)', function () {
  const r1 = godotPck.parsePckIndex(domePath, { maxEntries: 10 });
  assert.strictEqual(r1.ok, false);
  assert.ok(/implausível|teto/.test(r1.error), r1.error);
  const r2 = godotPck.parsePckIndex(domePath, { maxPathLength: 8 });
  assert.strictEqual(r2.ok, false);
  assert.ok(/caminho/.test(r2.error), r2.error);
});
check('baseOffset apontando p/ lugar errado degrada, não inventa PCK', function () {
  const r = godotPck.parsePckIndex(domePath, { baseOffset: 128 });
  assert.strictEqual(r.ok, false);
  assert.ok(/GDPC/.test(r.error), r.error);
});

console.log('[D1] strings imprimíveis do project.binary');
check('extrai UTF-8/ASCII, separa por controle, respeita minLen', function () {
  const buf = Buffer.concat([
    Buffer.from([0x00, 0x01]),
    Buffer.from('localização pt_BR\0ab\0res://loc/pt_BR.translation', 'utf8'),
    Buffer.from([0xff, 0xfe]),
    Buffer.from('fim', 'utf8')
  ]);
  assert.deepStrictEqual(godotPck.extractPrintableStrings(buf),
    ['localização pt_BR', 'res://loc/pt_BR.translation']);
  assert.deepStrictEqual(godotPck.extractPrintableStrings(buf, 2),
    ['localização pt_BR', 'ab', 'res://loc/pt_BR.translation', 'fim']);
  assert.deepStrictEqual(godotPck.extractPrintableStrings(null), []);
  assert.ok(projectStrings.some(function (s) {
    return s.indexOf('localization_pt_BR.pt_BR.translation') >= 0;
  }));
});

console.log('\n' + passed + '/' + total + ' testes PASS');
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignora */ }
process.exitCode = passed === total ? 0 : 1;

'use strict';
/* Testes v4.0.2 — frente Unreal (Viviane Charpentier, Engenharia):
   W1 pak cifrado/assinado não é "aberto" (índice × entradas × .sig);
   W2 línguas pelo cabeçalho do CSV solto + .locres do índice claro;
   W3 versão UE do recurso PE em UTF-16LE (bootstrap e shipping);
   W4 esforço exato sem duplicata (DT/CSV de entrega fora);
   W5 envio do conjunto legado (pak+.sig+.script+DT);
   W6 formatdetect sem CEF e rota legacy por geração;
   W7 _CommonRedist fora; S7 profundidade consistente; S8 ids Unity;
   scan.js legado continua re-export seguro.
   Fixtures 100% sintéticas construídas aqui — nenhum arquivo de jogo.
   Uso: node testes/testar-v402-unreal.js (sai 1 se falhar).
   A ligação no package.json é da coordenadora. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const detectors = require('../src/detectors');
const fd = require('../src/formatdetect');
const pakindex = require('../src/pakindex');
const peversion = require('../src/peversion');
const csvlangs = require('../src/csvlangs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v402-unreal-'));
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
const NO_PARENTS = { checkParents: false };

/* ---------- construtores sintéticos ---------- */
function fstring(s) {
  const raw = Buffer.from(s + '\0', 'utf8');
  const head = Buffer.alloc(4);
  head.writeInt32LE(raw.length, 0);
  return Buffer.concat([head, raw]);
}
function i32(n) { const b = Buffer.alloc(4); b.writeInt32LE(n, 0); return b; }
function i64(n) { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(n), 0); return b; }

/* Entrada codificada v10+: offset/uncomp em u32, bit 22 = cifrada,
   método opcional com 2 blocos (tamanhos gravados). */
function encodedEntry(entry, offsetInPak) {
  const method = entry.method || 0;
  let bits = (1 << 31) | (1 << 30);
  if (entry.encrypted) bits |= (1 << 22);
  if (method) bits |= (1 << 29) | (method << 23) | (2 << 6) | 32;
  const parts = [Buffer.alloc(4), Buffer.alloc(4), Buffer.alloc(4)];
  parts[0].writeUInt32LE(bits >>> 0, 0);
  parts[1].writeUInt32LE(offsetInPak, 0);
  parts[2].writeUInt32LE(entry.size || 100, 0);
  if (method) {
    const comp = Buffer.alloc(4); comp.writeUInt32LE(80, 0);
    const blocks = Buffer.alloc(8);
    blocks.writeUInt32LE(40, 0); blocks.writeUInt32LE(40, 4);
    parts.push(comp, blocks);
  }
  return Buffer.concat(parts);
}

/* .pak V11 mínimo e válido: dados + path-hash (dummy) + full
   directory index + índice primário + rodapé de 221 bytes. */
function buildPakV11(entries, opts) {
  opts = opts || {};
  const data = Buffer.alloc(256, 0x41);
  const blobParts = [], offsets = [];
  let blobLen = 0;
  entries.forEach(function (entry, i) {
    const enc = encodedEntry(entry, i * 16);
    offsets.push(blobLen);
    blobParts.push(enc);
    blobLen += enc.length;
  });
  const blob = Buffer.concat(blobParts);
  /* Full directory index agrupado por pasta. */
  const byDir = new Map();
  entries.forEach(function (entry, i) {
    const at = entry.path.lastIndexOf('/');
    const dir = at >= 0 ? entry.path.slice(0, at + 1) : '';
    const name = at >= 0 ? entry.path.slice(at + 1) : entry.path;
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push({ name: name, offset: offsets[i] });
  });
  const fdiParts = [i32(byDir.size)];
  for (const [dir, files] of byDir) {
    fdiParts.push(fstring(dir), i32(files.length));
    for (const f of files) fdiParts.push(fstring(f.name), i32(f.offset));
  }
  const fdi = opts.withDirectory === false ? Buffer.alloc(0) : Buffer.concat(fdiParts);
  const phi = Buffer.alloc(24, 0x42);
  const phiOffset = data.length;
  const fdiOffset = phiOffset + phi.length;
  const indexOffset = fdiOffset + fdi.length;
  const boolBytes = opts.boolBytes || 4;
  function boolBuf(v) {
    if (boolBytes === 4) return i32(v ? 1 : 0);
    return Buffer.from([v ? 1 : 0]);
  }
  function secondary(present, offset, size) {
    if (!present) return boolBuf(false);
    return Buffer.concat([boolBuf(true), i64(offset), i64(size), Buffer.alloc(20)]);
  }
  const index = Buffer.concat([
    fstring('../../../'), i32(entries.length), i64(0),
    secondary(true, phiOffset, phi.length),
    secondary(opts.withDirectory !== false, fdiOffset, fdi.length),
    i32(blob.length), blob, i32(0)
  ]);
  const footer = Buffer.alloc(221);
  footer[16] = opts.indexEncrypted ? 1 : 0;
  footer.writeUInt32LE(0x5A6F12E1, 17);
  footer.writeUInt32LE(11, 21);
  footer.writeBigInt64LE(BigInt(indexOffset), 25);
  footer.writeBigInt64LE(BigInt(index.length), 33);
  footer.write('Zlib', 61, 'latin1');
  const indexBytes = opts.indexEncrypted
    ? Buffer.alloc(index.length, 0x7f) : index;
  return Buffer.concat([data, phi, fdi, indexBytes, footer]);
}

/* .pak clássico v7: caminho + FPakEntry por entrada, rodapé de 61. */
function buildPakClassic(entries) {
  const data = Buffer.alloc(128, 0x43);
  const parts = [fstring('../../../'), i32(entries.length)];
  entries.forEach(function (entry, i) {
    parts.push(fstring(entry.path));
    const fixed = Buffer.alloc(24 + 4 + 20);
    fixed.writeBigInt64LE(BigInt(i * 16), 0);
    fixed.writeBigInt64LE(BigInt(100), 8);
    fixed.writeBigInt64LE(BigInt(100), 16);
    fixed.writeUInt32LE(0, 24);
    const tail = Buffer.alloc(5);
    tail[0] = entry.encrypted ? 1 : 0;
    parts.push(fixed, tail);
  });
  const index = Buffer.concat(parts);
  const footer = Buffer.alloc(61);
  footer.writeUInt32LE(0x5A6F12E1, 17);
  footer.writeUInt32LE(7, 21);
  footer.writeBigInt64LE(BigInt(data.length), 25);
  footer.writeBigInt64LE(BigInt(index.length), 33);
  return Buffer.concat([data, index, footer]);
}

/* PE falso com recurso RT_VERSION além de 256 KB, string UE em
   UTF-16LE — prova que a leitura é pelo recurso, não pela amostra. */
function buildPeWithVersion(ueString) {
  const rawPtr = 300 * 1024;
  const blobText = 'ProductName\0\0The Clearing\0\0' + ueString + '\0';
  const blob = Buffer.from(blobText, 'utf16le');
  const rsrcSize = 88 + blob.length;
  const buf = Buffer.alloc(rawPtr + rsrcSize);
  buf.write('MZ', 0, 'latin1');
  buf.writeUInt32LE(128, 0x3c);
  buf.write('PE\0\0', 128, 'latin1');
  buf.writeUInt16LE(1, 128 + 6);        /* 1 seção */
  buf.writeUInt16LE(240, 128 + 20);     /* tamanho do opcional */
  const opt = 128 + 24;
  buf.writeUInt16LE(0x20b, opt);        /* PE32+ */
  buf.writeUInt32LE(0x1000, opt + 112 + 16);       /* RVA recursos */
  buf.writeUInt32LE(rsrcSize, opt + 112 + 20);     /* tamanho recursos */
  const section = opt + 240;
  buf.write('.rsrc\0\0\0', section, 'latin1');
  buf.writeUInt32LE(rsrcSize, section + 8);
  buf.writeUInt32LE(0x1000, section + 12);
  buf.writeUInt32LE(rsrcSize, section + 16);
  buf.writeUInt32LE(rawPtr, section + 20);
  function dir(at, name, target) {
    buf.writeUInt16LE(0, at + 12);
    buf.writeUInt16LE(1, at + 14);
    buf.writeUInt32LE(name, at + 16);
    buf.writeUInt32LE(target >>> 0, at + 20);
  }
  dir(rawPtr, 16, 0x80000000 | 24);          /* RT_VERSION */
  dir(rawPtr + 24, 1, 0x80000000 | 48);
  dir(rawPtr + 48, 0x409, 72);
  buf.writeUInt32LE(0x1000 + 88, rawPtr + 72);
  buf.writeUInt32LE(blob.length, rawPtr + 76);
  blob.copy(buf, rawPtr + 88);
  return buf;
}

const LOCRES_ENTRIES = [
  { path: 'TheClearing/Content/Localization/Game/en/Game.locres', encrypted: true },
  { path: 'TheClearing/Content/Localization/Game/fr/Game.locres', encrypted: true },
  { path: 'TheClearing/Content/Localization/Dialogue/en/Dialogue.locres', encrypted: true },
  { path: 'TheClearing/Content/Localization/Dialogue/fr/Dialogue.locres', encrypted: true },
  { path: 'Engine/Content/Internationalization/en/Engine.locres', encrypted: true },
  { path: 'TheClearing/Content/Data/DT_Alta.uasset', encrypted: true, method: 1 }
];

/* ---------- W1: pakindex ---------- */
console.log('[W1] pakindex: índice × entradas × assinatura');
const pakEncPath = w('paks/cifrado.pak', buildPakV11(LOCRES_ENTRIES));
const pakClearPath = w('paks/claro.pak', buildPakV11(
  LOCRES_ENTRIES.map(function (e) { return Object.assign({}, e, { encrypted: false }); })));
const pakIdxEncPath = w('paks/indice-cifrado.pak',
  buildPakV11(LOCRES_ENTRIES, { indexEncrypted: true }));
const pakNoDirPath = w('paks/sem-diretorio.pak',
  buildPakV11(LOCRES_ENTRIES, { withDirectory: false }));
const pakBool1Path = w('paks/bool1.pak', buildPakV11(LOCRES_ENTRIES, { boolBytes: 1 }));
const pakClassicPath = w('paks/classico.pak', buildPakClassic([
  { path: 'Game/Content/Localization/en/Game.locres', encrypted: true },
  { path: 'Game/Content/A.uasset', encrypted: false }
]));

check('V11 índice claro + entradas AES: entriesEncrypted true, contagem exata', function () {
  const info = pakindex.inspectPak(pakEncPath);
  assert.strictEqual(info.ok, true, info.error);
  assert.strictEqual(info.formatVersion, 11);
  assert.strictEqual(info.indexEncrypted, false);
  assert.strictEqual(info.indexReadable, true);
  assert.strictEqual(info.entryCount, 6);
  assert.strictEqual(info.entriesEncrypted, true);
  assert.strictEqual(info.encryptedEntryCount, 6);
  assert.strictEqual(info.entriesChecked, 6);
  assert.strictEqual(info.mountPoint, '../../../');
  assert.deepStrictEqual(info.compressionMethods.filter(Boolean), ['Zlib']);
});
check('V11 claro de verdade: entriesEncrypted false (aberto provado)', function () {
  const info = pakindex.inspectPak(pakClearPath);
  assert.strictEqual(info.entriesEncrypted, false);
  assert.strictEqual(info.encryptedEntryCount, 0);
  const prot = pakindex.protectionFromPak(info, { signed: false });
  assert.strictEqual(prot.level, 'aberto');
});
check('índice cifrado: não lê, proteção criptografado com chave AES', function () {
  const info = pakindex.inspectPak(pakIdxEncPath);
  assert.strictEqual(info.indexEncrypted, true);
  assert.strictEqual(info.indexReadable, false);
  const prot = pakindex.protectionFromPak(info, { signed: false });
  assert.strictEqual(prot.level, 'criptografado');
  assert.ok(/chave AES/.test(prot.notes.join(' ')));
});
check('entradas cifradas + .sig: criptografado, riscos AES e assinatura', function () {
  const info = pakindex.inspectPak(pakEncPath);
  const prot = pakindex.protectionFromPak(info, { signed: true });
  assert.strictEqual(prot.level, 'criptografado');
  assert.ok(prot.risks.some(function (r) { return r.type === 'criptografia'; }));
  assert.ok(prot.risks.some(function (r) { return r.type === 'pak-assinado'; }));
  assert.ok(/índice.*claro/i.test(prot.notes.join(' ')), prot.notes.join(' '));
});
check('só assinado (entradas claras): parcial, verificação não provada', function () {
  const info = pakindex.inspectPak(pakClearPath);
  const prot = pakindex.protectionFromPak(info, { signed: true });
  assert.strictEqual(prot.level, 'parcial');
  assert.ok(/não foi provado/.test(prot.notes.join(' ')));
});
check('sem full directory: anda a blob validando consumo e conta cifradas', function () {
  const info = pakindex.inspectPak(pakNoDirPath);
  assert.strictEqual(info.indexReadable, true);
  assert.strictEqual(info.entriesEncrypted, true);
  assert.strictEqual(info.encryptedEntryCount, 6);
  assert.strictEqual(info.locres, null);
});
check('bool de secundário em 1 byte também fecha estruturalmente', function () {
  const info = pakindex.inspectPak(pakBool1Path);
  assert.strictEqual(info.indexReadable, true, JSON.stringify(info.warnings));
  assert.strictEqual(info.entriesEncrypted, true);
});
check('clássico v7: caminho+FPakEntry, 1 cifrada de 2', function () {
  const info = pakindex.inspectPak(pakClassicPath);
  assert.strictEqual(info.formatVersion, 7);
  assert.strictEqual(info.entryCount, 2);
  assert.strictEqual(info.entriesEncrypted, true);
  assert.strictEqual(info.encryptedEntryCount, 1);
});
check('rodapé incompleto (fixture antiga): não prova nada, nível null', function () {
  const fake = Buffer.alloc(64);
  Buffer.from([0xE1, 0x12, 0x6F, 0x5A]).copy(fake, 56);
  fake.writeUInt32LE(11, 60);
  const p = w('paks/fake.pak', fake);
  const info = pakindex.inspectPak(p);
  assert.strictEqual(info.footerComplete, false);
  assert.strictEqual(info.entriesEncrypted, null);
  assert.strictEqual(pakindex.protectionFromPak(info, { signed: false }).level, null);
});
check('findSignatureSibling acha o .sig irmão', function () {
  w('paks/cifrado.sig', Buffer.alloc(100));
  const sig = pakindex.findSignatureSibling(pakEncPath);
  assert.ok(sig && sig.size === 100);
  assert.strictEqual(pakindex.findSignatureSibling(pakClearPath), null);
});

/* ---------- W2: línguas CSV + locres ---------- */
console.log('[W2] línguas pelo cabeçalho do CSV + .locres do índice');
const dialogueCsv = [
  'Key,English_US,Description,French,Italian,Portuguese_Brazil,Arabic',
  'Boro_RAW-0001-Boro,"Olá, viajante",nota,Bonjour,Ciao,,',
  'Boro_RAW-0002-Alta,Chá?, ,Du thé?,Tè,,',
  'Boro_RAW-0003-Boro,Fine.,,Bien.,Bene,,'
].join('\n');
check('colunas de língua: preenchidas × slots vazios, PT-BR vazio', function () {
  const a = csvlangs.analyzeCsvText(dialogueCsv, 'Boro.csv');
  assert.strictEqual(a.isLanguageTable, true);
  assert.strictEqual(a.rowCount, 3);
  assert.strictEqual(a.uniqueKeys, 3);
  const byCode = {};
  a.languages.forEach(function (l) { byCode[l.code] = l; });
  assert.strictEqual(byCode['en-US'].filled, 3);
  assert.strictEqual(byCode.fr.filled, 3);
  assert.strictEqual(byCode['pt-BR'].filled, 0);
  assert.strictEqual(byCode['pt-BR'].slotEmpty, true);
  assert.strictEqual(a.ptBr.emptySlot, true);
  assert.ok(!a.languages.some(function (l) { return l.column === 'Description'; }));
});
check('aspas e delimitador ; parseiam sem quebrar célula', function () {
  const a = csvlangs.analyzeCsvText(
    'Key;English;French;Portuguese_Brazil\nK1;"a;b";"c""d";\n', 'x.csv');
  assert.strictEqual(a.isLanguageTable, true);
  assert.strictEqual(a.rowCount, 1);
  assert.strictEqual(a.languages.find(function (l) { return l.code === 'en'; }).filled, 1);
});
check('agregado + relatório: pipeline pronto, sem-pipeline suprimido', function () {
  const agg = csvlangs.aggregateCsvLanguages([
    csvlangs.analyzeCsvText(dialogueCsv, 'Boro.csv'),
    csvlangs.analyzeCsvText(dialogueCsv.replace(/Boro_RAW/g, 'Alta_RAW'), 'Alta.csv')
  ]);
  assert.strictEqual(agg.totalRows, 6);
  assert.strictEqual(agg.uniqueKeys, 6);
  const rep = csvlangs.languagesForReport(agg,
    pakindex.summarizeLocresPaths(LOCRES_ENTRIES.map(function (e) { return e.path; })));
  assert.strictEqual(rep.pipelineReady, true);
  assert.strictEqual(rep.suppressSemPipeline, true);
  assert.ok(/Slot PT-BR já existe e está vazio/.test(rep.note), rep.note);
  assert.deepStrictEqual(rep.locresCultures, ['en', 'fr']);
  assert.ok(rep.languages.some(function (l) { return l.code === 'fr'; }));
  assert.ok(rep.emptySlots.some(function (l) { return l.code === 'pt-BR'; }));
});
check('resumo .locres separa projeto de Engine/ICU', function () {
  const info = pakindex.inspectPak(pakEncPath);
  assert.deepStrictEqual(info.locres.cultures, ['en', 'fr']);
  assert.deepStrictEqual(info.locres.targets, ['Dialogue', 'Game']);
  assert.strictEqual(info.locres.engineCount, 1);
  assert.strictEqual(info.locres.project.length, 4);
});
check('CSV Key,SourceString não é tabela de línguas', function () {
  const a = csvlangs.analyzeCsvText('Key,SourceString\nK1,Hello\n', 'Gerald_Loc_Italian.csv');
  assert.strictEqual(a.isLanguageTable, false);
});

/* ---------- W4: esforço exato ---------- */
console.log('[W4] esforço exato sem duplicata');
check('piso real: CSV conta, DT espelho e CSV de entrega fora, DT órfã parcial', function () {
  const gerald = dialogueCsv.replace(/Boro_RAW/g, 'Gerald_RAW');
  const effort = csvlangs.exactEffortFromCsvs([
    { rel: 'Dialogue/Boro.csv', text: dialogueCsv },
    { rel: 'Dialogue/Gerald.csv', text: gerald },
    { rel: 'Dialogue/Localization/DT_Boro.uasset' },
    { rel: 'Dialogue/Localization/DT_TeaLoop.uasset' },
    { rel: 'Dialogue/Localization/Gerald_Loc_Italian.csv',
      text: 'Key,SourceString\nGerald_RAW - Reply - 0,Ciao\n' },
    { rel: 'Dialogue/Boro.script', text: '{}' }
  ]);
  assert.strictEqual(effort.floorStrings, 6, JSON.stringify(effort));
  assert.strictEqual(effort.partial, true);
  assert.ok(effort.excludedDuplicates.some(function (d) { return /DT_Boro/.test(d.rel); }));
  assert.ok(effort.excludedDuplicates.some(function (d) { return /Gerald_Loc_Italian/.test(d.rel); }));
  assert.ok(effort.unknown.some(function (d) { return /DT_TeaLoop/.test(d.rel); }));
  assert.ok(/Piso real de 6/.test(effort.note), effort.note);
});

/* ---------- W5: conjunto legado ---------- */
console.log('[W5] envio do conjunto legado');
check('.script com CSV ALTA irmão é ALTA; .sig com pak irmão é MÉDIA', function () {
  const sibs = ['Dialogue/Boro.csv', 'Dialogue/Boro.script',
    'Content/Paks/Game.pak', 'Content/Paks/Game.sig'];
  assert.strictEqual(csvlangs.classifyLegacyFile('Dialogue/Boro.script', sibs).category, 'ALTA');
  assert.strictEqual(csvlangs.classifyLegacyFile('Content/Paks/Game.sig', sibs).category, 'MÉDIA');
});
check('conjunto: pak+.sig+.script+DT+CSV com nota de cifragem', function () {
  const info = pakindex.inspectPak(pakEncPath);
  const set = csvlangs.legacySendSet([
    { rel: 'TheClearing/Content/Paks/Game.pak', size: 1000, category: 'MÉDIA' },
    { rel: 'TheClearing/Content/Paks/Game.sig', size: 10, category: 'BAIXA' },
    { rel: 'TheClearing/Content/Data/Dialogue/Boro.csv', size: 100, category: 'ALTA' },
    { rel: 'TheClearing/Content/Data/Dialogue/Boro.script', size: 50, category: 'BAIXA' },
    { rel: 'TheClearing/Content/Data/Dialogue/Localization/DT_Boro.uasset', size: 80, category: 'MÉDIA' },
    { rel: 'Engine/Binaries/ThirdParty/CEF3/locales/pt-BR.pak', size: 5, category: 'BAIXA' }
  ], { pakInfoByRel: { 'TheClearing/Content/Paks/Game.pak': info } });
  const rels = set.toSend.map(function (t) { return t.rel; });
  assert.strictEqual(rels.length, 5, JSON.stringify(rels));
  assert.ok(!rels.some(function (r) { return /CEF3/.test(r); }));
  const pak = set.toSend.find(function (t) { return /\.pak$/.test(t.rel); });
  assert.ok(/cifradas com AES/.test(pak.why), pak.why);
  assert.ok(set.toSend.some(function (t) { return t.role === 'assinatura-pak'; }));
  assert.ok(set.toSend.some(function (t) { return t.role === 'estrutura-dialogo'; }));
  assert.ok(set.toSend.some(function (t) { return t.role === 'datatable-dialogo'; }));
});

/* ---------- W3: versão PE ---------- */
console.log('[W3] versão UE do recurso PE em UTF-16LE');
const bootstrapExe = w('jogo/clearing.exe', buildPeWithVersion('++UE4+Release-4.27-CL-0'));
check('recurso RT_VERSION além de 256 KB: 4.27 lida em UTF-16LE', function () {
  const info = peversion.readPeVersionInfo(bootstrapExe);
  assert.strictEqual(info.ok, true, info.error);
  assert.strictEqual(info.ueVersion, '4.27');
  assert.strictEqual(info.ueGeneration, 'UE4');
  assert.strictEqual(info.encoding, 'UTF-16LE');
  assert.strictEqual(info.productName, 'The Clearing');
});
check('exe sem recurso: null declarado, sem chute', function () {
  const p = w('jogo/sem-recurso.exe', Buffer.from('MZ executável sintético'));
  const info = peversion.readPeVersionInfo(p);
  assert.strictEqual(info.ueVersion, null);
  assert.ok(info.error);
});

/* ---------- integração detectors: jogo tipo Wanderstop ---------- */
console.log('[W1+W3+W6+W7] detectors num jogo legado cifrado/assinado');
const game = path.join(tmp, 'wanderstop-like');
w('wanderstop-like/clearing.exe', buildPeWithVersion('++UE4+Release-4.27-CL-0'));
w('wanderstop-like/TheClearing/Binaries/Win64/clearing-Win64-Shipping.exe',
  Buffer.from('MZ shipping sintético sem string na cabeça'));
w('wanderstop-like/TheClearing/Content/Paks/TheClearing-WindowsNoEditor.pak',
  buildPakV11(LOCRES_ENTRIES));
w('wanderstop-like/TheClearing/Content/Paks/TheClearing-WindowsNoEditor.sig',
  Buffer.alloc(637));
w('wanderstop-like/TheClearing/Content/Data/Dialogue/Boro.csv', dialogueCsv);
w('wanderstop-like/TheClearing/Content/Data/Dialogue/Boro.script', '{}');
for (let i = 0; i < 5; i++) {
  w('wanderstop-like/Engine/Binaries/ThirdParty/CEF3/Win64/locales/l' + i + '.pak',
    Buffer.alloc(64));
}
w('wanderstop-like/_CommonRedist/DirectX/Jun2010/dxsetup.exe', Buffer.alloc(64));
w('wanderstop-like/_CommonRedist/vcredist/VC_redist.x64.exe', Buffer.alloc(64));

check('versão exata 4.27 do bootstrap, backend legado, proteção criptografado', function () {
  const r = detectors.detect(game, NO_PARENTS);
  assert.strictEqual(r.winner.id, 'unreal', JSON.stringify(r.candidates.map(function (c) { return c.id; })));
  assert.strictEqual(r.winner.version, '4.27');
  assert.ok(/recurso de versão PE \(UTF-16LE\)/.test(r.winner.versionSource),
    r.winner.versionSource);
  assert.strictEqual(r.winner.backend, '.pak clássico (legado)');
  assert.strictEqual(r.protection.level, 'criptografado');
  const warn = r.winner.warnings.join(' ');
  assert.ok(/chave AES/.test(warn), warn);
  assert.ok(/assinad/i.test(warn), warn);
});
check('rota/ferramentas legadas sem narrativa Zen/UnrealReZen', function () {
  const r = detectors.detect(game, NO_PARENTS);
  assert.ok(!/UnrealReZen|Zen/.test(r.winner.pipeline), r.winner.pipeline);
  assert.ok(/repak\/FModel/.test(r.winner.pipeline), r.winner.pipeline);
  assert.ok(r.winner.tools.indexOf('repak') >= 0);
  assert.ok(r.winner.tools.indexOf('unrealrezen') < 0, JSON.stringify(r.winner.tools));
});
check('pakInfo resumido com .locres en/fr p/ a outra frente ligar', function () {
  const r = detectors.detect(game, NO_PARENTS);
  const info = r.winner.paths.pakInfo;
  assert.ok(info, 'sem pakInfo');
  assert.strictEqual(info.entriesEncrypted, true);
  assert.strictEqual(info.signed, true);
  assert.deepStrictEqual(info.locres.cultures, ['en', 'fr']);
  assert.ok(info.risks.some(function (x) { return x.type === 'criptografia'; }));
});
check('W7/W6: _CommonRedist e CEF são fora do jogo', function () {
  assert.strictEqual(detectors.isNonGamePath('_CommonRedist/DirectX/Jun2010/dxsetup.exe'), true);
  assert.strictEqual(detectors.isNonGamePath(
    'Engine/Binaries/ThirdParty/CEF3/Win64/locales/pt-BR.pak'), true);
  assert.strictEqual(detectors.isNonGamePath(
    'TheClearing/Content/Paks/TheClearing-WindowsNoEditor.pak'), false);
});

/* ---------- W6: formatdetect ---------- */
console.log('[W6] formatdetect sem CEF, rota por geração');
const fdGame = path.join(tmp, 'fd-legado');
w('fd-legado/TheClearing/Content/Paks/Game.pak', buildPakV11(LOCRES_ENTRIES));
w('fd-legado/TheClearing/Content/Data/DT_Alta.uasset',
  Buffer.concat([Buffer.from([0xc1, 0x83, 0x2a, 0x9e]), Buffer.alloc(124)]));
for (let i = 0; i < 5; i++) {
  w('fd-legado/Engine/Binaries/ThirdParty/CEF3/Win64/locales/l' + i + '.pak',
    Buffer.alloc(64));
}
w('fd-legado/_CommonRedist/DirectX/redist.pak', Buffer.alloc(64));
check('CEF/redist fora da contagem, declarados; rota UE4 sem Zen', function () {
  const r = fd.detectFolder(fdGame);
  assert.strictEqual(r.containers.pak, 1, JSON.stringify(r.containers));
  assert.strictEqual(r.excludedContainers, 6);
  assert.strictEqual(r.route.kind, 'legacy');
  const texto = r.route.steps.concat(r.route.warnings).join(' ');
  assert.ok(/repak ou FModel/.test(texto), texto);
  assert.ok(!/UnrealReZen/.test(texto), texto);
  assert.ok(/sem IoStore/.test(texto), texto);
});
check('rota legada cita cifragem/assinatura quando informadas', function () {
  const info = pakindex.inspectPak(pakEncPath);
  const prot = pakindex.protectionFromPak(info, { signed: true });
  const r = fd.detectFolder(fdGame, { pakProtection: prot });
  const texto = r.route.steps.concat(r.route.warnings).join(' ');
  assert.ok(/chave AES/.test(texto), texto);
  assert.ok(/assinad/i.test(texto), texto);
});
check('só .pak sem .uasset: rota legada repak/FModel, sem Zen', function () {
  const only = path.join(tmp, 'fd-so-pak');
  w('fd-so-pak/Content/Paks/Game.pak', buildPakV11(LOCRES_ENTRIES));
  const r = fd.detectFolder(only);
  assert.strictEqual(r.route.kind, 'none');
  const texto = r.route.steps.join(' ');
  assert.ok(/repak ou FModel/.test(texto), texto);
  assert.ok(!/UnrealReZen|Zen originais/.test(texto), texto);
});

/* ---------- S7/S8/scan.js ---------- */
console.log('[S7/S8/scan.js]');
check('S7: pasta vazia além da profundidade não omite nem gera nota', function () {
  fs.mkdirSync(path.join(tmp, 'profundo-vazio/a/b/c/d'), { recursive: true });
  w('profundo-vazio/a/b/arquivo.txt', 'x');
  const inv = detectors.limitedInventory(path.join(tmp, 'profundo-vazio'),
    { maxDepth: 2 });
  assert.strictEqual(inv.depthOmitted, false);
  assert.strictEqual(inv.inventoryNote, null);
});
check('S7: arquivo além da profundidade omite e gera nota', function () {
  w('profundo-cheio/a/b/c/d/arquivo.txt', 'x');
  const inv = detectors.limitedInventory(path.join(tmp, 'profundo-cheio'),
    { maxDepth: 2 });
  assert.strictEqual(inv.depthOmitted, true);
  assert.ok(/profundidade/.test(inv.inventoryNote || ''), inv.inventoryNote);
});
check('S7: detect com inventário injetado sintetiza a mesma nota', function () {
  const r = detectors.detect(game, { checkParents: false,
    files: [{ rel: 'a.txt', full: path.join(game, 'a.txt'), size: 1 }],
    depthOmitted: true });
  assert.strictEqual(r.depthOmitted, true);
  assert.ok(/profundidade/.test(r.inventoryNote || ''), r.inventoryNote);
});
check('S8: ids Unity alinhados (assetripper/uabea/unitypy)', function () {
  const unity = detectors.listDetectors().find(function (d) { return d.id === 'unity'; });
  assert.deepStrictEqual(unity.tools, ['assetripper', 'uabea', 'unitypy']);
});
check('scan.js legado é o mesmo módulo que scanner.js (sem veredito antigo)', function () {
  assert.strictEqual(require('../src/scan'), require('../src/scanner'));
});

console.log('\n' + passed + '/' + total + ' testes PASS');
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignora */ }
process.exitCode = passed === total ? 0 : 1;

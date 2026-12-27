'use strict';
/* Leitor somente-leitura do diretório de .pck do Godot (GDPC) —
   Scanner v4.0.3, item D1 do dogfooding do Dome Keeper (20/12/2026).

   Por que existe: no gabarito, o jogo tinha 36 línguas e pipeline
   CSV→OptimizedTranslation prontos (pt_BR profissional, pt_PT da
   comunidade), mas o Scanner disse languages: [] + risco sem-pipeline,
   porque a evidência mora DENTRO do diretório do .pck — índice em
   claro com os nomes localization_<locale>.<locale>.translation, o
   localization.csv-fonte, completion_rates.json, project.binary e 30
   .fontdata — e o Scanner só lia o cabeçalho GDPC. Este módulo lê
   exatamente o cabeçalho + diretório (seek por fd, nunca o arquivo
   inteiro: o .pck do gabarito tem 1 GB), sem extrair em massa, sem
   executar nada do jogo. Entrada pequena e não cifrada pode ser lida
   sob teto (project.godot/project.binary, completion_rates.json,
   CSV-fonte) — é leitura de evidência, não extração.

   Formatos GDPC 0–4 (little-endian):
   - magic "GDPC", u32 formato, u32 major/minor/patch do motor;
   - formato ≥2: u32 pack_flags (bit0 diretório cifrado, bit1
     file_base relativo ao início do PCK, bit2 bundle sparse) e
     u64 file_base;
   - formato ≥3: u64 directory_offset (relativo ao início do PCK;
     0 = diretório logo após o cabeçalho);
   - formato 4 com diretório cifrado + sparse: salt de 32 bytes após
     o directory_offset;
   - 64 bytes reservados;
   - diretório: u32 file_count; por entrada u32 path_len, caminho
     UTF-8 (com padding p/ múltiplo de 4 ou sem — os dois são
     tolerados, ver parseDirectory), u64 offset, u64 size, 16B md5
     e, no formato ≥2, u32 flags (bit0 cifrada, bit1 remoção,
     bit2 delta no formato 4).
   Offset absoluto: formato ≥2 = (relativo ? baseOffset : 0) +
   file_base + storedOffset. Atenção ao caso comum: em .pck separado
   o file_base já é absoluto no arquivo (Dome Keeper: pack_flags=0,
   file_base=1027088, logo após o diretório); o bit1 só soma o
   baseOffset quando o PCK está embutido num executável e o file_base
   foi gravado relativo ao início do PCK. Formato 0/1 não tem
   flags/file_base e o offset gravado já é absoluto no arquivo
   hospedeiro (não somar baseOffset).

   Honestidade: magic errado, truncado, contagem/caminho absurdos e
   formato futuro degradam para ok:false + motivo em pt-BR, sem
   lançar. Diretório cifrado é fato declarado, não falha: ok:true,
   directoryEncrypted:true, entries:[] — ausência de lista nunca vira
   afirmação de ausência de línguas/pipeline. Língua só sai de nome
   de .translation com locale reconhecível (pt_BR ≠ pt_PT pelo nome
   completo); nome ambíguo não inventa língua. Registro do projeto
   não lido nunca vira "língua morta".

   v4.0.4 (Halls of Torment H1/H2/H4/H5/H6): o segundo pipeline do
   Godot, gettext .po em texto claro, entra no mesmo índice —
   .po com locale reconhecível é língua (pt_BR ≠ pt_PT, cz e es_XL
   tolerados sem inventar locale), .po sem locale ou fora de pasta
   de tradução é candidato a morto/de trabalho, registro do projeto
   aceita .po/.csv além de .translation, counts ganha po/gdc ao
   lado dos atuais, fonte segue .import até .fontdata ou .res
   provado, e o parser .po puro (gettext-po.js) é reexportado.
   Campos existentes não somem nem mudam de sentido. */

const fs = require('fs');
const util = require('util');
const gettextPo = require('./gettext-po');

const PCK_MAGIC = 'GDPC';
const MAX_FORMAT_VERSION = 4;
const DEFAULT_MAX_ENTRIES = 500000;
const HARD_MAX_ENTRIES = 2000000;
const DEFAULT_MAX_PATH_LENGTH = 4096;
const HARD_MAX_PATH_LENGTH = 65536;
const DEFAULT_MAX_ENTRY_BYTES = 4 * 1024 * 1024;
const HARD_MAX_ENTRY_BYTES = 256 * 1024 * 1024;
const READ_CHUNK_BYTES = 256 * 1024;

/* pack_flags (formato ≥2) e flags de entrada (formato ≥2). */
const PACK_FLAG_DIRECTORY_ENCRYPTED = 1;
const PACK_FLAG_FILEBASE_RELATIVE = 2;
const PACK_FLAG_SPARSE_BUNDLE = 4;
const ENTRY_FLAG_ENCRYPTED = 1;
const ENTRY_FLAG_REMOVAL = 2;
const ENTRY_FLAG_DELTA = 4; /* só formato 4 */

function clampOpt(value, fallback, hardMax) {
  if (typeof value !== 'number' || !isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), hardMax);
}
function saneBaseOffset(value) {
  if (typeof value !== 'number' || !isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

/* Lê um intervalo do arquivo com teto; devolve Buffer (pode ser menor
   no EOF) ou null em erro. Nunca lança. */
function readRange(fd, start, length) {
  try {
    const buf = Buffer.alloc(length);
    const got = fs.readSync(fd, buf, 0, length, start);
    return buf.slice(0, got);
  } catch (e) { return null; }
}

/* Leitor sequencial sobre fd com buffer próprio: o diretório é lido
   em pedaços (seek + leitura), nunca o arquivo inteiro. Falhas viram
   Error interno com motivo em pt-BR, capturado por quem chama —
   nunca escapa do módulo. */
function fdReader(fd, startPos) {
  let buf = Buffer.alloc(0);
  let bufStart = startPos; /* posição absoluta de buf[0] */
  let idx = 0;             /* cursor dentro de buf */
  let valid = 0;           /* bytes válidos em buf */
  function pos() { return bufStart + idx; }
  function ensure(n) {
    if (valid - idx >= n) return true;
    const remaining = valid - idx;
    const capacity = Math.max(READ_CHUNK_BYTES, n);
    const next = Buffer.alloc(capacity);
    if (remaining > 0) buf.copy(next, 0, idx, valid);
    const readFrom = bufStart + valid;
    buf = next;
    bufStart = pos();
    idx = 0;
    valid = remaining;
    while (valid < capacity) {
      let got;
      try {
        got = fs.readSync(fd, buf, valid, capacity - valid, readFrom + (valid - remaining));
      } catch (e) { return false; }
      if (got <= 0) break;
      valid += got;
    }
    return valid >= n;
  }
  function need(n, what) {
    if (!ensure(n)) {
      throw new Error('arquivo truncado ao ler ' + what +
        ' (posição ' + pos() + ')');
    }
  }
  return {
    get pos() { return pos(); },
    bytes: function (n, what) {
      need(n, what || 'bytes do diretório');
      const out = Buffer.from(buf.slice(idx, idx + n));
      idx += n;
      return out;
    },
    skip: function (n) {
      if (valid - idx >= n) { idx += n; return; }
      const target = pos() + n;
      buf = Buffer.alloc(0);
      bufStart = target;
      idx = 0;
      valid = 0;
    },
    u32: function (what) {
      need(4, what || 'valor de 32 bits');
      const v = buf.readUInt32LE(idx);
      idx += 4;
      return v;
    },
    u64: function (what) {
      need(8, what || 'valor de 64 bits');
      const v = buf.readBigUInt64LE(idx);
      idx += 8;
      if (v > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error('valor de 64 bits fora da faixa segura em ' +
          (what || 'campo do PCK') + ': ' + v.toString());
      }
      return Number(v);
    }
  };
}

const utf8Strict = new util.TextDecoder('utf-8', { fatal: true });

/* Caminho normalizado: barras p/ frente, sem res://, sem ./ ou /
   iniciais, sem barras duplicadas. O registro do projeto cita
   res://...; o índice pode ou não citar — normalizar dos dois lados
   é o que permite confrontar sem inventar diferença. */
function normalizePckPath(raw) {
  let p = String(raw == null ? '' : raw).replace(/\\/g, '/');
  p = p.replace(/^res:\/+/i, '');
  p = p.replace(/\/{2,}/g, '/');
  p = p.replace(/^\.\//, '').replace(/^\//, '');
  return p;
}

/* Valida o caminho lido do diretório: UTF-8 estrito, sem NUL interno
   nem controles. É também a trava que permite distinguir o modo de
   padding: leitura desalinhada cai aqui ou numa contagem absurda. */
function decodeEntryPath(rawBytes) {
  let end = rawBytes.length;
  while (end > 0 && rawBytes[end - 1] === 0) end--; /* padding incluso no path_len */
  if (end === 0) throw new Error('caminho de entrada vazio no diretório do PCK');
  let text;
  try {
    text = utf8Strict.decode(rawBytes.slice(0, end));
  } catch (e) {
    throw new Error('caminho de entrada não é UTF-8 válido no diretório do PCK');
  }
  if (/[\u0000-\u001f\u007f]/.test(text)) {
    throw new Error('caminho de entrada com caracteres de controle no diretório do PCK');
  }
  const normalized = normalizePckPath(text);
  if (!normalized) throw new Error('caminho de entrada vazio no diretório do PCK');
  return normalized;
}

/* Lê o diretório a partir de dirStart. padded=true é o layout que o
   Godot grava (padding p/ múltiplo de 4 depois do caminho, ou já
   incluso no path_len); padded=false tolera gravador sem padding.
   Quem chama tenta o modo canônico e, se ele não fechar, o outro —
   os dois nunca se misturam num mesmo arquivo. Lança Error interno
   com motivo em pt-BR em qualquer estrutura implausível. */
function parseDirectory(fd, dirStart, ctx, padded) {
  const reader = fdReader(fd, dirStart);
  const fileCount = reader.u32('a contagem de arquivos do diretório');
  if (fileCount > ctx.maxEntries) {
    throw new Error('contagem de arquivos implausível no diretório do PCK: ' +
      fileCount + ' (teto de leitura ' + ctx.maxEntries + ')');
  }
  /* Cada entrada ocupa no mínimo path_len(4)+1+offset(8)+size(8)+
     md5(16)+flags(4 se formato ≥2): se nem isso cabe no resto do
     arquivo, a contagem é absurda ou o arquivo está truncado. */
  const minEntryBytes = 4 + 1 + 8 + 8 + 16 + (ctx.formatVersion >= 2 ? 4 : 0);
  const remaining = ctx.fileSize - dirStart - 4;
  if (fileCount * minEntryBytes > remaining) {
    throw new Error('diretório do PCK truncado ou contagem absurda: ' +
      fileCount + ' arquivos não cabem nos ' + Math.max(remaining, 0) +
      ' bytes restantes do arquivo');
  }
  const entries = [];
  let encryptedEntries = 0;
  let removalEntries = 0;
  for (let i = 0; i < fileCount; i++) {
    const pathLen = reader.u32('o tamanho do caminho da entrada ' + i);
    if (pathLen === 0 || pathLen > ctx.maxPathLength + 3) {
      throw new Error('tamanho de caminho implausível na entrada ' + i +
        ' do diretório do PCK: ' + pathLen + ' (teto ' + ctx.maxPathLength + ')');
    }
    const rawPath = reader.bytes(pathLen, 'o caminho da entrada ' + i);
    const entryPath = decodeEntryPath(rawPath);
    if (padded) reader.skip((4 - (pathLen % 4)) % 4);
    const storedOffset = reader.u64('o offset da entrada ' + i);
    const size = reader.u64('o tamanho da entrada ' + i);
    reader.skip(16); /* md5 da entrada — não conferimos conteúdo aqui */
    const flags = ctx.formatVersion >= 2
      ? reader.u32('as flags da entrada ' + i) : 0;
    const encrypted = (flags & ENTRY_FLAG_ENCRYPTED) !== 0;
    const removal = (flags & ENTRY_FLAG_REMOVAL) !== 0;
    const delta = ctx.formatVersion === 4 &&
      (flags & ENTRY_FLAG_DELTA) !== 0;
    let offset;
    if (ctx.formatVersion >= 2) {
      offset = (ctx.fileBaseRelative ? ctx.baseOffset : 0) +
        ctx.fileBase + storedOffset;
    } else {
      offset = storedOffset; /* já absoluto no arquivo hospedeiro */
    }
    /* Entrada presente tem que morar dentro do arquivo — é o que
       reprova leitura desalinhada de padding. Sparse/removal/delta
       ficam fora: os dados podem morar em outro bundle ou nem
       existir neste arquivo. */
    if (!ctx.sparseBundle && !removal && !delta &&
        (offset > ctx.fileSize || size > ctx.fileSize - offset)) {
      throw new Error('entrada "' + entryPath + '" aponta para fora do ' +
        'arquivo (offset ' + offset + ', tamanho ' + size + ', arquivo ' +
        ctx.fileSize + ' bytes) — PCK truncado ou diretório ilegível');
    }
    if (encrypted) encryptedEntries++;
    if (removal) removalEntries++;
    entries.push({
      path: entryPath,
      offset: offset,
      storedOffset: storedOffset,
      size: size,
      flags: flags,
      encrypted: encrypted,
      removal: removal,
      delta: delta
    });
  }
  return {
    entries: entries,
    fileCount: fileCount,
    encryptedEntries: encryptedEntries,
    removalEntries: removalEntries
  };
}

/* Lê cabeçalho + diretório de um .pck (ou PCK embutido, com
   opts.baseOffset apontando o início do PCK dentro do executável).
   opts: { baseOffset, maxEntries, maxPathLength }.
   Devolve sempre um objeto (nunca lança):
   { ok, formatVersion, engineVersion ('4.2.2'|null), packFlags,
     directoryEncrypted, sparseBundle, fileBase,
     directoryOffset (null se formato <3), baseOffset,
     entries: [{ path, offset (absoluto resolvido), storedOffset,
       size, flags, encrypted, removal, delta }],
     fileCount, encryptedEntries, removalEntries,
     error (null ou motivo em pt-BR) }
   Diretório cifrado: ok:true, entries:[], error:null — fato
   declarado, não falha. */
function parsePckIndex(filePath, opts) {
  opts = opts || {};
  const baseOffset = saneBaseOffset(opts.baseOffset);
  const maxEntries = clampOpt(opts.maxEntries, DEFAULT_MAX_ENTRIES, HARD_MAX_ENTRIES);
  const maxPathLength = clampOpt(opts.maxPathLength,
    DEFAULT_MAX_PATH_LENGTH, HARD_MAX_PATH_LENGTH);
  const out = {
    ok: false, formatVersion: null, engineVersion: null, packFlags: 0,
    directoryEncrypted: false, sparseBundle: false, fileBase: 0,
    directoryOffset: null, baseOffset: baseOffset, entries: [],
    fileCount: 0, encryptedEntries: 0, removalEntries: 0, error: null
  };
  let fd = null;
  try {
    let st;
    try {
      st = fs.statSync(filePath);
    } catch (e) {
      out.error = 'Não consegui abrir o arquivo do PCK: ' +
        (e && e.message ? e.message : String(e));
      return out;
    }
    if (!st.isFile()) {
      out.error = 'O caminho do PCK não é um arquivo comum.';
      return out;
    }
    fd = fs.openSync(filePath, 'r');
    const fileSize = st.size;
    /* Cabeçalho mínimo: magic(4)+formato(4)+major/minor/patch(12). */
    const head = readRange(fd, baseOffset, 20);
    if (!head || head.length < 20) {
      out.error = 'Arquivo curto demais para ser um PCK do Godot ' +
        '(cabeçalho GDPC incompleto' +
        (baseOffset > 0 ? ' a partir do offset ' + baseOffset : '') + ').';
      return out;
    }
    if (head.slice(0, 4).toString('latin1') !== PCK_MAGIC) {
      out.error = 'Magia GDPC não encontrada' +
        (baseOffset > 0 ? ' no offset ' + baseOffset : ' no início do arquivo') +
        ' — não é um .pck do Godot (ou o PCK embutido não começa aí).';
      return out;
    }
    const formatVersion = head.readUInt32LE(4);
    out.formatVersion = formatVersion;
    const major = head.readUInt32LE(8);
    const minor = head.readUInt32LE(12);
    const patch = head.readUInt32LE(16);
    if (major >= 1 && major <= 20 && minor <= 99 && patch <= 99) {
      out.engineVersion = major + '.' + minor + '.' + patch;
    }
    if (formatVersion > MAX_FORMAT_VERSION) {
      out.error = 'Formato de PCK futuro não suportado: GDPC v' +
        formatVersion + ' (este leitor conhece até a v' +
        MAX_FORMAT_VERSION + ') — diretório não lido, línguas ' +
        'desconhecidas, não afirmo ausência de pipeline.';
      return out;
    }
    const reader = fdReader(fd, baseOffset + 20);
    let packFlags = 0;
    let fileBase = 0;
    let directoryOffset = null;
    if (formatVersion >= 2) {
      packFlags = reader.u32('as pack_flags do cabeçalho');
      fileBase = reader.u64('o file_base do cabeçalho');
    }
    if (formatVersion >= 3) {
      directoryOffset = reader.u64('o directory_offset do cabeçalho');
    }
    const directoryEncrypted =
      (packFlags & PACK_FLAG_DIRECTORY_ENCRYPTED) !== 0;
    const fileBaseRelative =
      (packFlags & PACK_FLAG_FILEBASE_RELATIVE) !== 0;
    const sparseBundle = (packFlags & PACK_FLAG_SPARSE_BUNDLE) !== 0;
    if (formatVersion === 4 && directoryEncrypted && sparseBundle) {
      reader.skip(32); /* salt da cifragem do diretório sparse */
    }
    reader.skip(64); /* reservados */
    const headerEnd = reader.pos;
    out.packFlags = packFlags;
    out.directoryEncrypted = directoryEncrypted;
    out.sparseBundle = sparseBundle;
    out.fileBase = fileBase;
    out.directoryOffset = directoryOffset;
    if (directoryEncrypted) {
      /* Fato declarado: sem a chave não há lista — e lista vazia
         aqui NÃO significa jogo sem línguas. */
      out.ok = true;
      return out;
    }
    let dirStart = headerEnd;
    if (formatVersion >= 3 && directoryOffset !== 0) {
      dirStart = baseOffset + directoryOffset;
    }
    if (dirStart < baseOffset || dirStart + 4 > fileSize) {
      out.error = 'Diretório do PCK aponta para fora do arquivo ' +
        '(posição ' + dirStart + ', arquivo ' + fileSize +
        ' bytes) — PCK truncado ou directory_offset ilegível.';
      return out;
    }
    const ctx = {
      formatVersion: formatVersion,
      fileSize: fileSize,
      baseOffset: baseOffset,
      fileBase: fileBase,
      fileBaseRelative: fileBaseRelative,
      sparseBundle: sparseBundle,
      maxEntries: maxEntries,
      maxPathLength: maxPathLength
    };
    let parsed = null;
    let firstError = null;
    for (const padded of [true, false]) {
      try {
        parsed = parseDirectory(fd, dirStart, ctx, padded);
        break;
      } catch (e) {
        if (!firstError) firstError = e;
      }
    }
    if (!parsed) {
      out.error = 'Não consegui ler o diretório do PCK: ' +
        (firstError && firstError.message ? firstError.message : 'motivo desconhecido');
      return out;
    }
    out.ok = true;
    out.entries = parsed.entries;
    out.fileCount = parsed.fileCount;
    out.encryptedEntries = parsed.encryptedEntries;
    out.removalEntries = parsed.removalEntries;
    return out;
  } catch (e) {
    out.ok = false;
    out.entries = [];
    out.error = 'Não consegui ler o PCK: ' +
      (e && e.message ? e.message : String(e));
    return out;
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* ignora */ } }
  }
}

/* Lê UMA entrada pequena e não cifrada (evidência: project.godot,
   project.binary, completion_rates.json, CSV-fonte). Somente
   leitura, sob teto (padrão 4 MiB). Devolve Buffer ou null —
   null se cifrada/remoção/delta, acima do teto, fora do arquivo
   ou qualquer erro. Nunca lança, nunca extrai em massa. */
function readPckEntry(filePath, entry, opts) {
  opts = opts || {};
  const maxBytes = clampOpt(opts.maxBytes,
    DEFAULT_MAX_ENTRY_BYTES, HARD_MAX_ENTRY_BYTES);
  try {
    if (!entry || typeof entry !== 'object') return null;
    if (entry.encrypted || entry.removal || entry.delta) return null;
    const offset = entry.offset;
    const size = entry.size;
    if (typeof offset !== 'number' || typeof size !== 'number' ||
        !isFinite(offset) || !isFinite(size) ||
        offset < 0 || size < 0 ||
        Math.floor(offset) !== offset || Math.floor(size) !== size) {
      return null;
    }
    if (size > maxBytes) return null;
    if (size === 0) return Buffer.alloc(0);
    const st = fs.statSync(filePath);
    if (!st.isFile()) return null;
    if (offset > st.size || size > st.size - offset) return null;
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = readRange(fd, offset, size);
      if (!buf || buf.length !== size) return null;
      return buf;
    } finally {
      try { fs.closeSync(fd); } catch (e) { /* ignora */ }
    }
  } catch (e) {
    return null;
  }
}

/* ---------- línguas a partir dos nomes do índice ---------- */

/* Códigos ISO 639-1 (+ fil, comum em Godot: fil_PH). Nome de arquivo
   só vira língua se o subtag de língua estiver aqui — "ui", "data",
   "main" e afins não inventam língua. Aliases antigos de locale
   (jp→ja, in→id, iw→he) são normalizados. */
const LANGUAGE_CODES = new Set((
  'aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ' +
  'ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff ' +
  'fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy ia id ie ' +
  'ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv ' +
  'kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na ' +
  'nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm ' +
  'rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ' +
  'ta te tg th ti tk tl tn to tr ts tt ty ug uk ur uz ve vi vo wa wo ' +
  'xh yi yo za zh zu fil'
).split(' '));
const LANGUAGE_ALIASES = { jp: 'ja', in: 'id', iw: 'he' };

/* Códigos fora do ISO 639-1 que jogo real usa como locale e que são
   tolerados COMO ESTÃO, sem "corrigir" para o ISO (H1: cz continua
   cz, nunca vira cs inventado; es_XL já passa como região XL em
   maiúsculas e continua es_XL). Lista curta de propósito: código
   desconhecido qualquer não vira língua. */
const NON_ISO_LANGUAGE_CODES = new Set(['cz']);

/* Região em minúsculas (pt_br) só vale para par língua-região comum
   (COMMON_LOCALE_PAIRS): com a região em maiúsculas (pt_BR, forma
   canônica do Godot) qualquer par vale, mas em minúsculas
   "to_do.translation" é nome ambíguo, não língua inventada. */
const COMMON_LOCALE_PAIRS = new Set((
  'pt_BR pt_PT en_US en_GB en_CA en_AU es_ES es_AR es_MX es_CL es_CO ' +
  'es_PE fr_FR fr_CA de_DE de_AT de_CH it_IT ja_JP ko_KR zh_CN zh_TW ' +
  'zh_HK ru_RU uk_UA pl_PL nl_NL nl_BE da_DK sv_SE nb_NO nn_NO no_NO ' +
  'fi_FI tr_TR ar_SA ar_EG he_IL el_GR hr_HR sr_RS cs_CZ sk_SK sl_SI ' +
  'hu_HU ro_RO bg_BG et_EE lv_LV lt_LT id_ID ms_MY vi_VN th_TH fil_PH ' +
  'hi_IN bn_BD fa_IR ur_PK ca_ES eu_ES gl_ES is_IS ga_IE cy_GB mt_MT ' +
  'sq_AL mk_MK bs_BA ka_GE hy_AM az_AZ kk_KZ uz_UZ mn_MN'
).split(' '));
const KNOWN_SCRIPTS = {
  hans: 'Hans', hant: 'Hant', latn: 'Latn', cyrl: 'Cyrl',
  arab: 'Arab', hebr: 'Hebr', grek: 'Grek', armn: 'Armn',
  geor: 'Geor', deva: 'Deva', thai: 'Thai', hang: 'Hang'
};

function normalizeLanguage(raw) {
  const lang = String(raw || '').toLowerCase();
  if (LANGUAGE_ALIASES[lang]) return LANGUAGE_ALIASES[lang];
  if (NON_ISO_LANGUAGE_CODES.has(lang)) return lang; /* cz como está */
  return LANGUAGE_CODES.has(lang) ? lang : null;
}

/* Monta { code: 'pt-BR', locale: 'pt_BR' } a partir das partes já
   validadas. Código é BCP-47 com hífen; locale é a forma do Godot
   com underscore — os dois nomeiam a mesma língua sem misturar
   pt-BR com pt-PT. */
function makeLocale(lang, script, region) {
  const parts = [lang];
  if (script) parts.push(script);
  if (region) parts.push(region);
  return { code: parts.join('-'), locale: parts.join('_') };
}

/* Locale exato de um token inteiro ("pt_BR", "pt-BR", "zh_Hans",
   "es_419", "fr") ou null. Usado em locale_filter e em pasta de
   locale. Região em minúsculas só vale se conhecida. */
function parseExactLocale(token) {
  const m = /^([A-Za-z]{2,3})(?:[_-]([A-Za-z]{4}))?(?:[_-]([A-Za-z]{2}|[0-9]{3}))?$/
    .exec(String(token || '').trim());
  if (!m) return null;
  const lang = normalizeLanguage(m[1]);
  if (!lang) return null;
  let script = null;
  let region = null;
  if (m[2]) {
    script = KNOWN_SCRIPTS[m[2].toLowerCase()] || null;
    if (!script) return null;
  }
  if (m[3]) {
    if (/^[0-9]{3}$/.test(m[3])) region = m[3];
    else if (/^[A-Z]{2}$/.test(m[3])) region = m[3];
    else if (COMMON_LOCALE_PAIRS.has(lang + '_' + m[3].toUpperCase())) {
      region = m[3].toUpperCase();
    } else return null;
  }
  return makeLocale(lang, script, region);
}

/* Procura lang[_-]REGIÃO / lang[_-]Script dentro de um segmento de
   nome ("localization_pt_BR", "texts_en_US_v2"). Devolve a última
   ocorrência válida do segmento — no nome do Godot o locale que
   manda é o do fim (localization_pt_BR.pt_BR: os dois coincidem;
   se divergirem, o segmento final é o slot de locale). */
function findLocaleInSegment(segment) {
  const re = /(?:^|[_\- ])([A-Za-z]{2,3})[_-]([A-Z]{2}|[0-9]{3}|[A-Za-z]{2}|[A-Za-z]{4})(?=$|[_\- ])/g;
  let found = null;
  let m;
  while ((m = re.exec(segment)) !== null) {
    const lang = normalizeLanguage(m[1]);
    if (!lang) continue;
    const tail = m[2];
    if (/^[0-9]{3}$/.test(tail)) {
      found = makeLocale(lang, null, tail);
    } else if (/^[A-Z]{2}$/.test(tail)) {
      found = makeLocale(lang, null, tail);
    } else if (/^[A-Za-z]{2}$/.test(tail) &&
               COMMON_LOCALE_PAIRS.has(lang + '_' + tail.toUpperCase())) {
      found = makeLocale(lang, null, tail.toUpperCase());
    } else if (/^[A-Za-z]{4}$/.test(tail) &&
               KNOWN_SCRIPTS[tail.toLowerCase()]) {
      /* lang_Script pode vir seguido de _REGIÃO (zh_Hans_CN). */
      const rest = segment.slice(re.lastIndex);
      const rm = /^[_-]([A-Z]{2}|[0-9]{3})(?=$|[_\- ])/.exec(rest);
      found = makeLocale(lang, KNOWN_SCRIPTS[tail.toLowerCase()],
        rm ? rm[1] : null);
    }
  }
  return found;
}

/* Contexto que autoriza língua de código único (fr, en): nome ou
   pasta falando de localização/tradução/texto. Sem contexto, código
   único solto no meio do nome é ambíguo e não vira língua. */
const LOCALE_CONTEXT_RE =
  /(local|locale|lang|translat|texto|text|strings|string|dialog)/i;

/* Locale de um caminho de localização (.translation, .po ou .csv
   registrado): mesmas travas nos três formatos — pt_BR ≠ pt_PT,
   cz/es_XL como estão, nome ambíguo (edited_english, to_do, main)
   devolve null e não inventa língua. */
function extractLocaleFromLocalizationPath(rawPath) {
  const p = normalizePckPath(rawPath);
  const parts = p.split('/').filter(Boolean);
  if (!parts.length) return null;
  const base = parts[parts.length - 1];
  const stem = base.replace(/\.(translation|po|csv)$/i, '');
  const dotSegments = stem.split('.').filter(Boolean);
  /* Segmentos do nome, do último (slot de locale do Godot) p/ o
     primeiro: localization_pt_BR.pt_BR, pt_BR, texts_es_419_v2. */
  for (let i = dotSegments.length - 1; i >= 0; i--) {
    const found = findLocaleInSegment(dotSegments[i]);
    if (found) return found;
  }
  /* Pasta de locale: translations/pt_BR/strings.translation. */
  for (let i = parts.length - 2; i >= 0; i--) {
    const exact = parseExactLocale(parts[i]);
    if (exact && (exact.locale.indexOf('_') >= 0 ||
        LOCALE_CONTEXT_RE.test(p))) {
      return exact;
    }
  }
  /* Código único: nome inteiro (fr.translation) ou segmento final
     com contexto de localização (localization_fr, texts/fr). */
  const whole = parseExactLocale(stem);
  if (whole && whole.locale.indexOf('_') < 0) return whole;
  if (LOCALE_CONTEXT_RE.test(p)) {
    for (let i = dotSegments.length - 1; i >= 0; i--) {
      const tokens = dotSegments[i].split(/[_\- ]+/).filter(Boolean);
      const last = tokens[tokens.length - 1];
      const lang = last ? normalizeLanguage(last) : null;
      if (lang && /^[a-z]{2,3}$/.test(last)) return makeLocale(lang, null, null);
    }
  }
  return null;
}

/* Nome histórico (v4.0.3): mesmo extrator, agora também p/ .po/.csv. */
function extractLocaleFromTranslationPath(rawPath) {
  return extractLocaleFromLocalizationPath(rawPath);
}

/* Pasta de tradução: algum segmento do caminho fala de localização
   (translation/, translations/, localization/, locale/, lang/,
   i18n/, gettext/…). .po fora dela — ou sem locale reconhecível —
   é candidato a arquivo morto/de trabalho (H1: edited_english.po
   na raiz), mesmo quando o nome traz locale (pt_BR.po solto na
   raiz é língua E candidato: o confronto com o registro decide). */
const TRANSLATION_FOLDER_RE =
  /^(translation|translations|localization|localisation|locale|locales|lang|langs|language|languages|i18n|l10n|gettext|loc)$/i;
function isInTranslationFolder(rawPath) {
  const parts = normalizePckPath(rawPath).split('/').filter(Boolean);
  return parts.slice(0, -1).some(function (segment) {
    return segment.split(/[^A-Za-z0-9]+/).some(function (token) {
      return TRANSLATION_FOLDER_RE.test(token) ||
        /^local/i.test(token) || /^translat/i.test(token);
    });
  });
}

function entryPathOf(entry) {
  if (typeof entry === 'string') return normalizePckPath(entry);
  if (entry && typeof entry.path === 'string') {
    return normalizePckPath(entry.path);
  }
  return null;
}
function isRemovalEntry(entry) {
  return !!(entry && typeof entry === 'object' && entry.removal);
}

/* CSV de localização: .csv com loc/lang/translat/string como início
   de token do caminho/nome (localization.csv, en_strings.csv,
   translations/textos.csv). Token, não substring: block.csv e
   clock.csv não são localização. */
function isLocalizationCsv(p) {
  if (!/\.csv$/i.test(p)) return false;
  const tokens = p.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return tokens.some(function (t) {
    return t.indexOf('local') === 0 || t.indexOf('locale') === 0 ||
      t === 'loc' || t.indexOf('lang') === 0 ||
      t.indexOf('translat') === 0 || t.indexOf('string') === 0;
  });
}

/* ---------- fontes: seguir .import até o destino (H6) ---------- */

/* Extensões de fonte que o importador do Godot aceita. Um .import
   de fonte é "<fonte>.<ext>.import" (fonts/main.ttf.import); o
   destino exportado mora em .godot/imported/<fonte>.<ext>-<hash>.
   fontdata — ou .res quando a fonte vai como recurso exportado
   (gabarito: fonte latina principal em .res, só CJK em .fontdata).
   .res sem evidência de ser fonte NÃO vira fonte inventada. */
const FONT_SOURCE_EXT_RE = /\.(ttf|otf|woff2?|fon|fnt)$/i;
const FONT_DEST_EXT_RE = /\.(fontdata|res)$/i;

function fontImportSourcePath(p) {
  /* 'fonts/main.ttf.import' -> 'fonts/main.ttf'; idem .remap. */
  const m = /^(.+\.(?:ttf|otf|woff2?|fon|fnt))\.(?:import|remap)$/i.exec(p);
  return m ? m[1] : null;
}

/* Conteúdo de um .import do Godot (INI-like): importer/type da
   seção [remap], source_file e dest_files/path. Puro e defensivo:
   texto ilegível devolve campos vazios, nunca lança. Quem chama
   lê o .import sob teto (readPckEntry) e passa o texto; o índice
   sozinho também segue o destino pelo nome (ver analyzePckEntries).
   Devolve { importer, type, sourceFile, destFiles } com caminhos
   normalizados sem res://. */
function parseGodotImport(text) {
  const out = { importer: null, type: null, sourceFile: null, destFiles: [] };
  if (typeof text !== 'string' || text.length > 1024 * 1024) return out;
  const grab = function (key) {
    const m = new RegExp('^' + key + '\\s*=\\s*"([^"]*)"', 'm').exec(text);
    return m ? m[1] : null;
  };
  out.importer = grab('importer');
  out.type = grab('type');
  const source = grab('source_file');
  out.sourceFile = source ? normalizePckPath(source) : null;
  const dests = new Set();
  const destList = /dest_files\s*=\s*\[([^\]]*)\]/.exec(text);
  if (destList) {
    const quoted = destList[1].match(/"([^"]*)"/g) || [];
    for (const q of quoted) dests.add(normalizePckPath(q.slice(1, -1)));
  }
  const single = grab('path');
  if (single) dests.add(normalizePckPath(single));
  out.destFiles = Array.from(dests).filter(Boolean);
  return out;
}

/* O .import prova fonte? Importer/type de fonte, ou source_file
   com extensão de fonte. Import de textura apontando p/ .res não
   é fonte. */
function importProvesFont(parsed, importPath) {
  if (parsed) {
    if (parsed.importer && /font/i.test(parsed.importer)) return true;
    if (parsed.type && /font/i.test(parsed.type)) return true;
    if (parsed.sourceFile && FONT_SOURCE_EXT_RE.test(parsed.sourceFile)) {
      return true;
    }
  }
  return !!fontImportSourcePath(importPath || '');
}

/* Análise do índice (D1 + H1/H5/H6): línguas pelos .translation e
   pelos .po gettext, CSV de localização, contagens e arquivos de
   evidência. Entradas de remoção não contam como presente (o patch
   apaga o arquivo); counts.total é o total de entradas recebidas.
   Cifradas contam — o nome no índice já é evidência.
   opts opcional (H6): { importTexts: { caminho: texto } | Map,
   readImportText: function (caminho, entrada) -> texto|null } —
   conteúdo de .import/.remap lido sob teto por quem chama; sem
   opts, o destino da fonte é seguido pelo nome no índice.
   Devolve os campos da v4.0.3 e acrescenta, sem quebrar:
   { languages: [{ code, locale, files, source, sources }],
     translationFiles, poFiles, unregisteredPoCandidates,
     localizationCsvs,
     counts: { translation, po, csv, gd, gdc, fontdata,
               gdextension, total },
     fontFiles, fontDetails, completionFiles, projectFiles }
   - source é 'translation' se há .translation da língua, senão
     'po'; sources lista os formatos presentes (['translation'],
     ['po'] ou os dois) — pt_BR de .po nunca some atrás de .translation.
   - poFiles: todo .po presente; unregisteredPoCandidates: .po sem
     locale reconhecível ou fora de pasta de tradução (candidato a
     morto/de trabalho; o confronto com o registro decide).
   - counts.gd continua só .gd; counts.gdc conta bytecode .gdc.
   - fontFiles continua lista de caminhos (na ordem do índice);
     fontDetails detalha cada um: { path, kind, evidence,
     sourceImport } com evidence 'extensao' (.fontdata/fonte crua),
     'import-nome'/'remap-nome' (destino com hash casado pelo nome),
     'import-nome-irmao'/'remap-nome-irmao' (irmão de mesmo stem) ou
     'import-conteudo' (dest_files do .import lido). */
function analyzePckEntries(entries, opts) {
  opts = opts || {};
  const list = Array.isArray(entries) ? entries : [];
  const byLocale = new Map();
  const translationFiles = [];
  const poFiles = [];
  const unregisteredPoCandidates = [];
  const localizationCsvs = [];
  const completionFiles = [];
  const projectFiles = [];
  const counts = {
    translation: 0, po: 0, csv: 0, gd: 0, gdc: 0, fontdata: 0,
    gdextension: 0, total: list.length
  };
  /* Fontes coletadas com a posição no índice p/ ordem estável. */
  const fontByPath = new Map();
  const addFont = function (path, index, kind, evidence, sourceImport) {
    const existing = fontByPath.get(path);
    if (existing) {
      /* Evidência mais forte substitui a fraca; posição fica a 1ª. */
      const rank = { extensao: 1, 'import-nome-irmao': 2,
        'remap-nome-irmao': 2, 'import-nome': 3, 'remap-nome': 3,
        'import-conteudo': 4 };
      if ((rank[evidence] || 0) > (rank[existing.evidence] || 0)) {
        existing.evidence = evidence;
        existing.sourceImport = sourceImport || existing.sourceImport;
      }
      return;
    }
    fontByPath.set(path, {
      path: path, kind: kind, evidence: evidence,
      sourceImport: sourceImport || null, _index: index
    });
  };
  const addLanguage = function (loc, path, source) {
    if (!byLocale.has(loc.locale)) {
      byLocale.set(loc.locale, {
        code: loc.code, locale: loc.locale, files: [],
        source: source, sources: []
      });
    }
    const lang = byLocale.get(loc.locale);
    lang.files.push(path);
    if (lang.sources.indexOf(source) < 0) lang.sources.push(source);
    lang.source = lang.sources.indexOf('translation') >= 0
      ? 'translation' : 'po';
  };
  const present = new Map(); /* caminho normalizado -> {path,index} */
  const fontImports = [];    /* {path, sourcePath, index, viaRemap} */

  list.forEach(function (entry, index) {
    const p = entryPathOf(entry);
    if (!p || isRemovalEntry(entry)) return;
    if (!present.has(p)) present.set(p, { path: p, index: index });
    const lower = p.toLowerCase();
    const base = lower.split('/').pop();
    if (/\.translation$/.test(lower)) {
      counts.translation++;
      translationFiles.push(p);
      const loc = extractLocaleFromLocalizationPath(p);
      if (loc) addLanguage(loc, p, 'translation');
    } else if (/\.po$/.test(lower)) {
      counts.po++;
      poFiles.push(p);
      const loc = extractLocaleFromLocalizationPath(p);
      if (loc) addLanguage(loc, p, 'po');
      if (!loc || !isInTranslationFolder(p)) {
        unregisteredPoCandidates.push(p);
      }
    } else if (/\.csv$/.test(lower)) {
      counts.csv++;
      if (isLocalizationCsv(p)) localizationCsvs.push(p);
    } else if (/\.gd$/.test(lower)) {
      counts.gd++;
    } else if (/\.gdc$/.test(lower)) {
      counts.gdc++;
    } else if (/\.gdextension$/.test(lower)) {
      counts.gdextension++;
    }
    if (/\.fontdata$/.test(lower)) {
      counts.fontdata++;
      addFont(p, index, 'fontdata', 'extensao', null);
    } else if (FONT_SOURCE_EXT_RE.test(lower) &&
               !/\.(import|remap)$/.test(lower)) {
      addFont(p, index, lower.split('.').pop(), 'extensao', null);
    }
    const importSource = fontImportSourcePath(p);
    if (importSource) {
      fontImports.push({
        path: p, sourcePath: importSource, index: index,
        viaRemap: /\.remap$/i.test(p), entry: entry
      });
    }
    if (/^completion[_-]?rates\./.test(base) ||
        (/completion/.test(base) && /\.json$/.test(base))) {
      completionFiles.push(p);
    }
    if (base === 'project.godot' || base === 'project.binary' ||
        base === 'project.godot.binary') {
      projectFiles.push(p);
    }
  });

  /* H6: seguir cada .import/.remap de fonte até o destino presente
     no índice (.fontdata ou .res). Conteúdo, quando fornecido,
     manda (dest_files exato); sem conteúdo, casa pelo nome:
     .godot/imported/<fonte>.<ext>-<hash>.res|fontdata, ou irmão de
     mesmo stem (fonts/main.ttf.import -> fonts/main.res). */
  const importTextOf = function (imp) {
    try {
      if (opts.importTexts) {
        const v = typeof opts.importTexts.get === 'function'
          ? opts.importTexts.get(imp.path) : opts.importTexts[imp.path];
        if (typeof v === 'string') return v;
      }
      if (typeof opts.readImportText === 'function') {
        const v = opts.readImportText(imp.path, imp.entry);
        if (typeof v === 'string') return v;
      }
    } catch (e) { /* conteúdo ilegível: segue pelo nome */ }
    return null;
  };
  const hashedDestByPrefix = new Map();
  for (const candidate of present.values()) {
    const candBase = candidate.path.split('/').pop();
    const m = /^(.+)-[0-9a-f]{8,}\.(?:fontdata|res)$/i.exec(candBase);
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (!hashedDestByPrefix.has(key)) hashedDestByPrefix.set(key, []);
    hashedDestByPrefix.get(key).push(candidate);
  }
  for (const imp of fontImports) {
    const text = importTextOf(imp);
    if (text !== null) {
      const parsed = parseGodotImport(text);
      if (importProvesFont(parsed, imp.path)) {
        for (const dest of parsed.destFiles) {
          const hit = present.get(dest);
          if (hit && FONT_DEST_EXT_RE.test(dest)) {
            addFont(hit.path, hit.index,
              dest.toLowerCase().endsWith('.res') ? 'res' : 'fontdata',
              'import-conteudo', imp.path);
          }
        }
      }
    }
    /* Pelo nome (também quando o conteúdo não veio ou não fechou),
       via índice de destinos com hash montado uma vez — nada de
       varrer o índice inteiro por fonte importada. */
    const sourceBase = imp.sourcePath.split('/').pop();
    const sourceStem = sourceBase.replace(FONT_SOURCE_EXT_RE, '');
    const sourceDir = imp.sourcePath.slice(
      0, imp.sourcePath.length - sourceBase.length);
    const evidence = imp.viaRemap ? 'remap-nome' : 'import-nome';
    const hashedHits = []
      .concat(hashedDestByPrefix.get(sourceBase.toLowerCase()) || [])
      .concat(hashedDestByPrefix.get(sourceStem.toLowerCase()) || []);
    for (const hit of hashedHits) {
      addFont(hit.path, hit.index,
        hit.path.toLowerCase().endsWith('.res') ? 'res' : 'fontdata',
        evidence, imp.path);
    }
    for (const siblingPath of [sourceDir + sourceStem + '.res',
                               sourceDir + sourceStem + '.fontdata']) {
      const hit = present.get(siblingPath);
      if (hit) {
        addFont(hit.path, hit.index,
          hit.path.toLowerCase().endsWith('.res') ? 'res' : 'fontdata',
          evidence + '-irmao', imp.path);
      }
    }
  }
  const fontDetails = Array.from(fontByPath.values())
    .sort(function (a, b) { return a._index - b._index; })
    .map(function (f) {
      return { path: f.path, kind: f.kind, evidence: f.evidence,
        sourceImport: f.sourceImport };
    });

  const languages = Array.from(byLocale.values())
    .sort(function (a, b) { return a.code < b.code ? -1 : a.code > b.code ? 1 : 0; });
  return {
    languages: languages,
    translationFiles: translationFiles,
    poFiles: poFiles,
    unregisteredPoCandidates: unregisteredPoCandidates,
    localizationCsvs: localizationCsvs,
    counts: counts,
    fontFiles: fontDetails.map(function (f) { return f.path; }),
    fontDetails: fontDetails,
    completionFiles: completionFiles,
    projectFiles: projectFiles
  };
}

/* Strings imprimíveis de um buffer (project.binary): sequências
   UTF-8/ASCII imprimíveis separadas por bytes de controle ou
   inválidos. É utilitário de evidência — não interpreta o formato
   binário do projeto, só expõe o texto que mora nele. */
function extractPrintableStrings(buffer, minLen) {
  const min = typeof minLen === 'number' && minLen >= 1
    ? Math.floor(minLen) : 4;
  let text;
  if (typeof buffer === 'string') text = buffer;
  else if (Buffer.isBuffer(buffer) || buffer instanceof Uint8Array) {
    text = Buffer.from(buffer).toString('utf8');
  } else return [];
  const runs = text.match(/[^\p{C}\uFFFD]+/gu) || [];
  const out = [];
  for (const run of runs) {
    const trimmed = run.trim();
    if (trimmed.length >= min) out.push(trimmed);
  }
  return out;
}

/* Registro de traduções do projeto (H2), de project.godot em texto
   (locale/translations=PackedStringArray("res://...pt_BR.po")) ou
   das strings extraídas do project.binary (mesma função: texto
   bruto com caminhos citados). Aceita .translation, .po e .csv —
   os três pipelines que o Godot registra na mesma chave.
   - Com atribuição locale/translations= no texto, só ela manda
     (caminho citado em outra chave não é registro; atribuição
     vazia é registro lido e vazio: registryRead=true).
   - Sem atribuição (strings do project.binary), vale o caminho
     citado: .translation/.po sempre; .csv só se for CSV de
     localização ou trouxer locale no nome (tabela de dados citada
     nas strings não vira tradução registrada inventada).
   - locale_filter só é lido na forma de atribuição do texto.
   Sem evidência, listas vazias e registryRead=false — nunca
   inventa registro. Devolve:
   { registeredLocales: ['pt_BR', 'cz', 'es_XL', ...],
     registeredPaths: [...como citados, com res:// se citado],
     localeFilter: [...], registryRead: bool } */
function parseProjectTranslations(text) {
  const out = { registeredLocales: [], registeredPaths: [],
    localeFilter: [], registryRead: false };
  let raw = '';
  if (typeof text === 'string') raw = text;
  else if (Buffer.isBuffer(text) || text instanceof Uint8Array) {
    raw = Buffer.from(text).toString('utf8');
  } else if (Array.isArray(text)) {
    raw = text.filter(function (s) { return typeof s === 'string'; }).join('\n');
  } else {
    return out;
  }

  /* Escopo do registro: a atribuição, quando existe. A chave nas
     strings do project.binary ('locale/translations' sozinha, sem
     '=') também prova registro lido, mas os caminhos vêm da
     varredura geral das strings. translations_pot_files não é a
     chave (o (?![\w]) barra o _pot). */
  let scope = raw;
  let scoped = false;
  const assign = /locale\/translations(?![\w])\s*=\s*/.exec(raw);
  if (assign) {
    out.registryRead = true;
    scoped = true;
    const rest = raw.slice(assign.index + assign[0].length);
    /* PackedStringArray(...) / Array[String](...) / [...]: até o
       fechamento casado, com teto; sem fechamento, até a próxima
       chave em início de linha ou 256 KiB. */
    let depth = 0;
    let end = Math.min(rest.length, 256 * 1024);
    let inQuote = false;
    for (let i = 0; i < end; i++) {
      const c = rest[i];
      if (inQuote) {
        if (c === '\\') i++;
        else if (c === '"') inQuote = false;
        continue;
      }
      if (c === '"') inQuote = true;
      else if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') {
        depth--;
        if (depth <= 0) { end = i + 1; break; }
      } else if (depth === 0 && c === '\n' &&
                 /^[A-Za-z_][\w/]*\s*=/.test(rest.slice(i + 1, i + 80))) {
        end = i;
        break;
      }
    }
    scope = rest.slice(0, end);
  } else if (/locale\/translations(?![\w])/.test(raw)) {
    out.registryRead = true;
  }

  const seenPaths = new Set();
  const seenLocales = new Set();
  const consider = function (citedRaw) {
    let cited = String(citedRaw || '').trim()
      .replace(/^[^\w/]+/, '').replace(/["'(),;\]]+$/, '');
    if (!/\.(translation|po|csv)$/i.test(cited)) return;
    const key = normalizePckPath(cited).toLowerCase();
    if (!key || seenPaths.has(key)) return;
    if (!scoped && /\.csv$/i.test(cited) &&
        !isLocalizationCsv(normalizePckPath(cited)) &&
        !extractLocaleFromLocalizationPath(cited)) {
      return; /* CSV genérico nas strings não é registro */
    }
    seenPaths.add(key);
    out.registeredPaths.push(cited);
    const loc = extractLocaleFromLocalizationPath(cited);
    if (loc && !seenLocales.has(loc.locale)) {
      seenLocales.add(loc.locale);
      out.registeredLocales.push(loc.locale);
    }
  };
  /* Citados entre aspas primeiro (caminho com espaço sobrevive),
     depois tokens soltos (strings do project.binary). .pot e
     .po.import/.translation.import não casam: a extensão tem que
     fechar o caminho. */
  const quotedRe = /"([^"\n]*\.(?:translation|po|csv))"/gi;
  let m;
  while ((m = quotedRe.exec(scope)) !== null) consider(m[1]);
  const tokenRe =
    /(?:res:\/\/)?[^\s"'(),;<>[\]{}]+\.(?:translation|po|csv)(?![\w.])/gi;
  while ((m = tokenRe.exec(scope)) !== null) consider(m[0]);

  const filterMatch = /locale_filter\s*=\s*([^\n\r]*)/.exec(raw);
  if (filterMatch) {
    const quoted = filterMatch[1].match(/"([^"]*)"|'([^']*)'/g) || [];
    const seenFilter = new Set();
    for (const q of quoted) {
      const inner = q.slice(1, -1);
      const loc = parseExactLocale(inner);
      if (loc && !seenFilter.has(loc.locale)) {
        seenFilter.add(loc.locale);
        out.localeFilter.push(loc.locale);
      }
    }
  }
  return out;
}

/* Confronta línguas/arquivos com o registro do projeto. Arquivo
   fora do registro é morto (Dome Keeper: el_GR/hr_HR; Halls:
   edited_english.po). Sem registro legível, tudo é
   'registro-nao-lido' — morto não se inventa; registro lido e
   vazio (registryRead) torna tudo morto de verdade.
   registered aceita o objeto de parseProjectTranslations, lista de
   locales ou null. Devolve os campos da v4.0.3 e acrescenta:
   { languages: [...com status], deadLocales, registeredCount,
     registeredLocales, missingLocales,
     registryRead, registeredPaths, deadFiles, missingFiles,
     deadPoCandidates }
   - deadFiles/missingFiles confrontam por CAMINHO os arquivos
     registráveis presentes (.translation + .po; CSV-fonte não é
     registrado na chave e nunca sai morto por isso). Sem caminhos
     registrados nem registro vazio lido, deadFiles=[] — confronto
     por caminho não se inventa a partir de locale solto.
   - deadPoCandidates: candidatos .po confirmados mortos pelo
     confronto de caminho (subconjunto de deadFiles). */
function confrontRegistered(analysis, registered) {
  const languages = analysis && Array.isArray(analysis.languages)
    ? analysis.languages : [];
  let registeredLocales = [];
  let registeredPaths = [];
  let registryReadFlag = false;
  if (Array.isArray(registered)) {
    registeredLocales = registered;
  } else if (registered && typeof registered === 'object') {
    if (Array.isArray(registered.registeredLocales)) {
      registeredLocales = registered.registeredLocales;
    }
    if (Array.isArray(registered.registeredPaths)) {
      registeredPaths = registered.registeredPaths;
    }
    registryReadFlag = registered.registryRead === true;
  }
  const registeredSet = new Set();
  const registeredList = [];
  for (const raw of registeredLocales) {
    const loc = parseExactLocale(String(raw || '').replace(/-/g, '_')) ||
      parseExactLocale(raw);
    const key = loc ? loc.locale : String(raw || '');
    if (key && !registeredSet.has(key)) {
      registeredSet.add(key);
      registeredList.push(key);
    }
  }
  /* Locale também sai dos caminhos registrados (registro só com
     caminhos confronta língua igual). */
  for (const cited of registeredPaths) {
    const loc = extractLocaleFromLocalizationPath(cited);
    if (loc && !registeredSet.has(loc.locale)) {
      registeredSet.add(loc.locale);
      registeredList.push(loc.locale);
    }
  }
  const registryRead = registryReadFlag || registeredList.length > 0 ||
    registeredPaths.length > 0;
  const deadLocales = [];
  const presentLocales = new Set();
  const outLanguages = languages.map(function (lang) {
    const copy = Object.assign({}, lang, {
      files: Array.isArray(lang.files) ? lang.files.slice() : [],
      sources: Array.isArray(lang.sources) ? lang.sources.slice() : undefined
    });
    if (copy.sources === undefined) delete copy.sources;
    presentLocales.add(lang.locale);
    if (!registryRead) {
      copy.status = 'registro-nao-lido';
    } else if (registeredSet.has(lang.locale)) {
      copy.status = 'registrada';
    } else {
      copy.status = 'morta';
      deadLocales.push(lang.locale);
    }
    return copy;
  });
  const missingLocales = registryRead
    ? registeredList.filter(function (loc) { return !presentLocales.has(loc); })
    : [];

  /* Confronto por caminho. */
  const presentFiles = []
    .concat(analysis && Array.isArray(analysis.translationFiles)
      ? analysis.translationFiles : [])
    .concat(analysis && Array.isArray(analysis.poFiles)
      ? analysis.poFiles : []);
  const presentKeys = new Map();
  for (const f of presentFiles) {
    presentKeys.set(normalizePckPath(f).toLowerCase(), f);
  }
  /* CSV de localização presente conta p/ missingFiles (mas nunca
     entra em deadFiles: CSV-fonte não mora na chave do registro). */
  const presentCsvs = analysis && Array.isArray(analysis.localizationCsvs)
    ? analysis.localizationCsvs : [];
  for (const f of presentCsvs) {
    presentKeys.set(normalizePckPath(f).toLowerCase(), f);
  }
  const registeredKeys = new Set(registeredPaths.map(function (p) {
    return normalizePckPath(p).toLowerCase();
  }));
  const canConfrontPaths = registeredPaths.length > 0 || registryReadFlag;
  const deadFiles = canConfrontPaths
    ? presentFiles.filter(function (f) {
        return !registeredKeys.has(normalizePckPath(f).toLowerCase());
      })
    : [];
  const deadFileKeys = new Set(deadFiles.map(function (f) {
    return normalizePckPath(f).toLowerCase();
  }));
  const missingFiles = registeredPaths.filter(function (p) {
    return /\.(translation|po|csv)$/i.test(p) &&
      !presentKeys.has(normalizePckPath(p).toLowerCase());
  });
  const candidates = analysis &&
    Array.isArray(analysis.unregisteredPoCandidates)
    ? analysis.unregisteredPoCandidates : [];
  const deadPoCandidates = candidates.filter(function (f) {
    return deadFileKeys.has(normalizePckPath(f).toLowerCase());
  });
  return {
    languages: outLanguages,
    deadLocales: deadLocales,
    registeredCount: registeredList.length,
    registeredLocales: registeredList,
    missingLocales: missingLocales,
    registryRead: registryRead,
    registeredPaths: registeredPaths.slice(),
    deadFiles: deadFiles,
    missingFiles: missingFiles,
    deadPoCandidates: deadPoCandidates
  };
}

module.exports = {
  parsePckIndex: parsePckIndex,
  readPckEntry: readPckEntry,
  analyzePckEntries: analyzePckEntries,
  parseProjectTranslations: parseProjectTranslations,
  confrontRegistered: confrontRegistered,
  extractPrintableStrings: extractPrintableStrings,
  parseGodotImport: parseGodotImport,
  /* H4: parser gettext puro (gettext-po.js), reexportado p/ a
     integração ler .po do índice sob teto sem novo require. */
  parseGettextPo: gettextPo.parseGettextPo,
  isMaskedText: gettextPo.isMaskedText,
  DEFAULT_MAX_ENTRY_BYTES: DEFAULT_MAX_ENTRY_BYTES,
  _extractLocaleFromTranslationPath: extractLocaleFromTranslationPath,
  _extractLocaleFromLocalizationPath: extractLocaleFromLocalizationPath,
  _isInTranslationFolder: isInTranslationFolder,
  _parseExactLocale: parseExactLocale,
  _normalizePckPath: normalizePckPath
};

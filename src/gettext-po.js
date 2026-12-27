'use strict';
/* Parser gettext .po puro e defensivo — Scanner v4.0.4, item H4 do
   dogfooding do Halls of Torment (20/12/2026).

   Por que existe: o Godot tem dois pipelines de texto no mesmo .pck —
   OptimizedTranslation binário (v4.0.3, D1) e gettext .po em texto
   claro. No gabarito os 19 .po eram invisíveis e o esforço saiu
   "desconhecido até extrair" num formato já legível dentro do
   contêiner aberto. Este módulo lê o TEXTO de um .po já lido sob
   teto por quem chama (readPckEntry em godot-pck.js): não abre
   arquivo, não executa nada, não extrai em massa.

   Saída por arquivo (contrato p/ integração/auditoria):
   { ok, error, encoding, declaredLocale, declaredLocaleNormalized,
     header, headerFuzzy,
     totalMessages, uniqueKeys, duplicateKeys, duplicateCount,
     duplicates (msgids duplicados, sob teto),
     emptyCount, identicalCount, maskedCount, fuzzyCount,
     filledCount, translatedCount, pluralCount,
     obsoleteCount,
     messages: [{ msgid, msgstr, msgctxt, fuzzy,
                  msgidPlural, msgstrForms }],
     messagesTruncated, malformedCount, warnings }
   - Cabeçalho (msgid "") fica fora das contagens e de messages;
     declaredLocale é o Language: do cabeçalho como declarado
     (cz continua cz, es_XL continua es_XL — locale não se inventa
     nem se "corrige"); normalized só troca hífen por underscore.
   - uniqueKeys = chaves únicas (msgctxt + msgid) atuais, sem
     cabeçalho e sem obsoletas #~ — é o número do esforço exato.
   - empty/identical/masked são estados exclusivos por chave única
     (primeira ocorrência manda; duplicata é declarada, não conta
     duas vezes). fuzzy cruza os estados. filledCount = msgstr não
     vazia; translatedCount = preenchida, não idêntica, não
     mascarada.
   - Obsoletas #~ são fósseis: contadas em obsoleteCount, fora de
     uniqueKeys/messages — chave morta não infla o esforço atual.
   - messages é a lista alinhável (1 por chave única) sob teto de
     memória (opts.maxMessages); acima dele messagesTruncated=true
     e as contagens continuam exatas.
   - Entrada grande/cifrada/ilegível degrada para ok:false + motivo
     em pt-BR, sem lançar: quem chama declara "não lido", nunca
     derruba o scan nem inventa zero como fato. */

const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;
const HARD_MAX_BYTES = 64 * 1024 * 1024;
const DEFAULT_MAX_MESSAGES = 50000;
const HARD_MAX_MESSAGES = 500000;
const MAX_WARNINGS = 20;
const MAX_DUPLICATES_LISTED = 100;

function clampOpt(value, fallback, hardMax) {
  if (typeof value !== 'number' || !isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), hardMax);
}

/* ---------- máscara / pseudo-localização (H7, lado leitura) ----------
   Texto mascarado: sem letras fora de código — placeholder
   ({p1}, {0}, %s, %0.2f), BBCode ([color=…], [/b], [cell]) e tags
   (<b>) preservados, o resto virado #/símbolos. Conservador de
   propósito: idêntico ao msgid não é máscara (é idêntico), msgid
   sem letras não gera máscara, número/formato ("%0.2f/s", "100%")
   e nome próprio ("MENU") têm letras ou não têm # bastante.
   Exige # em quantidade compatível com as letras da fonte:
   pseudo-localização de verdade mascara letra a letra. */
function stripCode(text) {
  return String(text == null ? '' : text)
    .replace(/\[[^\]\n]*\]/g, ' ')          /* BBCode */
    .replace(/<[^>\n]*>/g, ' ')             /* tags */
    .replace(/\{[^{}]*\}/g, ' ')            /* {p1}, {0}, {nome} */
    .replace(/%%/g, ' ')
    .replace(/%[-+ #0-9.,]*[a-zA-Z]/g, ' ') /* printf: %s, %0.2f, %0,2f */
    .replace(/\$[A-Za-z_][A-Za-z0-9_]*/g, ' ');
}
function countLetters(text) {
  const m = String(text).match(/\p{L}/gu);
  return m ? m.length : 0;
}
function isMaskedText(msgstr, msgid) {
  if (typeof msgstr !== 'string' || msgstr === '') return false;
  if (typeof msgid === 'string' && msgstr === msgid) return false;
  const rest = stripCode(msgstr);
  if (countLetters(rest) > 0) return false;
  const hashes = (rest.match(/#/g) || []).length;
  if (hashes < 3) return false;
  if (typeof msgid === 'string' && msgid !== '') {
    const sourceLetters = countLetters(stripCode(msgid));
    if (sourceLetters === 0) return false;
    /* # tem que cobrir pelo menos metade das letras da fonte —
       "###" decorativo numa frase longa não é pseudo-localização. */
    if (hashes * 2 < sourceLetters) return false;
  } else if (hashes < 4) {
    return false;
  }
  return true;
}

/* ---------- strings do .po ---------- */
/* Desescapa o conteúdo de uma string gettext já sem as aspas.
   Escapes C usuais + octal/hex; escape desconhecido vira o próprio
   caractere (defensivo: não derruba a entrada por um \{ solto). */
function unescapePoString(inner) {
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c !== '\\' || i + 1 >= inner.length) { out += c; continue; }
    const n = inner[++i];
    switch (n) {
      case 'n': out += '\n'; break;
      case 't': out += '\t'; break;
      case 'r': out += '\r'; break;
      case 'a': out += '\x07'; break;
      case 'b': out += '\b'; break;
      case 'f': out += '\f'; break;
      case 'v': out += '\v'; break;
      case '"': out += '"'; break;
      case '\\': out += '\\'; break;
      case "'": out += "'"; break;
      case 'x': {
        let hex = '';
        while (hex.length < 2 && i + 1 < inner.length &&
               /[0-9a-fA-F]/.test(inner[i + 1])) hex += inner[++i];
        out += hex ? String.fromCharCode(parseInt(hex, 16)) : 'x';
        break;
      }
      default:
        if (/[0-7]/.test(n)) {
          let oct = n;
          while (oct.length < 3 && i + 1 < inner.length &&
                 /[0-7]/.test(inner[i + 1])) oct += inner[++i];
          out += String.fromCharCode(parseInt(oct, 8) & 0xff);
        } else {
          out += n;
        }
    }
  }
  return out;
}

/* Extrai a string entre aspas de um trecho `"..."` (com escapes).
   Devolve o texto desescapado ou null se não fechar na linha. */
function parseQuoted(text) {
  const start = text.indexOf('"');
  if (start < 0) return null;
  let inner = '';
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && i + 1 < text.length) { inner += c + text[i + 1]; i++; continue; }
    if (c === '"') return unescapePoString(inner);
    inner += c;
  }
  return null; /* aspas não fechadas na linha */
}

function emptyResult() {
  return {
    ok: false, error: null, encoding: null,
    declaredLocale: null, declaredLocaleNormalized: null,
    header: {}, headerFuzzy: false,
    totalMessages: 0, uniqueKeys: 0,
    duplicateKeys: 0, duplicateCount: 0, duplicates: [],
    emptyCount: 0, identicalCount: 0, maskedCount: 0, fuzzyCount: 0,
    filledCount: 0, translatedCount: 0, pluralCount: 0,
    obsoleteCount: 0,
    messages: [], messagesTruncated: false,
    malformedCount: 0, warnings: []
  };
}

/* Cabeçalho gettext: linhas "Chave: Valor" dentro do msgstr do
   msgid "". Chaves guardadas como declaradas; Language vira
   declaredLocale sem correção (cz/es_XL preservados). */
function parseHeader(msgstr, out) {
  for (const line of String(msgstr || '').split(/\r?\n/)) {
    const m = /^([^:\n]{1,80}):\s*(.*)$/.exec(line);
    if (m) out.header[m[1].trim()] = m[2].trim();
  }
  const lang = out.header.Language;
  if (typeof lang === 'string' && lang.trim() !== '') {
    out.declaredLocale = lang.trim();
    out.declaredLocaleNormalized = lang.trim().replace(/-/g, '_');
  }
}

/* Parseia o texto de um .po. opts: { maxBytes, maxMessages }.
   Nunca lança. */
function parseGettextPo(input, opts) {
  opts = opts || {};
  const maxBytes = clampOpt(opts.maxBytes, DEFAULT_MAX_BYTES, HARD_MAX_BYTES);
  const maxMessages = clampOpt(opts.maxMessages,
    DEFAULT_MAX_MESSAGES, HARD_MAX_MESSAGES);
  const out = emptyResult();
  const warn = function (msg) {
    if (out.warnings.length < MAX_WARNINGS) out.warnings.push(msg);
  };

  /* --- entrada: texto ou bytes, sob teto, sem binário disfarçado --- */
  let text = null;
  if (typeof input === 'string') {
    if (input.length > maxBytes) {
      out.error = 'Arquivo .po acima do teto de leitura (' + input.length +
        ' caracteres, teto ' + maxBytes + ') — não lido, esforço não afirmado.';
      return out;
    }
    text = input;
    out.encoding = 'utf-8';
  } else if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
    const buf = Buffer.from(input);
    if (buf.length > maxBytes) {
      out.error = 'Arquivo .po acima do teto de leitura (' + buf.length +
        ' bytes, teto ' + maxBytes + ') — não lido, esforço não afirmado.';
      return out;
    }
    try {
      text = new (require('util').TextDecoder)('utf-8', { fatal: true }).decode(buf);
      out.encoding = 'utf-8';
    } catch (e) {
      /* .po antigo em Latin-1 ainda é texto: só aceita se tiver
         cara de gettext; binário/cifrado não tem msgid legível. */
      const latin = buf.toString('latin1');
      if (/(^|\n)\s*(#~\s*)?msgid\s+"/.test(latin)) {
        text = latin;
        out.encoding = 'latin1';
        warn('Codificação não é UTF-8 válido; lido como Latin-1 (declarado).');
      } else {
        out.error = 'Arquivo .po não é texto UTF-8 legível (binário ou ' +
          'cifrado?) — não lido, esforço não afirmado.';
        return out;
      }
    }
  } else {
    out.error = 'Entrada do parser .po não é texto nem bytes — não lido.';
    return out;
  }
  if (text.indexOf('\u0000') >= 0) {
    out.error = 'Arquivo .po contém bytes NUL (binário ou cifrado?) — ' +
      'não lido, esforço não afirmado.';
    return out;
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); /* BOM */
  if (text.trim() === '') {
    out.ok = true;
    warn('Arquivo .po vazio: zero chaves, lido como vazio (não é falha).');
    return out;
  }

  /* --- máquina de estados por linha --- */
  const seen = new Map(); /* chave ctx\0msgid -> true (1ª ocorrência) */
  const duplicateSeen = new Set();
  let current = null;     /* entrada em construção */
  let field = null;       /* 'msgctxt'|'msgid'|'msgidPlural'|'msgstr'|índice */
  let pendingFuzzy = false;
  let headerSeen = false;
  let sawAnyEntry = false;

  function newEntry() {
    return {
      msgctxt: null, msgid: null, msgidPlural: null,
      msgstr: null, msgstrForms: null, fuzzy: pendingFuzzy
    };
  }
  function flush() {
    if (!current) return;
    const entry = current;
    current = null;
    field = null;
    pendingFuzzy = false;
    if (entry.msgid === null) {
      if (entry.msgctxt !== null || entry.msgstr !== null) {
        out.malformedCount++;
        warn('Entrada sem msgid descartada.');
      }
      return;
    }
    sawAnyEntry = true;
    if (entry.msgid === '' && entry.msgctxt === null) {
      if (!headerSeen) {
        headerSeen = true;
        out.headerFuzzy = !!entry.fuzzy;
        parseHeader(entry.msgstr || '', out);
      } else {
        out.malformedCount++;
        warn('Segundo cabeçalho (msgid vazio) ignorado.');
      }
      return;
    }
    out.totalMessages++;
    const key = (entry.msgctxt || '') + '\u0000' + entry.msgid;
    if (seen.has(key)) {
      out.duplicateCount++;
      if (!duplicateSeen.has(key)) {
        duplicateSeen.add(key);
        out.duplicateKeys++;
        if (out.duplicates.length < MAX_DUPLICATES_LISTED) {
          out.duplicates.push(entry.msgid);
        }
      }
      return; /* 1ª ocorrência manda nas contagens e em messages */
    }
    seen.set(key, true);
    out.uniqueKeys++;
    const forms = entry.msgstrForms;
    const msgstr = forms
      ? (forms[0] == null ? '' : forms[0])
      : (entry.msgstr == null ? '' : entry.msgstr);
    const allEmpty = forms
      ? forms.every(function (f) { return !f; })
      : msgstr === '';
    if (entry.msgidPlural !== null) out.pluralCount++;
    if (entry.fuzzy) out.fuzzyCount++;
    if (allEmpty) out.emptyCount++;
    else if (msgstr === entry.msgid) out.identicalCount++;
    else if (isMaskedText(msgstr, entry.msgid)) out.maskedCount++;
    else out.translatedCount++;
    if (!allEmpty) out.filledCount++;
    if (out.messages.length < maxMessages) {
      out.messages.push({
        msgid: entry.msgid,
        msgstr: msgstr,
        msgctxt: entry.msgctxt,
        fuzzy: !!entry.fuzzy,
        msgidPlural: entry.msgidPlural,
        msgstrForms: forms ? forms.slice() : null
      });
    } else {
      out.messagesTruncated = true;
    }
  }

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === '') { flush(); continue; }

    /* Obsoleta #~: fóssil contado, fora do conjunto atual.
       #~| (msgid anterior) e #~ msgstr/continuacão não contam. */
    if (line.startsWith('#~')) {
      flush();
      const rest = line.slice(2).trim();
      if (/^msgid\s+"/.test(rest)) out.obsoleteCount++;
      continue;
    }
    if (line.startsWith('#')) {
      /* Comentário fecha a entrada anterior só se ela já tem
         msgstr; flags (#, fuzzy) valem para a próxima entrada. */
      if (current && (current.msgstr !== null || current.msgstrForms)) flush();
      if (line.startsWith('#,')) {
        const flags = line.slice(2).split(',').map(function (f) {
          return f.trim();
        });
        if (flags.indexOf('fuzzy') >= 0) pendingFuzzy = true;
      }
      continue;
    }

    let m;
    if ((m = /^msgctxt\s+(".*)$/.exec(line))) {
      flush();
      current = newEntry();
      field = 'msgctxt';
      current.msgctxt = parseQuoted(m[1]);
      if (current.msgctxt === null) {
        out.malformedCount++;
        warn('msgctxt com aspas não fechadas; entrada pode degradar.');
        current.msgctxt = '';
      }
    } else if ((m = /^msgid_plural\s+(".*)$/.exec(line))) {
      if (!current) current = newEntry();
      field = 'msgidPlural';
      current.msgidPlural = parseQuoted(m[1]);
      if (current.msgidPlural === null) {
        out.malformedCount++;
        warn('msgid_plural com aspas não fechadas.');
        current.msgidPlural = '';
      }
    } else if ((m = /^msgid\s+(".*)$/.exec(line))) {
      /* msgid novo sem linha em branco também fecha o anterior. */
      if (current && current.msgid !== null) flush();
      if (!current) current = newEntry();
      field = 'msgid';
      current.msgid = parseQuoted(m[1]);
      if (current.msgid === null) {
        out.malformedCount++;
        warn('msgid com aspas não fechadas; entrada descartada.');
        current = null;
        field = null;
      }
    } else if ((m = /^msgstr\[(\d+)\]\s+(".*)$/.exec(line))) {
      if (!current) current = newEntry();
      if (!current.msgstrForms) current.msgstrForms = [];
      const idx = Math.min(parseInt(m[1], 10), 15);
      field = idx;
      const value = parseQuoted(m[2]);
      if (value === null) {
        out.malformedCount++;
        warn('msgstr[' + idx + '] com aspas não fechadas.');
        current.msgstrForms[idx] = '';
      } else {
        current.msgstrForms[idx] = value;
      }
    } else if ((m = /^msgstr\s+(".*)$/.exec(line))) {
      if (!current) current = newEntry();
      field = 'msgstr';
      current.msgstr = parseQuoted(m[1]);
      if (current.msgstr === null) {
        out.malformedCount++;
        warn('msgstr com aspas não fechadas; tratado como vazio.');
        current.msgstr = '';
      }
    } else if (line.startsWith('"')) {
      /* Continuação multilinha do campo corrente. */
      const value = parseQuoted(line);
      if (value === null || !current || field === null) {
        out.malformedCount++;
        warn('Linha de continuação ilegível ou sem campo corrente.');
        continue;
      }
      if (typeof field === 'number') {
        current.msgstrForms[field] = (current.msgstrForms[field] || '') + value;
      } else {
        current[field] = (current[field] || '') + value;
      }
    } else {
      out.malformedCount++;
      warn('Linha não reconhecida no .po: ' + line.slice(0, 60));
    }
  }
  flush();

  if (!sawAnyEntry && out.obsoleteCount === 0) {
    out.ok = false;
    out.error = 'Nenhuma entrada gettext reconhecível no arquivo .po — ' +
      'não lido como tradução, esforço não afirmado.';
    return out;
  }
  out.ok = true;
  if (out.duplicateCount > 0) {
    warn(out.duplicateCount + ' ocorrência(s) duplicada(s) de chave ' +
      'declaradas; contagens usam a primeira ocorrência.');
  }
  if (out.messagesTruncated) {
    warn('Lista de mensagens truncada no teto de ' + maxMessages +
      '; contagens continuam exatas.');
  }
  return out;
}

module.exports = {
  parseGettextPo: parseGettextPo,
  isMaskedText: isMaskedText,
  DEFAULT_MAX_BYTES: DEFAULT_MAX_BYTES,
  DEFAULT_MAX_MESSAGES: DEFAULT_MAX_MESSAGES,
  _stripCode: stripCode
};

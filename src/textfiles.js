'use strict';
/* Extração e devolução de textos em arquivos de TEXTO ABERTO —
   Passerelle v3.0.0 (motor genérico das abas Texto,
   Ren'Py, RPG Maker e Godot).
   Por que existe: nem todo jogo guarda os textos em binário (.uasset,
   .locres, .assets). Muitos guardam em arquivos legíveis — JSON, CSV,
   XML, PO, scripts Ren'Py (.rpy), cenas Godot (.tscn/.tres), .txt e
   .ini/.int (Unreal 3) — e esses textos podem ser extraídos e
   devolvidos sem nenhuma ferramenta externa, só com Node puro.
   O CSV gerado é o MESMO formato do translate.js
   (key,source,Translation,falante,cena,origem,idioma); a coluna
   Translation sai vazia na extração e é preenchida por quem traduz.
   NADA específico de um jogo: nenhum nome de jogo, pasta ou formato
   de um título aparece aqui. SÓ LEITURA na extração; a devolução
   (applyTextFiles) NUNCA toca num arquivo sem antes copiar o original
   para <backupDir>/<rel>.bak — e um backup que já existe nunca é
   sobrescrito.
   Limites honestos (documentados também no resumo JSON):
   - Ren'Py é APROXIMAÇÃO: só linhas de diálogo simples (narrador ou
     `Personagem "fala"`); blocos multilinha, strings com interpolação
     complexa e falas dentro de blocos `translate` com indentação
     estranha podem não ser capturados; linhas de código e comentários
     são ignoradas.
   - XML é APROXIMAÇÃO: parser por tokens, sem DTD, sem namespaces
     resolvidos e sem CDATA; comentários com `>` dentro confundem.
   - CSV assume que a primeira linha é o cabeçalho.
   - JSON: só os VALORES de texto são traduzidos; as chaves não.
   - O escape de cada formato é refeito na devolução; a formatação
     original (indentação do JSON, ordem das linhas) pode mudar um
     pouco — o conteúdo é o que é preservado. */

const fs = require('fs');
const path = require('path');

const VERSION = '4.1.0';

/* Reuso do translate.js quando disponível: as colunas do CSV, o
   escritor de CSV (Translation vazia) e a detecção de idioma. Se o
   translate.js não puder ser carregado, os fallbacks locais abaixo
   mantêm o módulo funcionando com o mesmo formato. */
let translate = null;
let dialogues = null;
try { translate = require('./translate'); } catch (e) { translate = null; }
try { dialogues = require('./dialogues'); } catch (e) { dialogues = null; }

const TRANSLATION_CSV_COLUMNS = (translate && translate.TRANSLATION_CSV_COLUMNS) ||
  ['key', 'source', 'Translation', 'falante', 'cena', 'origem', 'idioma'];

const TEXT_EXTENSIONS = {
  '.json': 'json', '.csv': 'csv', '.xml': 'xml', '.po': 'po',
  '.rpy': 'rpy', '.tscn': 'tscn', '.tres': 'tres',
  '.txt': 'txt', '.ini': 'ini', '.int': 'int'
};
const DEFAULT_MAX_FILES = 500;
const DEFAULT_MAX_BYTES_PER_FILE = 10 * 1024 * 1024; // 10 MB

function safeName(s) { return String(s).replace(/[^a-zA-Z0-9._-]+/g, '_'); }

/* Caminho relativo com '/' (igual no Windows e no Linux) — é o que
   vai para a coluna `origem` do CSV e para as chaves. */
function relPosix(root, full) {
  return path.relative(root, full).split(path.sep).join('/');
}

/* ---------- CSV (mesmo formato do projeto) --------------------------- */
function csvEscape(field) {
  if (dialogues && typeof dialogues.csvEscape === 'function') return dialogues.csvEscape(field);
  const s = String(field == null ? '' : field);
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

/* Parser de CSV completo: aspas, vírgula dentro de aspas, "" como
   aspas escapadas e campos multilinha. Devolve array de linhas
   (array de campos). Igual ao formato que o projeto escreve. */
function parseCsvText(text) {
  const src = String(text || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], field = '', inQuotes = false, started = false;
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    started = true;
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; }
        else { inQuotes = false; i++; }
      } else { field += ch; i++; }
    } else if (ch === '"') { inQuotes = true; i++; }
    else if (ch === ',') { row.push(field); field = ''; i++; }
    else if (ch === '\r') {
      if (src[i + 1] === '\n') i++;
      row.push(field); field = ''; rows.push(row); row = []; i++;
    }
    else if (ch === '\n') { row.push(field); field = ''; rows.push(row); row = []; i++; }
    else { field += ch; i++; }
  }
  if (started && (field !== '' || row.length)) { row.push(field); rows.push(row); }
  return rows;
}

/* Lê o CSV de tradução e devolve as linhas como objetos
   {key, source, Translation, falante, cena, origem, idioma}.
   Colunas desconhecidas são ignoradas; colunas que faltam viram ''.
   Lança um erro com kind 'no-csv' se o arquivo não existir. */
function readTranslationCsv(csvPath) {
  let text;
  try {
    text = fs.readFileSync(csvPath, 'utf8');
  } catch (e) {
    const err = new Error('Arquivo CSV de tradução não encontrado: ' + csvPath);
    err.kind = 'no-csv';
    throw err;
  }
  const table = parseCsvText(text);
  if (!table.length) return [];
  const header = table[0].map(function (h) { return String(h || '').trim(); });
  function col(name) {
    const idx = header.indexOf(name);
    return idx >= 0 ? idx : -1;
  }
  const idx = {};
  TRANSLATION_CSV_COLUMNS.forEach(function (c) { idx[c] = col(c); });
  const rows = [];
  for (let r = 1; r < table.length; r++) {
    const line = table[r];
    if (!line.length) continue;
    if (line.every(function (c) { return String(c == null ? '' : c).trim() === ''; })) continue;
    const obj = {};
    TRANSLATION_CSV_COLUMNS.forEach(function (c) {
      obj[c] = idx[c] >= 0 && line[idx[c]] != null ? String(line[idx[c]]) : '';
    });
    rows.push(obj);
  }
  return rows;
}

/* Escreve o CSV de tradução (com a coluna Translation preservada).
   Devolve o caminho escrito. */
function writeTranslationCsv(csvPath, rows) {
  const out = [TRANSLATION_CSV_COLUMNS.join(',')];
  (rows || []).forEach(function (r) {
    out.push(TRANSLATION_CSV_COLUMNS.map(function (c) {
      return csvEscape(r[c] == null ? '' : r[c]);
    }).join(','));
  });
  fs.writeFileSync(csvPath, out.join('\r\n') + '\r\n', 'utf8');
  return csvPath;
}

/* ---------- Proteção do CSV já traduzido (v3.0.0, P0) ----------
   Reextrair NUNCA apaga tradução em silêncio: se o CSV de saída já
   existe e tem a coluna Translation preenchida, uma cópia datada de
   segurança é gerada ANTES de sobrescrever e o caminho volta no
   resultado (campo csvBackup + aviso) para a tela mostrar. */
function backupTranslatedCsv(csvPath) {
  let text;
  try {
    if (!fs.existsSync(csvPath) || !fs.statSync(csvPath).isFile()) return null;
    text = fs.readFileSync(csvPath, 'utf8');
  } catch (e) { return null; }
  let table;
  try { table = parseCsvText(text); } catch (e) { return null; }
  if (!table.length) return null;
  const header = table[0].map(function (h) { return String(h || '').trim().toLowerCase(); });
  const idx = header.indexOf('translation');
  if (idx < 0) return null;
  const filled = table.slice(1).some(function (row) {
    return row[idx] != null && String(row[idx]).trim() !== '';
  });
  if (!filled) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const ext = path.extname(csvPath);
  const base = csvPath.slice(0, csvPath.length - ext.length);
  let backupPath = base + '.seguranca-' + stamp + ext;
  let n = 2;
  while (fs.existsSync(backupPath)) { backupPath = base + '.seguranca-' + stamp + '-' + n + ext; n++; }
  fs.copyFileSync(csvPath, backupPath);
  return backupPath;
}
function csvBackupWarning(backupPath) {
  return backupPath
    ? 'O CSV anterior já tinha tradução preenchida: guardei uma cópia de segurança em ' + backupPath + ' antes de gerar o novo. Próximo passo: compare as versões na aba Projeto para reaproveitar a tradução antiga.'
    : null;
}

/* ---------- Leitura de texto (UTF-8 ou UTF-16LE) -------------------- */
function readTextFileSmart(filePath) {
  if (dialogues && typeof dialogues.readTextFileSmart === 'function') {
    return dialogues.readTextFileSmart(filePath);
  }
  const buf = fs.readFileSync(filePath);
  if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) return buf.toString('utf16le').replace(/^\uFEFF/, '');
  return buf.toString('utf8').replace(/^\uFEFF/, '');
}

/* ---------- Strings que não são texto traduzível ----------------------
   A mesma heurística simples do projeto (translate.js): caminho com
   2+ barras, hash hex com 16+ dígitos, GUID, identificador todo em
   maiúsculas sem espaço, ou quase só placeholders ({0}, {nome}).
   Além disso: sem nenhuma letra (só número/símbolo) e caminho de
   Windows (C:\...) ou URL (://) também não são texto. A contagem de
   ignoradas vai para o resumo. */
function isIgnoredString(s) {
  const t = String(s || '').trim();
  if (t.length < 2) return true;
  if (!/[A-Za-zÀ-ÖØ-öø-ÿĀ-ſƒ\u3040-\u30FF\u4E00-\u9FFF]/.test(t)) return true;
  if (/\.(uasset|uexp|umap|pak|ucas|utoc|png|jpg|jpeg|dds|tga|bmp|wav|ogg|mp3|fbx|uplugin|wem|bnk)$/i.test(t)) return true;
  if ((t.match(/[/\\]/g) || []).length >= 2) return true;
  if (/^[A-Za-z]:[\\/]/.test(t)) return true;
  if (t.indexOf('://') >= 0) return true;
  if (/^[0-9A-Fa-f]{16,}$/.test(t)) return true;
  if (/^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/.test(t)) return true;
  if (/^[A-Z0-9_\-.]+$/.test(t) && !/\s/.test(t)) return true;
  const semPlaceholders = t.replace(/\{[^}]*\}/g, '').trim();
  if (semPlaceholders.length < 4) return true;
  return false;
}

/* Idioma da linha (en/fr) — reusa a detecção do translate.js quando
   disponível; sem ele, marca 'en'. */
function detectLanguageSafe(text, rel) {
  try {
    if (translate && typeof translate.detectLanguage === 'function') {
      return translate.detectLanguage(text, rel).idioma || 'en';
    }
  } catch (e) { /* ignora */ }
  return 'en';
}

/* ---------- Escapes --------------------------------------------------- */
/* Desescapa \" \\ \n \t \r \' (vale para RPY, TSCN e valores INI
   entre aspas). */
function unescapeGeneric(s) {
  return String(s).replace(/\\(n|t|r|"|\\|')/g, function (m, c) {
    if (c === 'n') return '\n';
    if (c === 't') return '\t';
    if (c === 'r') return '\r';
    return c;
  });
}
function escapeGeneric(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    .replace(/\r\n|\r|\n/g, '\\n').replace(/\t/g, '\\t');
}
/* Numa linha só, quebra de linha vira o texto literal \n. */
function escapeSingleLine(s) {
  return String(s).replace(/\r\n|\r|\n/g, '\\n');
}
function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function unescapeXml(s) {
  return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
/* PO: " -> \", \ -> \\, quebra -> \n, tab -> \t. */
function poUnescape(quoted) {
  const inner = String(quoted).replace(/^"/, '').replace(/"$/, '');
  return unescapeGeneric(inner);
}
function poEscape(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    .replace(/\r\n|\r|\n/g, '\\n').replace(/\t/g, '\\t');
}
function poFormatMsgstr(value) {
  const esc = poEscape(value);
  if (esc.indexOf('\\n') < 0) return ['msgstr "' + esc + '"'];
  const parts = esc.split('\\n');
  const out = ['msgstr ""'];
  parts.forEach(function (p, i) {
    out.push('"' + p + (i < parts.length - 1 ? '\\n' : '') + '"');
  });
  return out;
}

/* ---------- Detecção de formato --------------------------------------- */
/* Por extensão; para .txt e extensões desconhecidas, uma checagem
   leve de conteúdo (primeiros 4 KB): JSON, XML, PO ou INI. */
/* Lê SÓ os primeiros 4 KB (open/read) — nunca o arquivo inteiro.
   Antes (v2.0.0) lia o arquivo todo para espiar 4 KB, inclusive
   binários gigantes, e travava a janela ao abrir uma aba por engine. */
function readHead(filePath, buf) {
  if (Buffer.isBuffer(buf)) return buf.slice(0, 4096).toString('utf8');
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const b = Buffer.alloc(4096);
    const read = fs.readSync(fd, b, 0, 4096, 0);
    return b.slice(0, read).toString('utf8');
  } catch (e) { return ''; }
  finally { if (fd != null) { try { fs.closeSync(fd); } catch (e) { /* ignora */ } } }
}

function sniffTextFormat(head) {
  const t = String(head || '').replace(/^\uFEFF/, '').replace(/^\s+/, '');
  if (!t) return null;
  if (t[0] === '{' || t[0] === '[') return 'json';
  if (t[0] === '<') return 'xml';
  if (/^(#.*\n)*msgid\s/.test(t)) return 'po';
  if (/^\[[^\]\n]+\]/.test(t) && /=/.test(t)) return 'ini';
  return null;
}

function detectTextFormat(filePath, buf) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (TEXT_EXTENSIONS[ext]) {
    if (ext === '.txt') {
      const sniffed = sniffTextFormat(readHead(filePath, buf));
      if (sniffed) return sniffed;
    }
    return TEXT_EXTENSIONS[ext];
  }
  return sniffTextFormat(readHead(filePath, buf)) || 'unknown';
}

/* ---------- Varredura ------------------------------------------------- */
function isSkippedDir(rel) {
  return String(rel || '').split(/[\\/]+/).some(function (part) {
    const p = part.toLowerCase();
    return p === 'node_modules' || p === '.git' || p === 'wwiseaudio' ||
      p === 'monobleedingedge' || p === 'generatedsoundbanks';
  });
}

function walkTextFiles(root, opts) {
  opts = opts || {};
  const maxFiles = opts.maxFiles || DEFAULT_MAX_FILES;
  const maxBytes = opts.maxBytesPerFile || DEFAULT_MAX_BYTES_PER_FILE;
  const outDirResolved = opts.outDir ? path.resolve(opts.outDir) : null;
  const found = [];
  const skipped = [];
  (function walk(dir) {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
    entries.sort(function (a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0); });
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      const rel = relPosix(root, full);
      if (ent.isDirectory()) {
        if (isSkippedDir(rel)) continue;
        walk(full);
        continue;
      }
      if (!ent.isFile()) continue;
      if (outDirResolved && (path.resolve(full) === outDirResolved ||
          path.resolve(full).indexOf(outDirResolved + path.sep) === 0)) continue;
      // Tamanho ANTES de qualquer leitura (P0): arquivo gigante nem
      // é aberto para farejar o formato.
      let size = 0;
      try { size = fs.statSync(full).size; } catch (e) {
        skipped.push({ file: rel, reason: 'não consegui ler o arquivo' });
        continue;
      }
      const knownExt = !!TEXT_EXTENSIONS[path.extname(ent.name).toLowerCase()];
      if (size > maxBytes) {
        if (knownExt) {
          skipped.push({ file: rel, reason: 'arquivo grande demais para o teto de ' + Math.round(maxBytes / (1024 * 1024)) + ' MB por arquivo (' + size + ' bytes) — ficou de fora da extração' });
        }
        continue;
      }
      const format = detectTextFormat(full);
      if (format === 'unknown') continue;
      if (found.length >= maxFiles) {
        skipped.push({ file: rel, reason: 'teto de ' + maxFiles + ' arquivos de texto atingido — este arquivo ficou de fora da extração' });
        continue;
      }
      found.push({ full: full, rel: rel, format: format, size: size });
    }
  })(root);
  return { found: found, skipped: skipped };
}

/* Lista os arquivos de texto aberto sob a pasta (por extensão, teto
   de 500 arquivos), para a aba mostrar antes de extrair. Devolve
   [{file, format, size}]. Lança erro com kind 'no-folder' se a pasta
   não existir. */
function listTextFiles(gameFolder, maxFiles) {
  const root = path.resolve(gameFolder || '');
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    const err = new Error('Pasta do jogo não encontrada: ' + (gameFolder || '(nenhuma)'));
    err.kind = 'no-folder';
    throw err;
  }
  const w = walkTextFiles(root, { maxFiles: maxFiles || DEFAULT_MAX_FILES });
  const list = w.found.map(function (f) { return { file: f.rel, format: f.format, size: f.size }; });
  // Tetos reportados junto da lista (a tela mostra o que ficou fora):
  list.skipped = w.skipped;
  list.limits = { maxFiles: maxFiles || DEFAULT_MAX_FILES, maxBytesPerFile: DEFAULT_MAX_BYTES_PER_FILE };
  return list;
}

/* ---------- Extratores (um por formato) -------------------------------
   Cada um recebe (full, rel, text) e devolve {rows, ignored} — rows
   no formato {key, source, falante, cena, origem, idioma}. Lança
   erro se o arquivo estiver malformado (o chamador registra em
   skipped e continua nos demais arquivos). */

/* JSON: caminha o objeto; toda string com 2+ caracteres vira linha;
   key = caminho JSON (Actors[0].name). */
function extractJson(full, rel, text) {
  let obj;
  try { obj = JSON.parse(text); } catch (e) {
    throw new Error('JSON inválido: ' + (e.message || String(e)));
  }
  const rows = [];
  let ignored = 0;
  (function walk(value, prefix) {
    if (typeof value === 'string') {
      const t = value.trim();
      if (t.length < 2 || isIgnoredString(t)) { ignored++; return; }
      rows.push({
        key: prefix || '$', source: value, falante: '', cena: '',
        origem: rel, idioma: detectLanguageSafe(value, rel)
      });
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(function (v, i) { walk(v, prefix + '[' + i + ']'); });
      return;
    }
    if (value && typeof value === 'object') {
      Object.keys(value).forEach(function (k) {
        walk(value[k], prefix ? prefix + '.' + k : k);
      });
    }
  })(obj, '');
  return { rows: rows, ignored: ignored };
}

/* CSV: cada célula de texto (exceto o cabeçalho) vira linha;
   key = arquivo:linha:coluna (linhas e colunas começando em 1). */
function extractCsv(full, rel, text) {
  const table = parseCsvText(text);
  const rows = [];
  let ignored = 0;
  if (!table.length) return { rows: rows, ignored: ignored };
  for (let r = 1; r < table.length; r++) {
    for (let c = 0; c < table[r].length; c++) {
      const cell = table[r][c] == null ? '' : String(table[r][c]);
      const t = cell.trim();
      if (!t) continue;
      if (isIgnoredString(t)) { ignored++; continue; }
      rows.push({
        key: rel + ':' + (r + 1) + ':' + (c + 1), source: cell,
        falante: '', cena: '', origem: rel, idioma: detectLanguageSafe(cell, rel)
      });
    }
  }
  return { rows: rows, ignored: ignored };
}

/* XML: nós de texto; key = caminho dos elementos com o índice do
   irmão (Rows[1]/Row[2]/Cell[1]). Caminhos repetidos viram uma só
   linha (a devolução reescreve todos os nós com aquele caminho). */
function extractXml(full, rel, text) {
  const src = String(text || '');
  const rows = [];
  const seenKeys = new Set();
  let ignored = 0;
  const stack = [];
  const counters = [];
  const re = /(<[^>]*>)|([^<]+)/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (m[1]) {
      const tag = m[1];
      if (/^<\?/.test(tag) || /^<!--/.test(tag) || /^<!/.test(tag)) continue;
      if (/^<\/[^>\s]+/.test(tag)) { stack.pop(); counters.pop(); continue; }
      const nameMatch = tag.match(/^<([A-Za-z0-9_:\-.]+)/);
      if (!nameMatch) continue;
      const name = nameMatch[1];
      const parentCounters = counters[counters.length - 1];
      let idx = 1;
      if (parentCounters) {
        idx = (parentCounters.get(name) || 0) + 1;
        parentCounters.set(name, idx);
      }
      if (/\/\s*>$/.test(tag)) continue; // tag autofechada: sem texto
      stack.push(name + '[' + idx + ']');
      counters.push(new Map());
    } else if (m[2] && stack.length) {
      const t = m[2].trim();
      if (!t) continue;
      const key = stack.join('/');
      if (seenKeys.has(key)) continue;
      const source = unescapeXml(t);
      if (isIgnoredString(source.trim())) { ignored++; continue; }
      seenKeys.add(key);
      rows.push({
        key: key, source: source, falante: '', cena: '',
        origem: rel, idioma: detectLanguageSafe(source, rel)
      });
    }
  }
  return { rows: rows, ignored: ignored };
}

/* PO: pares msgid→msgstr; só msgid não vazio. key = msgid, ou
   msgctxt + \x04 + msgid quando há contexto. */
function parsePo(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const entries = [];
  let cur = null;
  function ensure() {
    if (!cur) {
      cur = { lines: [], msgid: '', msgstr: '', msgctxt: '', msgidLines: [], msgstrLines: [], state: null };
      entries.push(cur);
    }
    return cur;
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) { cur = null; continue; }
    if (/^#/.test(line)) { ensure().lines.push(i); continue; }
    let m = line.match(/^(msgctxt|msgid|msgid_plural|msgstr(?:\[\d+\])?)\s+("(?:[^"\\]|\\.)*")\s*$/);
    if (m) {
      const e = ensure();
      e.lines.push(i);
      const field = m[1];
      const val = poUnescape(m[2]);
      if (field === 'msgctxt') { e.msgctxt = val; e.state = 'msgctxt'; }
      else if (field === 'msgid') { e.msgid = val; e.msgidLines.push(i); e.state = 'msgid'; }
      else if (field.indexOf('msgstr') === 0) { e.msgstr = val; e.msgstrLines.push(i); e.state = 'msgstr'; }
      else { e.state = null; }
      continue;
    }
    m = line.match(/^\s*("(?:[^"\\]|\\.)*")\s*$/);
    if (m && cur && cur.state) {
      const e = cur;
      e.lines.push(i);
      const val = poUnescape(m[1]);
      if (e.state === 'msgid') { e.msgid += val; e.msgidLines.push(i); }
      else if (e.state === 'msgstr') { e.msgstr += val; e.msgstrLines.push(i); }
      else if (e.state === 'msgctxt') { e.msgctxt += val; }
      continue;
    }
    ensure().lines.push(i); // linha desconhecida: preservada, sem interpretar
  }
  return { lines: lines, entries: entries };
}

function extractPo(full, rel, text) {
  const parsed = parsePo(text);
  const rows = [];
  let ignored = 0;
  parsed.entries.forEach(function (e) {
    if (!e.msgid || !e.msgid.trim()) return; // cabeçalho (msgid "") e vazios
    const t = e.msgid.trim();
    if (isIgnoredString(t)) { ignored++; return; }
    rows.push({
      key: e.msgctxt ? e.msgctxt + '\u0004' + e.msgid : e.msgid,
      source: e.msgid, falante: '', cena: '',
      origem: rel, idioma: detectLanguageSafe(e.msgid, rel)
    });
  });
  return { rows: rows, ignored: ignored };
}

/* Ren'Py (.rpy): APROXIMAÇÃO — linhas de diálogo simples: narrador
   ("fala") ou Personagem "fala". Ignora comentários (#), linhas de
   código (label, menu, jump, define...) e falas que são na verdade
   títulos de escolha (a string é seguida de ':'). */
const RPY_CODE_RE = /^(label|menu|jump|call|return|python|init|define|default|screen|transform|image|scene|show|hide|play|stop|queue|voice|with|pause|pass|if|elif|else|for|while|renpy|translate)\b/;
const RPY_DOUBLE_RE = /^(\s*)(?:([A-Za-z_][A-Za-z0-9_]*)\s+)?"((?:[^"\\]|\\.)*)"(.*)$/;
const RPY_SINGLE_RE = /^(\s*)(?:([A-Za-z_][A-Za-z0-9_]*)\s+)?'((?:[^'\\]|\\.)*)'(.*)$/;

function matchRpyLine(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.indexOf('#') === 0) return null;
  if (trimmed.indexOf('$') === 0) return null;
  if (RPY_CODE_RE.test(trimmed)) return null;
  const m = trimmed.match(RPY_DOUBLE_RE) || trimmed.match(RPY_SINGLE_RE);
  if (!m) return null;
  if (String(m[4] || '').trim().indexOf(':') === 0) return null; // título de escolha, não fala
  return { falante: m[2] || '', source: unescapeGeneric(m[3] || ''), suffix: m[4] || '' };
}

function extractRpy(full, rel, text) {
  const lines = String(text || '').split(/\r?\n/);
  const rows = [];
  let ignored = 0;
  for (let i = 0; i < lines.length; i++) {
    const hit = matchRpyLine(lines[i]);
    if (!hit) continue;
    const t = hit.source.trim();
    if (t.length < 2 || isIgnoredString(t)) { ignored++; continue; }
    rows.push({
      key: rel + ':' + (i + 1), source: hit.source, falante: hit.falante,
      cena: '', origem: rel, idioma: detectLanguageSafe(hit.source, rel)
    });
  }
  return { rows: rows, ignored: ignored };
}

/* Godot (.tscn/.tres): pares chave = "valor" dentro de um nó;
   key = caminho do nó + chave (Player/text). */
const GODOT_PROP_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*"((?:[^"\\]|\\.)*)"\s*$/;

function godotNodePath(line) {
  const m = String(line || '').trim().match(/^\[node\s+name="([^"]+)"([^\]]*)\]/);
  if (!m) return null;
  const name = m[1];
  const pm = (m[2] || '').match(/parent="([^"]+)"/);
  const parent = pm ? pm[1] : null;
  if (!parent) return name;
  if (parent === '.') return name;
  return parent.replace(/^\.\//, '') + '/' + name;
}

function extractGodot(full, rel, text) {
  const lines = String(text || '').split(/\r?\n/);
  const rows = [];
  const seenKeys = new Set();
  let ignored = 0;
  let nodePath = null;
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (/^\[node\s/.test(t)) { nodePath = godotNodePath(t); continue; }
    if (/^\[(ext_resource|sub_resource)/.test(t)) { nodePath = null; continue; }
    if (!nodePath) continue;
    const pm = t.match(GODOT_PROP_RE);
    if (!pm) continue;
    const value = unescapeGeneric(pm[2]);
    const key = nodePath + '/' + pm[1];
    if (seenKeys.has(key)) continue;
    if (value.trim().length < 2 || isIgnoredString(value.trim())) { ignored++; continue; }
    seenKeys.add(key);
    rows.push({
      key: key, source: value, falante: '', cena: nodePath,
      origem: rel, idioma: detectLanguageSafe(value, rel)
    });
  }
  return { rows: rows, ignored: ignored };
}

/* TXT / INI / INT: linhas `chave = valor` (fonte = valor) ou linhas
   soltas com texto; key = arquivo:linha. No INI/INT, seções [x] e
   comentários (; #) são ignorados; no TXT, toda linha não vazia é
   texto. */
const PLAIN_KV_RE = /^([A-Za-z0-9_.\-]+)\s*=\s*(.+)$/;
const PLAIN_KV_PREFIX_RE = /^(\s*[A-Za-z0-9_.\-]+\s*=\s*)(.+)$/;

function extractPlain(full, rel, text, format) {
  const lines = String(text || '').split(/\r?\n/);
  const rows = [];
  let ignored = 0;
  const isIni = format === 'ini' || format === 'int';
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (isIni) {
      if (/^\[.*\]$/.test(t)) continue;
      if (/^[;#]/.test(t)) continue;
    }
    let source = null;
    const kv = t.match(PLAIN_KV_RE);
    if (kv) {
      let value = kv[2].trim();
      const qm = value.match(/^"((?:[^"\\]|\\.)*)"$/);
      if (qm) value = unescapeGeneric(qm[1]);
      source = value;
    } else {
      source = t;
    }
    if (!source || source.trim().length < 2 || isIgnoredString(source.trim())) { ignored++; continue; }
    rows.push({
      key: rel + ':' + (i + 1), source: source, falante: '', cena: '',
      origem: rel, idioma: detectLanguageSafe(source, rel)
    });
  }
  return { rows: rows, ignored: ignored };
}

const EXTRACTORS = {
  json: extractJson, csv: extractCsv, xml: extractXml, po: extractPo,
  rpy: extractRpy, tscn: extractGodot, tres: extractGodot,
  txt: extractPlain, ini: extractPlain, int: extractPlain
};

/* ---------- Extração -------------------------------------------------- */
function extractTextFiles(opts) {
  opts = opts || {};
  const gameFolder = path.resolve(opts.gameFolder || '');
  const gameName = opts.gameName || path.basename(gameFolder);
  const outDir = path.resolve(opts.outDir || process.cwd());
  const maxFiles = opts.maxFiles || DEFAULT_MAX_FILES;
  const maxBytes = opts.maxBytesPerFile || DEFAULT_MAX_BYTES_PER_FILE;

  if (!fs.existsSync(gameFolder) || !fs.statSync(gameFolder).isDirectory()) {
    return { ok: false, kind: 'no-folder', message: 'Pasta do jogo não encontrada: ' + (opts.gameFolder || '(nenhuma)') };
  }

  let candidates = [];
  const skipped = [];
  if (Array.isArray(opts.files) && opts.files.length) {
    opts.files.forEach(function (f) {
      const full = path.isAbsolute(f) ? f : path.join(gameFolder, f);
      const rel = relPosix(gameFolder, full);
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
        skipped.push({ file: rel, reason: 'arquivo não encontrado' });
        return;
      }
      let size = 0;
      try { size = fs.statSync(full).size; } catch (e) {
        skipped.push({ file: rel, reason: 'não consegui ler o arquivo' });
        return;
      }
      if (size > maxBytes) {
        skipped.push({ file: rel, reason: 'arquivo grande demais para o teto de ' + Math.round(maxBytes / (1024 * 1024)) + ' MB por arquivo (' + size + ' bytes) — ficou de fora da extração' });
        return;
      }
      const format = detectTextFormat(full);
      if (format === 'unknown') {
        skipped.push({ file: rel, reason: 'formato não reconhecido como texto aberto' });
        return;
      }
      candidates.push({ full: full, rel: rel, format: format, size: size });
    });
  } else {
    const w = walkTextFiles(gameFolder, { maxFiles: maxFiles, maxBytesPerFile: maxBytes, outDir: outDir });
    candidates = w.found;
    w.skipped.forEach(function (s) { skipped.push(s); });
  }

  if (!candidates.length) {
    return { ok: false, kind: 'no-text-files',
      message: 'Não achei nenhum arquivo de texto aberto (JSON, CSV, XML, PO, Ren\'Py, Godot, TXT ou INI) nesta pasta.' };
  }

  const rows = [];
  const files = [];
  const byFormat = {};
  let ignoredTotal = 0;
  candidates.forEach(function (c) {
    let text;
    try { text = readTextFileSmart(c.full); } catch (e) {
      skipped.push({ file: c.rel, reason: 'não consegui ler o arquivo: ' + (e.message || String(e)) });
      return;
    }
    const extractor = EXTRACTORS[c.format];
    if (!extractor) {
      skipped.push({ file: c.rel, reason: 'formato sem extrator: ' + c.format });
      return;
    }
    let out;
    try { out = extractor(c.full, c.rel, text, c.format); } catch (e) {
      skipped.push({ file: c.rel, reason: e.message || String(e) });
      return;
    }
    ignoredTotal += out.ignored || 0;
    byFormat[c.format] = (byFormat[c.format] || 0) + out.rows.length;
    files.push({ file: c.rel, format: c.format, count: out.rows.length, ignored: out.ignored || 0 });
    out.rows.forEach(function (r) { rows.push(r); });
  });

  if (!rows.length) {
    return { ok: false, kind: 'no-text-files',
      message: 'Achei ' + candidates.length + ' arquivo(s) de texto aberto, mas nenhum texto traduzível neles (só código, caminhos ou hashes).' };
  }

  const csvPath = path.join(outDir, safeName(gameName) + '_texto.csv');
  const jsonPath = path.join(outDir, safeName(gameName) + '_texto.json');
  try { fs.mkdirSync(outDir, { recursive: true }); } catch (e) { /* ignora */ }
  let csvBackup = null;
  try { csvBackup = backupTranslatedCsv(csvPath); } catch (e) {
    return { ok: false, kind: 'write-error',
      message: 'O CSV anterior já tem tradução preenchida e não consegui guardar a cópia de segurança dele, então não sobrescrevi nada. Confira o espaço em disco e as permissões da pasta de extrações e tente de novo.' };
  }
  try {
    if (translate && typeof translate.translationToCSV === 'function') {
      const csvRows = rows.map(function (r) {
        return {
          key: r.key, source: r.source, falante: r.falante, cena: r.cena,
          origins: [r.origem], idioma: r.idioma
        };
      });
      fs.writeFileSync(csvPath, translate.translationToCSV(csvRows), 'utf8');
    } else {
      writeTranslationCsv(csvPath, rows.map(function (r) {
        const copy = Object.assign({}, r);
        copy.Translation = '';
        return copy;
      }));
    }
  } catch (e) {
    return { ok: false, kind: 'write-error', message: 'Não consegui escrever o CSV de tradução: ' + (e.message || String(e)) };
  }
  const summary = {
    app: 'Passerelle — Passerelle para Tradutores de Jogos',
    version: VERSION,
    generatedAt: new Date().toISOString(),
    gameFolder: gameFolder,
    gameName: gameName,
    total: rows.length,
    byFormat: byFormat,
    files: files,
    skipped: skipped,
    limits: { maxFiles: maxFiles, maxBytesPerFile: maxBytes },
    csvBackup: csvBackup,
    ignored: ignoredTotal,
    notes: [
      'Ren\'Py (.rpy): extração por aproximação — só linhas de diálogo simples (narrador ou Personagem "fala"); comentários e linhas de código são ignorados.',
      'Strings que parecem código, caminho, hash ou GUID foram ignoradas (' + ignoredTotal + ' no total).',
      'JSON: só os valores de texto são traduzidos; as chaves não. CSV: a primeira linha é tratada como cabeçalho.'
    ]
  };
  try { fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2), 'utf8'); } catch (e) { /* o CSV já saiu; o resumo é acessório */ }

  return {
    ok: true, csvPath: csvPath, jsonPath: jsonPath, total: rows.length,
    byFormat: byFormat, files: files, skipped: skipped, ignored: ignoredTotal,
    limits: { maxFiles: maxFiles, maxBytesPerFile: maxBytes },
    csvBackup: csvBackup, warning: csvBackupWarning(csvBackup),
    nextStep: 'Próximo passo: preencha a coluna Translation do CSV e depois use "Devolver tradução ao jogo" nesta aba (com backup .bak antes de escrever).'
  };
}

/* ---------- Devolução -------------------------------------------------
   Escreve as traduções de volta nos arquivos originais, por formato.
   Cada arquivo só é tocado depois de copiar o original para
   <backupDir>/<rel>.bak; um .bak que já existe nunca é sobrescrito. */

/* Caminho JSON ("Actors[0].name") → segmentos. null = chave inválida. */
function parseJsonPath(key) {
  if (!key || key === '$') return [];
  const segs = [];
  const parts = String(key).split('.');
  for (const part of parts) {
    const m = part.match(/^([^\[\]]+)((?:\[\d+\])*)$/);
    if (!m) return null;
    if (m[1]) segs.push(m[1]);
    const idxs = m[2].match(/\[(\d+)\]/g) || [];
    idxs.forEach(function (x) { segs.push(parseInt(x.slice(1, -1), 10)); });
  }
  return segs;
}

function applyToJson(content, rows) {
  let obj;
  try { obj = JSON.parse(content); } catch (e) {
    return { content: content, changed: false, applied: [], skipped: rows.map(function (r) { return { key: r.key, reason: 'o arquivo JSON está inválido, não dá para devolver nada nele' }; }) };
  }
  const applied = [];
  const skipped = [];
  let changed = false;
  rows.forEach(function (r) {
    const segs = parseJsonPath(r.key);
    if (segs === null) { skipped.push({ key: r.key, reason: 'chave fora do formato de caminho JSON' }); return; }
    if (!segs.length) {
      if (typeof obj !== 'string') { skipped.push({ key: r.key, reason: 'a chave $ só vale quando o arquivo inteiro é um texto' }); return; }
      obj = r.Translation; changed = true; applied.push(r.key); return;
    }
    let cur = obj;
    let okPath = true;
    for (let i = 0; i < segs.length - 1; i++) {
      if (cur == null || typeof cur !== 'object' || !(segs[i] in cur)) { okPath = false; break; }
      cur = cur[segs[i]];
    }
    if (!okPath || cur == null || typeof cur !== 'object' || !(segs[segs.length - 1] in cur)) {
      skipped.push({ key: r.key, reason: 'chave não encontrada no arquivo JSON' });
      return;
    }
    cur[segs[segs.length - 1]] = r.Translation;
    changed = true;
    applied.push(r.key);
  });
  if (!changed) return { content: content, changed: false, applied: applied, skipped: skipped };
  const indentMatch = content.match(/^( +)"[^"]*"\s*:/m);
  const indent = indentMatch ? indentMatch[1].length : 2;
  return { content: JSON.stringify(obj, null, indent) + '\n', changed: true, applied: applied, skipped: skipped };
}

function applyToPo(content, rows) {
  const parsed = parsePo(content);
  const lines = parsed.lines.slice();
  const skipIdx = new Set();
  const insertAt = new Map();
  const applied = [];
  const skipped = [];
  rows.forEach(function (r) {
    let msgctxt = '';
    let msgid = r.key;
    const sep = r.key.indexOf('\u0004');
    if (sep >= 0) { msgctxt = r.key.slice(0, sep); msgid = r.key.slice(sep + 1); }
    const entry = parsed.entries.find(function (e) {
      return e.msgid === msgid && (e.msgctxt || '') === msgctxt;
    });
    if (!entry) { skipped.push({ key: r.key, reason: 'msgid não encontrado no arquivo PO' }); return; }
    const formatted = poFormatMsgstr(r.Translation);
    if (entry.msgstrLines.length) {
      entry.msgstrLines.forEach(function (idx) { skipIdx.add(idx); });
      insertAt.set(entry.msgstrLines[0], formatted);
    } else if (entry.msgidLines.length) {
      insertAt.set(entry.msgidLines[entry.msgidLines.length - 1] + 0.5, formatted);
    } else {
      skipped.push({ key: r.key, reason: 'entrada PO sem msgid/msgstr para reescrever' });
      return;
    }
    applied.push(r.key);
  });
  if (!applied.length) return { content: content, changed: false, applied: applied, skipped: skipped };
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (skipIdx.has(i)) {
      if (insertAt.has(i)) insertAt.get(i).forEach(function (l) { out.push(l); });
      continue;
    }
    out.push(lines[i]);
    if (insertAt.has(i + 0.5)) insertAt.get(i + 0.5).forEach(function (l) { out.push(l); });
  }
  return { content: out.join('\n'), changed: true, applied: applied, skipped: skipped };
}

function applyToCsv(content, rows) {
  const table = parseCsvText(content);
  const applied = [];
  const skipped = [];
  rows.forEach(function (r) {
    const m = String(r.key || '').match(/^(.*):(\d+):(\d+)$/);
    if (!m) { skipped.push({ key: r.key, reason: 'chave fora do formato arquivo:linha:coluna' }); return; }
    const rowNum = parseInt(m[2], 10);
    const colNum = parseInt(m[3], 10);
    if (rowNum < 1 || rowNum > table.length || colNum < 1 || colNum > (table[rowNum - 1] || []).length) {
      skipped.push({ key: r.key, reason: 'linha ou coluna fora dos limites da planilha' });
      return;
    }
    table[rowNum - 1][colNum - 1] = r.Translation;
    applied.push(r.key);
  });
  if (!applied.length) return { content: content, changed: false, applied: applied, skipped: skipped };
  const out = table.map(function (row) {
    return row.map(function (c) { return csvEscape(c); }).join(',');
  }).join('\r\n') + '\r\n';
  return { content: out, changed: true, applied: applied, skipped: skipped };
}

function applyToXml(content, rows) {
  const src = String(content || '');
  const applied = [];
  const skipped = [];
  // Primeiro: descobre quais chaves existem (mesma caminhada da extração).
  const existing = new Set();
  (function () {
    const stack = [];
    const counters = [];
    const re = /(<[^>]*>)|([^<]+)/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      if (m[1]) {
        const tag = m[1];
        if (/^<\?/.test(tag) || /^<!--/.test(tag) || /^<!/.test(tag)) continue;
        if (/^<\/[^>\s]+/.test(tag)) { stack.pop(); counters.pop(); continue; }
        const nm = tag.match(/^<([A-Za-z0-9_:\-.]+)/);
        if (!nm) continue;
        const parentCounters = counters[counters.length - 1];
        let idx = 1;
        if (parentCounters) { idx = (parentCounters.get(nm[1]) || 0) + 1; parentCounters.set(nm[1], idx); }
        if (/\/\s*>$/.test(tag)) continue;
        stack.push(nm[1] + '[' + idx + ']');
        counters.push(new Map());
      } else if (m[2] && stack.length && m[2].trim()) {
        existing.add(stack.join('/'));
      }
    }
  })();
  const byKey = {};
  rows.forEach(function (r) {
    if (!existing.has(r.key)) { skipped.push({ key: r.key, reason: 'caminho XML não encontrado no arquivo' }); return; }
    (byKey[r.key] = byKey[r.key] || []).push(r.Translation);
  });
  if (!Object.keys(byKey).length) return { content: content, changed: false, applied: applied, skipped: skipped };
  const stack = [];
  const counters = [];
  const re = /(<[^>]*>)|([^<]+)/g;
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(src)) !== null) {
    out += src.slice(last, m.index);
    last = m.index + m[0].length;
    if (m[1]) {
      const tag = m[1];
      if (/^<\?/.test(tag) || /^<!--/.test(tag) || /^<!/.test(tag)) { out += m[0]; continue; }
      if (/^<\/[^>\s]+/.test(tag)) { stack.pop(); counters.pop(); out += m[0]; continue; }
      const nm = tag.match(/^<([A-Za-z0-9_:\-.]+)/);
      if (!nm) { out += m[0]; continue; }
      const parentCounters = counters[counters.length - 1];
      let idx = 1;
      if (parentCounters) { idx = (parentCounters.get(nm[1]) || 0) + 1; parentCounters.set(nm[1], idx); }
      out += m[0];
      if (/\/\s*>$/.test(tag)) continue;
      stack.push(nm[1] + '[' + idx + ']');
      counters.push(new Map());
    } else if (m[2] && stack.length) {
      const key = stack.join('/');
      const trimmed = m[2].trim();
      if (trimmed && byKey[key]) {
        const at = m[2].indexOf(trimmed);
        out += m[2].slice(0, at) + escapeXml(byKey[key][0]) + m[2].slice(at + trimmed.length);
        if (applied.indexOf(key) < 0) applied.push(key);
      } else {
        out += m[2];
      }
    } else {
      out += m[2] || '';
    }
  }
  out += src.slice(last);
  return { content: out, changed: applied.length > 0, applied: applied, skipped: skipped };
}

function applyToRpy(content, rows) {
  const lines = String(content || '').split(/\r?\n/);
  const applied = [];
  const skipped = [];
  rows.forEach(function (r) {
    const m = String(r.key || '').match(/^(.*):(\d+)$/);
    if (!m) { skipped.push({ key: r.key, reason: 'chave fora do formato arquivo:linha' }); return; }
    const lineNum = parseInt(m[2], 10);
    if (lineNum < 1 || lineNum > lines.length) {
      skipped.push({ key: r.key, reason: 'linha fora dos limites do arquivo' });
      return;
    }
    const raw = lines[lineNum - 1];
    const trimmed = raw.trim();
    const hit = matchRpyLine(raw);
    if (!hit) { skipped.push({ key: r.key, reason: 'a linha não é uma fala Ren\'Py' }); return; }
    const leading = raw.slice(0, raw.length - raw.trimLeft().length);
    const isSingle = /^(\s*)(?:[A-Za-z_][A-Za-z0-9_]*\s+)?'/.test(trimmed);
    const quote = isSingle ? "'" : '"';
    const esc = escapeGeneric(r.Translation).replace(/'/g, "\\'");
    lines[lineNum - 1] = leading + (hit.falante ? hit.falante + ' ' : '') +
      quote + esc + quote + hit.suffix;
    applied.push(r.key);
  });
  if (!applied.length) return { content: content, changed: false, applied: applied, skipped: skipped };
  return { content: lines.join('\n'), changed: true, applied: applied, skipped: skipped };
}

function applyToGodot(content, rows) {
  const lines = String(content || '').split(/\r?\n/);
  const applied = [];
  const skipped = [];
  rows.forEach(function (r) {
    const sep = String(r.key || '').lastIndexOf('/');
    if (sep < 0) { skipped.push({ key: r.key, reason: 'chave fora do formato nó/chave' }); return; }
    const nodePart = r.key.slice(0, sep);
    const prop = r.key.slice(sep + 1);
    let nodePath = null;
    let found = false;
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (/^\[node\s/.test(t)) { nodePath = godotNodePath(t); continue; }
      if (/^\[(ext_resource|sub_resource)/.test(t)) { nodePath = null; continue; }
      if (nodePath !== nodePart) continue;
      const pm = t.match(GODOT_PROP_RE);
      if (pm && pm[1] === prop) {
        lines[i] = lines[i].replace(/"((?:[^"\\]|\\.)*)"/, '"' + escapeGeneric(r.Translation) + '"');
        found = true;
        break;
      }
    }
    if (!found) skipped.push({ key: r.key, reason: 'nó ou chave não encontrado no arquivo Godot' });
    else applied.push(r.key);
  });
  if (!applied.length) return { content: content, changed: false, applied: applied, skipped: skipped };
  return { content: lines.join('\n'), changed: true, applied: applied, skipped: skipped };
}

function applyToPlain(content, rows, format) {
  const lines = String(content || '').split(/\r?\n/);
  const applied = [];
  const skipped = [];
  rows.forEach(function (r) {
    const m = String(r.key || '').match(/^(.*):(\d+)$/);
    if (!m) { skipped.push({ key: r.key, reason: 'chave fora do formato arquivo:linha' }); return; }
    const lineNum = parseInt(m[2], 10);
    if (lineNum < 1 || lineNum > lines.length) {
      skipped.push({ key: r.key, reason: 'linha fora dos limites do arquivo' });
      return;
    }
    const raw = lines[lineNum - 1];
    const t = raw.trim();
    if (!t) { skipped.push({ key: r.key, reason: 'a linha está vazia' }); return; }
    const translation = escapeSingleLine(r.Translation);
    const kv = raw.match(PLAIN_KV_PREFIX_RE);
    if (kv && t.match(PLAIN_KV_RE)) {
      const valuePart = kv[2].trim();
      if (/^"/.test(valuePart)) {
        lines[lineNum - 1] = kv[1] + '"' + escapeGeneric(r.Translation) + '"';
      } else {
        lines[lineNum - 1] = kv[1] + translation;
      }
    } else {
      lines[lineNum - 1] = translation;
    }
    applied.push(r.key);
  });
  if (!applied.length) return { content: content, changed: false, applied: applied, skipped: skipped };
  return { content: lines.join('\n'), changed: true, applied: applied, skipped: skipped };
}

const APPLIERS = {
  json: applyToJson, csv: applyToCsv, xml: applyToXml, po: applyToPo,
  rpy: applyToRpy, tscn: applyToGodot, tres: applyToGodot,
  txt: applyToPlain, ini: applyToPlain, int: applyToPlain
};

function applyTextFiles(opts) {
  opts = opts || {};
  const gameFolder = path.resolve(opts.gameFolder || '');
  const csvPath = path.resolve(opts.csvPath || '');
  if (!fs.existsSync(gameFolder) || !fs.statSync(gameFolder).isDirectory()) {
    return { ok: false, kind: 'no-folder', message: 'Pasta do jogo não encontrada: ' + (opts.gameFolder || '(nenhuma)') };
  }
  if (!fs.existsSync(csvPath) || !fs.statSync(csvPath).isFile()) {
    return { ok: false, kind: 'no-csv', message: 'Arquivo CSV de tradução não encontrado: ' + csvPath };
  }
  let rows;
  try {
    rows = readTranslationCsv(csvPath);
  } catch (e) {
    return { ok: false, kind: e.kind || 'bad-csv', message: e.message || String(e) };
  }
  const backupDir = path.resolve(opts.backupDir || path.join(path.dirname(csvPath), 'backup_texto'));

  const skipped = [];
  const filesChanged = [];
  const backups = [];
  let appliedCount = 0;

  // Agrupa as linhas por arquivo de destino (coluna origem).
  const byFile = new Map();
  rows.forEach(function (r) {
    const translation = String(r.Translation == null ? '' : r.Translation);
    if (!translation.trim()) {
      skipped.push({ key: r.key, reason: 'tradução vazia — nada para aplicar' });
      return;
    }
    const origem = String(r.origem || '').trim();
    if (!origem) {
      skipped.push({ key: r.key, reason: 'sem origem no CSV (campo origem vazio)' });
      return;
    }
    if (!byFile.has(origem)) byFile.set(origem, []);
    byFile.get(origem).push(Object.assign({}, r, { Translation: translation }));
  });

  byFile.forEach(function (fileRows, origem) {
    // Contenção (P0): origem com ../ (ou caminho absoluto) escapando
    // da pasta do jogo é recusada — um CSV de terceiro nunca aponta
    // escrita para fora do alvo.
    const full = path.resolve(gameFolder, origem.split('/').join(path.sep));
    if (full !== gameFolder && full.indexOf(gameFolder + path.sep) !== 0) {
      fileRows.forEach(function (r) {
        skipped.push({ key: r.key, reason: 'origem fora da pasta do jogo recusada por segurança: ' + origem });
      });
      return;
    }
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      fileRows.forEach(function (r) {
        skipped.push({ key: r.key, reason: 'arquivo não encontrado: ' + origem });
      });
      return;
    }
    const format = detectTextFormat(full);
    const applier = APPLIERS[format];
    if (!applier) {
      fileRows.forEach(function (r) {
        skipped.push({ key: r.key, reason: 'formato sem devolução: ' + format });
      });
      return;
    }
    let content;
    try { content = readTextFileSmart(full); } catch (e) {
      fileRows.forEach(function (r) {
        skipped.push({ key: r.key, reason: 'não consegui ler o arquivo: ' + (e.message || String(e)) });
      });
      return;
    }
    // Conferência de source (P0): se o texto atual do arquivo não é
    // mais o source do CSV (o jogo atualizou e as linhas andaram), a
    // linha é pulada e reportada — nunca aplicada na linha errada.
    // A conferência reextrai o arquivo atual com o mesmo extrator da
    // extração e compara por chave; chave ausente fica para o
    // aplicador reportar como não encontrada.
    let checkedRows = fileRows;
    try {
      const extractor = EXTRACTORS[format];
      if (extractor) {
        const current = extractor(full, origem, content, format);
        const currentByKey = new Map();
        (current.rows || []).forEach(function (cr) {
          if (!currentByKey.has(cr.key)) currentByKey.set(cr.key, cr.source);
        });
        checkedRows = [];
        fileRows.forEach(function (r) {
          if (currentByKey.has(r.key) && String(currentByKey.get(r.key)) !== String(r.source == null ? '' : r.source)) {
            skipped.push({ key: r.key,
              reason: 'o texto atual do arquivo mudou desde a extração (source divergente) — linha pulada para não aplicar na linha errada; reextraia e compare na aba Projeto' });
            return;
          }
          checkedRows.push(r);
        });
      }
    } catch (e) { /* extrator falhou no arquivo atual: o aplicador decide e reporta */ }
    if (!checkedRows.length) return;
    const result = applier(content, checkedRows, format);
    result.skipped.forEach(function (s) { skipped.push(s); });
    if (!result.changed) return;
    // Backup ANTES de tocar no original; .bak existente nunca é sobrescrito.
    const backupPath = path.join(backupDir, origem.split('/').join(path.sep) + '.bak');
    try {
      fs.mkdirSync(path.dirname(backupPath), { recursive: true });
      if (!fs.existsSync(backupPath)) fs.copyFileSync(full, backupPath);
    } catch (e) {
      fileRows.forEach(function (r) {
        skipped.push({ key: r.key, reason: 'não consegui criar o backup: ' + (e.message || String(e)) });
      });
      return;
    }
    try {
      fs.writeFileSync(full, result.content, 'utf8');
    } catch (e) {
      fileRows.forEach(function (r) {
        skipped.push({ key: r.key, reason: 'não consegui escrever no arquivo: ' + (e.message || String(e)) });
      });
      return;
    }
    appliedCount += result.applied.length;
    filesChanged.push(full);
    backups.push(backupPath);
  });

  if (!appliedCount) {
    // 0 aplicadas NÃO é sucesso: aviso claro (a tela mostra como
    // aviso, não ✓), com o próximo passo.
    return {
      ok: false, kind: 'nothing-applied', applied: 0, skipped: skipped,
      filesChanged: filesChanged, backups: backups,
      warning: true,
      message: 'Nenhuma tradução foi devolvida ao jogo (0 linhas aplicadas). Confira se a coluna Translation do CSV está preenchida e se o jogo não atualizou desde a extração — os motivos de cada linha pulada estão no relatório abaixo. Próximo passo: corrija o CSV (ou reextraia e compare na aba Projeto) e tente de novo.'
    };
  }
  return {
    ok: true, applied: appliedCount, skipped: skipped,
    filesChanged: filesChanged, backups: backups,
    nextStep: 'Próximo passo: abra o jogo e confira os textos. Para desfazer, restaure os arquivos .bak da pasta de backup.'
  };
}

module.exports = {
  VERSION: VERSION,
  TRANSLATION_CSV_COLUMNS: TRANSLATION_CSV_COLUMNS,
  TEXT_EXTENSIONS: TEXT_EXTENSIONS,
  detectTextFormat: detectTextFormat,
  listTextFiles: listTextFiles,
  extractTextFiles: extractTextFiles,
  applyTextFiles: applyTextFiles,
  readTranslationCsv: readTranslationCsv,
  writeTranslationCsv: writeTranslationCsv,
  parseCsvText: parseCsvText,
  csvEscape: csvEscape,
  isIgnoredString: isIgnoredString,
  extractJson: extractJson,
  extractCsv: extractCsv,
  extractXml: extractXml,
  extractPo: extractPo,
  extractRpy: extractRpy,
  extractGodot: extractGodot,
  extractPlain: extractPlain,
  backupTranslatedCsv: backupTranslatedCsv,
  readHead: readHead,
  DEFAULT_MAX_FILES: DEFAULT_MAX_FILES,
  DEFAULT_MAX_BYTES_PER_FILE: DEFAULT_MAX_BYTES_PER_FILE
};

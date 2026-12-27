'use strict';
/* Línguas, esforço exato e conjunto de envio a partir de CSV solto —
   Scanner v4.0.2, itens W2/W4/W5 do dogfooding do Wanderstop
   (20/12/2026).

   No gabarito, o diálogo inteiro morava solto: 20 CSVs com 17 colunas
   de língua (10 preenchidas, 7 slots vazios, inclusive PT-BR), 20
   .script de estrutura e 24 DataTables espelhando os CSVs. O Scanner
   listou os CSVs como ALTA mas disse languages: [] + risco
   sem-pipeline, estimou o esforço por amostragem somando duplicata
   (CSV + DT + CSV de entrega) e deixou .script/.sig/DT fora do envio.
   A evidência estava na primeira linha do arquivo já listado.

   Este módulo é puro e testável: parseia CSV (aspas, delimitador
   detectado, BOM), reconhece colunas de língua pelo cabeçalho, conta
   células preenchidas × slots vazios, conta esforço exato sem somar
   duplicata e monta o conjunto legado de envio. Quem liga no
   scanGame (línguas/risco/esforço/toSend) é o scanner.js — as
   funções aqui devolvem tudo pronto e declarado em pt-BR. */

const fs = require('fs');
const path = require('path');

/* Colunas de língua conhecidas: nome normalizado → código/nome.
   Normalização: minúsculas, sem acento, separadores viram _. */
const LANGUAGE_COLUMNS = {
  english: ['en', 'English'], english_us: ['en-US', 'English (US)'],
  english_uk: ['en-GB', 'English (UK)'], en: ['en', 'English'],
  en_us: ['en-US', 'English (US)'], en_gb: ['en-GB', 'English (UK)'],
  french: ['fr', 'Français'], francais: ['fr', 'Français'], fr: ['fr', 'Français'],
  italian: ['it', 'Italiano'], italiano: ['it', 'Italiano'], it: ['it', 'Italiano'],
  german: ['de', 'Deutsch'], deutsch: ['de', 'Deutsch'], de: ['de', 'Deutsch'],
  spanish: ['es', 'Español'], espanol: ['es', 'Español'], es: ['es', 'Español'],
  spanish_spain: ['es-ES', 'Español (España)'], es_es: ['es-ES', 'Español (España)'],
  spanish_latam: ['es-419', 'Español (Latinoamérica)'],
  spanish_latin_america: ['es-419', 'Español (Latinoamérica)'],
  es_419: ['es-419', 'Español (Latinoamérica)'], es_mx: ['es-MX', 'Español (México)'],
  portuguese: ['pt', 'Português'], portugues: ['pt', 'Português'], pt: ['pt', 'Português'],
  portuguese_brazil: ['pt-BR', 'Português (Brasil)'],
  portugues_brasil: ['pt-BR', 'Português (Brasil)'],
  brazilian_portuguese: ['pt-BR', 'Português (Brasil)'],
  pt_br: ['pt-BR', 'Português (Brasil)'],
  portuguese_portugal: ['pt-PT', 'Português (Portugal)'],
  pt_pt: ['pt-PT', 'Português (Portugal)'],
  korean: ['ko', '한국어'], ko: ['ko', '한국어'],
  japanese: ['ja', '日本語'], ja: ['ja', '日本語'], jp: ['ja', '日本語'],
  chinese_simplified: ['zh-Hans', '简体中文'], simplified_chinese: ['zh-Hans', '简体中文'],
  zh_hans: ['zh-Hans', '简体中文'], zh_cn: ['zh-CN', '简体中文'],
  chinese_traditional: ['zh-Hant', '繁體中文'], traditional_chinese: ['zh-Hant', '繁體中文'],
  zh_hant: ['zh-Hant', '繁體中文'], zh_tw: ['zh-TW', '繁體中文'],
  chinese: ['zh', '中文'], zh: ['zh', '中文'],
  russian: ['ru', 'Русский'], ru: ['ru', 'Русский'],
  polish: ['pl', 'Polski'], pl: ['pl', 'Polski'],
  turkish: ['tr', 'Türkçe'], tr: ['tr', 'Türkçe'],
  swedish: ['sv', 'Svenska'], sv: ['sv', 'Svenska'],
  thai: ['th', 'ไทย'], th: ['th', 'ไทย'],
  arabic: ['ar', 'العربية'], ar: ['ar', 'العربية'],
  dutch: ['nl', 'Nederlands'], nl: ['nl', 'Nederlands'],
  czech: ['cs', 'Čeština'], cs: ['cs', 'Čeština'],
  danish: ['da', 'Dansk'], da: ['da', 'Dansk'],
  finnish: ['fi', 'Suomi'], fi: ['fi', 'Suomi'],
  norwegian: ['no', 'Norsk'], no: ['no', 'Norsk'], nb: ['nb', 'Norsk'],
  hungarian: ['hu', 'Magyar'], hu: ['hu', 'Magyar'],
  greek: ['el', 'Ελληνικά'], el: ['el', 'Ελληνικά'],
  hebrew: ['he', 'עברית'], he: ['he', 'עברית'],
  hindi: ['hi', 'हिन्दी'], hi: ['hi', 'हिन्दी'],
  indonesian: ['id', 'Bahasa Indonesia'], id: ['id', 'Bahasa Indonesia'],
  malay: ['ms', 'Bahasa Melayu'], ms: ['ms', 'Bahasa Melayu'],
  romanian: ['ro', 'Română'], ro: ['ro', 'Română'],
  ukrainian: ['uk', 'Українська'], uk: ['uk', 'Українська'],
  vietnamese: ['vi', 'Tiếng Việt'], vi: ['vi', 'Tiếng Việt'],
  bulgarian: ['bg', 'Български'], bg: ['bg', 'Български'],
  croatian: ['hr', 'Hrvatski'], hr: ['hr', 'Hrvatski'],
  serbian: ['sr', 'Српски'], sr: ['sr', 'Српски'],
  slovak: ['sk', 'Slovenčina'], sk: ['sk', 'Slovenčina'],
  slovenian: ['sl', 'Slovenščina'], sl: ['sl', 'Slovenščina'],
  latvian: ['lv', 'Latviešu'], lv: ['lv', 'Latviešu'],
  lithuanian: ['lt', 'Lietuvių'], lt: ['lt', 'Lietuvių'],
  estonian: ['et', 'Eesti'], et: ['et', 'Eesti'],
  persian: ['fa', 'فارسی'], farsi: ['fa', 'فارسی'], fa: ['fa', 'فارسی'],
  urdu: ['ur', 'اردو'], ur: ['ur', 'اردو']
};
const KEY_COLUMNS = new Set(['key', 'chave', 'id', 'string_id', 'text_id',
  'loc_key', 'localization_key', 'name', 'entry', 'dialogue_id', 'line_id']);
const NOTE_COLUMNS = new Set(['description', 'descricao', 'notes', 'note',
  'comment', 'comments', 'context', 'speaker', 'character', 'source',
  'sourcestring', 'source_string', 'original', 'reference', 'max_length',
  'maxlength', 'voice', 'audio', 'event']);

function normalizeHeader(name) {
  return String(name == null ? '' : name)
    .replace(/^\uFEFF/, '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}
function languageOfHeader(name) {
  const hit = LANGUAGE_COLUMNS[normalizeHeader(name)];
  return hit ? { code: hit[0], name: hit[1] } : null;
}

/* Parser CSV com aspas ("" escapa), delimitador detectado na 1ª linha
   entre , ; e tab (o que mais aparece fora de aspas). Devolve
   { delimiter, headers, rows: [[célula, ...], ...] } sem a linha de
   cabeçalho; linhas totalmente vazias fora. */
function parseCsv(text) {
  const src = String(text == null ? '' : text).replace(/^\uFEFF/, '');
  const firstLine = src.split(/\r\n|\r|\n/, 1)[0] || '';
  let delimiter = ',', best = -1;
  for (const cand of [',', ';', '\t']) {
    let count = 0, quoted = false;
    for (let i = 0; i < firstLine.length; i++) {
      if (firstLine[i] === '"') quoted = !quoted;
      else if (!quoted && firstLine[i] === cand) count++;
    }
    if (count > best) { best = count; delimiter = cand; }
  }
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(cell); cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  const nonEmpty = rows.filter(function (r) {
    return r.some(function (c) { return String(c).trim() !== ''; });
  });
  if (!nonEmpty.length) return { delimiter: delimiter, headers: [], rows: [] };
  return { delimiter: delimiter,
    headers: nonEmpty[0].map(function (h) { return String(h).trim(); }),
    rows: nonEmpty.slice(1) };
}

/* Analisa um CSV (texto) como possível tabela de línguas.
   Tabela de línguas = 2+ colunas de língua, ou 1 coluna de língua +
   coluna de chave. Devolve contagens exatas por língua (preenchidas ×
   vazias, caracteres), chaves únicas/duplicadas e o estado do PT-BR. */
function analyzeCsvText(text, rel) {
  const parsed = parseCsv(text);
  const headers = parsed.headers;
  const norm = headers.map(normalizeHeader);
  let keyIndex = norm.findIndex(function (h) { return KEY_COLUMNS.has(h); });
  if (keyIndex < 0 && headers.length > 1) keyIndex = 0; /* 1ª coluna costuma ser a chave */
  const languages = [];
  headers.forEach(function (header, i) {
    if (i === keyIndex) return;
    if (NOTE_COLUMNS.has(norm[i])) return;
    const lang = languageOfHeader(header);
    if (!lang) return;
    let filled = 0, chars = 0;
    for (const row of parsed.rows) {
      const value = row[i] == null ? '' : String(row[i]);
      if (value.trim() !== '') { filled++; chars += value.length; }
    }
    languages.push({ column: header, code: lang.code, name: lang.name,
      filled: filled, empty: parsed.rows.length - filled, chars: chars,
      slotEmpty: parsed.rows.length > 0 && filled === 0 });
  });
  const isLanguageTable = languages.length >= 2 ||
    (languages.length === 1 && keyIndex >= 0 &&
     KEY_COLUMNS.has(norm[keyIndex]));
  const keys = [];
  const seen = new Set();
  let duplicateKeys = 0;
  if (keyIndex >= 0) {
    for (const row of parsed.rows) {
      const key = row[keyIndex] == null ? '' : String(row[keyIndex]).trim();
      if (!key) continue;
      keys.push(key);
      if (seen.has(key)) duplicateKeys++;
      else seen.add(key);
    }
  }
  const ptBr = languages.find(function (l) { return l.code === 'pt-BR'; }) || null;
  return {
    rel: rel || null,
    delimiter: parsed.delimiter,
    headers: headers,
    keyColumn: keyIndex >= 0 ? headers[keyIndex] : null,
    rowCount: parsed.rows.length,
    keys: keys,
    uniqueKeys: seen.size,
    duplicateKeys: duplicateKeys,
    isLanguageTable: isLanguageTable,
    languages: languages,
    filledLanguages: languages.filter(function (l) { return l.filled > 0; }),
    emptySlots: languages.filter(function (l) { return l.slotEmpty; }),
    ptBr: ptBr ? { present: true, filled: ptBr.filled,
      emptySlot: ptBr.slotEmpty } : { present: false, filled: 0, emptySlot: false }
  };
}

/* analyzeCsvText a partir do arquivo, com teto de leitura declarado. */
function analyzeCsvFile(filePath, opts) {
  opts = opts || {};
  const maxBytes = opts.maxBytes > 0 ? opts.maxBytes : 64 * 1024 * 1024;
  try {
    const st = fs.statSync(filePath);
    if (st.size > maxBytes) {
      return { rel: opts.rel || filePath, error: 'CSV grande demais para o teto ' +
        'de leitura (' + st.size + ' bytes > ' + maxBytes + ') — não analisado.',
        isLanguageTable: false, languages: [], filledLanguages: [],
        emptySlots: [], rowCount: 0, keys: [], uniqueKeys: 0, duplicateKeys: 0,
        ptBr: { present: false, filled: 0, emptySlot: false } };
    }
    return analyzeCsvText(fs.readFileSync(filePath, 'utf8'), opts.rel || filePath);
  } catch (e) {
    return { rel: opts.rel || filePath,
      error: 'Não consegui ler o CSV: ' + (e && e.message ? e.message : String(e)),
      isLanguageTable: false, languages: [], filledLanguages: [],
      emptySlots: [], rowCount: 0, keys: [], uniqueKeys: 0, duplicateKeys: 0,
      ptBr: { present: false, filled: 0, emptySlot: false } };
  }
}

/* Funde análises de vários CSVs: língua preenchida em qualquer um é
   preenchida; slot vazio só se vazio em todos onde a coluna existe. */
function aggregateCsvLanguages(analyses) {
  const tables = (analyses || []).filter(function (a) { return a && a.isLanguageTable; });
  const byCode = new Map();
  let totalRows = 0;
  const allKeys = new Set();
  let duplicateKeys = 0;
  for (const table of tables) {
    totalRows += table.rowCount;
    duplicateKeys += table.duplicateKeys || 0;
    for (const key of table.keys || []) allKeys.add(key);
    for (const lang of table.languages) {
      const cur = byCode.get(lang.code) || { code: lang.code, name: lang.name,
        columns: [], filled: 0, empty: 0, chars: 0, files: 0 };
      if (cur.columns.indexOf(lang.column) < 0) cur.columns.push(lang.column);
      cur.filled += lang.filled;
      cur.empty += lang.empty;
      cur.chars += lang.chars;
      cur.files++;
      byCode.set(lang.code, cur);
    }
  }
  const languages = Array.from(byCode.values()).map(function (l) {
    return Object.assign({}, l, { slotEmpty: l.filled === 0 });
  }).sort(function (a, b) { return b.filled - a.filled || (a.code < b.code ? -1 : 1); });
  const ptBr = languages.find(function (l) { return l.code === 'pt-BR'; }) || null;
  return {
    tables: tables.length,
    totalRows: totalRows,
    uniqueKeys: allKeys.size,
    duplicateKeys: duplicateKeys,
    languages: languages,
    filledLanguages: languages.filter(function (l) { return l.filled > 0; }),
    emptySlots: languages.filter(function (l) { return l.slotEmpty; }),
    ptBr: ptBr ? { present: true, filled: ptBr.filled, emptySlot: ptBr.slotEmpty }
      : { present: false, filled: 0, emptySlot: false }
  };
}

/* Línguas prontas p/ o relatório + veredito de pipeline (W2).
   locresSummary: saída de pakindex.summarizeLocresPaths (opcional).
   Havendo língua preenchida OU slot vazio OU .locres de projeto, o
   pipeline EXISTE — suppressSemPipeline=true e o risco sem-pipeline
   nunca deve aparecer; slot PT-BR vazio é caminho pronto esperando. */
function languagesForReport(aggregate, locresSummary) {
  const agg = aggregate || aggregateCsvLanguages([]);
  const languages = agg.filledLanguages.map(function (l) {
    return { name: l.name, code: l.code, source: 'coluna de CSV solto',
      filled: l.filled, chars: l.chars };
  });
  const emptySlots = agg.emptySlots.map(function (l) {
    return { name: l.name, code: l.code, source: 'coluna de CSV solto (slot vazio)' };
  });
  const locresCultures = locresSummary && locresSummary.cultures
    ? locresSummary.cultures : [];
  const pipelineReady = languages.length > 0 || emptySlots.length > 0 ||
    locresCultures.length > 0;
  // SB1 (Estudo 8, Stellar Blade): cultura .locres no índice do .pak é
  // língua presente — ptBr.present e a nota não podem desmentir a lista
  // de culturas que o próprio relatório cita (23 culturas incl. pt-BR
  // com languages: [] e "sem slot PT-BR" era o defeito).
  const locresPtBr = locresCultures.some(function (c) {
    return String(c).toLowerCase().replace(/_/g, '-') === 'pt-br';
  });
  const ptBr = agg.ptBr.present ? agg.ptBr
    : (locresPtBr ? { present: true, filled: 0, emptySlot: false,
        source: '.locres no índice do .pak' } : agg.ptBr);
  let note = null;
  if (agg.ptBr.present && agg.ptBr.emptySlot) {
    note = 'Slot PT-BR já existe e está vazio (coluna Portuguese_Brazil nos CSVs ' +
      'de diálogo): o pipeline de localização está pronto esperando a tradução — ' +
      'não é preciso criar o caminho do zero.';
  } else if (agg.ptBr.present && agg.ptBr.filled > 0) {
    note = 'PT-BR já tem ' + agg.ptBr.filled + ' células preenchidas nos CSVs soltos.';
  } else if (pipelineReady) {
    const partes = [];
    if (languages.length) {
      partes.push(languages.length + ' língua(s) preenchida(s) nos CSVs soltos');
    }
    if (locresCultures.length) {
      partes.push('.locres do projeto em ' + locresCultures.join(', '));
    }
    note = 'Pipeline de localização existe (' + partes.join('; ') + ')' +
      (ptBr.present ? ', com PT-BR presente.'
        : ', mesmo sem slot PT-BR declarado.');
  }
  return {
    languages: languages,
    emptySlots: emptySlots,
    ptBr: ptBr,
    locresCultures: locresCultures,
    locresTargets: locresSummary && locresSummary.targets ? locresSummary.targets : [],
    pipelineReady: pipelineReady,
    suppressSemPipeline: pipelineReady,
    note: note
  };
}

/* Esforço exato a partir dos arquivos soltos (W4).
   itens: [{ rel, ext?, category?, analysis? (analyzeCsvText), text? }]
   Regras anti-duplicata, todas declaradas na saída:
   - tabela de línguas conta chaves únicas (piso real);
   - DT_<stem>.uasset com CSV de mesmo stem = espelho, fora da soma;
   - DT sem CSV irmão = texto só na DT: desconhecido, parcial, sem
     número inventado;
   - CSV *_Loc_<Língua> (Key,SourceString) com tabela irmã que já tem
     a coluna da língua = resíduo de entrega, fora da soma;
   - .script é estrutura, não texto: fora da soma.
   Devolve { floorStrings, partial, basis, counted, excludedDuplicates,
   unknown, note }. floorStrings é PISO: contêiner pode guardar mais. */
function exactEffortFromCsvs(items) {
  const list = (items || []).map(function (item) {
    const rel = String(item.rel || '').replace(/\\/g, '/');
    const ext = (item.ext || path.extname(rel)).toLowerCase();
    return Object.assign({}, item, { rel: rel, ext: ext,
      stem: path.basename(rel, ext),
      dir: path.posix.dirname(rel) });
  });
  const analyses = new Map();
  for (const item of list) {
    if (item.ext !== '.csv') continue;
    const analysis = item.analysis ||
      (item.text != null ? analyzeCsvText(item.text, item.rel) : null);
    if (analysis) analyses.set(item.rel, analysis);
  }
  const tables = list.filter(function (item) {
    const a = analyses.get(item.rel);
    return a && a.isLanguageTable;
  });
  const tableByStem = new Map();
  for (const table of tables) {
    tableByStem.set(table.stem.toLowerCase(), table);
  }
  const counted = [], excludedDuplicates = [], unknown = [];
  const countedKeys = new Set();
  let floorStrings = 0;
  for (const table of tables) {
    const a = analyses.get(table.rel);
    let fresh = 0;
    for (const key of a.keys || []) {
      if (!countedKeys.has(key)) { countedKeys.add(key); fresh++; }
    }
    const countedHere = (a.keys && a.keys.length) ? fresh : a.rowCount;
    floorStrings += countedHere;
    counted.push({ rel: table.rel, rows: a.rowCount, uniqueKeys: a.uniqueKeys,
      counted: countedHere,
      why: 'Tabela de línguas com cabeçalho/chave: contagem exata de linhas/chaves, sem amostragem.' });
  }
  for (const item of list) {
    if (item.ext === '.csv') {
      const a = analyses.get(item.rel);
      if (a && a.isLanguageTable) continue;
      /* CSV de entrega duplicando coluna: Gerald_Loc_Italian.csv com
         Gerald.csv (tabela com coluna Italian) ao lado. */
      const m = item.stem.match(/^(.+?)_loc_(.+)$/i);
      if (m) {
        const sibling = tableByStem.get(m[1].toLowerCase());
        const lang = languageOfHeader(m[2]);
        if (sibling && lang) {
          const siblingAnalysis = analyses.get(sibling.rel);
          if (siblingAnalysis.languages.some(function (l) { return l.code === lang.code; })) {
            excludedDuplicates.push({ rel: item.rel, duplicateOf: sibling.rel,
              why: 'CSV de entrega (' + lang.name + ') duplicando coluna que já ' +
                'existe em ' + sibling.rel + ' — fora da soma para não contar duas vezes.' });
            continue;
          }
        }
      }
      if (a && a.rowCount > 0) {
        unknown.push({ rel: item.rel,
          why: 'CSV sem colunas de língua reconhecidas (' + a.rowCount +
            ' linhas): não conto como texto de diálogo sem prova do formato.' });
      }
      continue;
    }
    if (item.ext === '.uasset' && /^dt_/i.test(item.stem)) {
      const stem = item.stem.replace(/^dt_/i, '').toLowerCase();
      const sibling = tableByStem.get(stem);
      if (sibling) {
        excludedDuplicates.push({ rel: item.rel, duplicateOf: sibling.rel,
          why: 'DataTable espelhando o CSV irmão ' + sibling.rel +
            ' — o mesmo diálogo, fora da soma para não contar duas vezes.' });
      } else {
        unknown.push({ rel: item.rel,
          why: 'DataTable sem CSV irmão: há texto que só existe nela, mas o ' +
            'volume não é contável sem extrair — parcial declarado, sem número inventado.' });
      }
      continue;
    }
    if (item.ext === '.script') {
      excludedDuplicates.push({ rel: item.rel, duplicateOf: null,
        why: 'Arquivo de estrutura do diálogo (chunks/escolhas/eventos), não texto traduzível: fora da soma de strings.' });
    }
  }
  const partial = unknown.length > 0;
  return {
    floorStrings: floorStrings,
    partial: partial,
    basis: 'csv-cabecalho-exato',
    counted: counted,
    excludedDuplicates: excludedDuplicates,
    unknown: unknown,
    note: 'Piso real de ' + floorStrings + ' chave(s) contadas exatamente nos ' +
      'CSVs de diálogo com cabeçalho/chave' +
      (excludedDuplicates.length
        ? '; ' + excludedDuplicates.length + ' duplicata(s)/estrutura fora da soma'
        : '') +
      (partial
        ? '; parcial: há texto fora dos CSVs contáveis (ver desconhecidos) e o contêiner pode guardar mais.'
        : '; o contêiner ainda pode guardar mais texto além dos arquivos soltos.')
  };
}

/* Categoria sugerida p/ arquivo do conjunto legado (W5). siblings:
   lista de rels da mesma pasta (ou de todos os candidatos).
   .script com CSV ALTA irmão não é BAIXA: é a estrutura do diálogo. */
function classifyLegacyFile(rel, siblings) {
  const norm = String(rel || '').replace(/\\/g, '/');
  const ext = path.extname(norm).toLowerCase();
  const stem = path.basename(norm, ext).toLowerCase();
  const dir = path.posix.dirname(norm).toLowerCase();
  const sib = (siblings || []).map(function (s) {
    return String(s.rel || s).replace(/\\/g, '/');
  }).filter(function (s) { return s.toLowerCase() !== norm.toLowerCase(); });
  function siblingWith(extWanted, stemWanted) {
    return sib.find(function (s) {
      return path.posix.dirname(s).toLowerCase() === dir &&
        path.extname(s).toLowerCase() === extWanted &&
        path.basename(s, extWanted).toLowerCase() === stemWanted;
    }) || null;
  }
  if (ext === '.script') {
    const csv = siblingWith('.csv', stem);
    if (csv) {
      return { category: 'ALTA', role: 'estrutura-dialogo',
        why: 'Estrutura do diálogo (chunks/escolhas/eventos) do CSV irmão ' +
          csv + ' — sem ela não se sabe o que é alcançável no jogo.' };
    }
    return { category: 'MÉDIA', role: 'estrutura-dialogo',
      why: 'Arquivo de estrutura (.script) sem CSV irmão de mesmo nome — conferir se acompanha um CSV de diálogo.' };
  }
  if (ext === '.sig') {
    const pak = siblingWith('.pak', stem);
    if (pak) {
      return { category: 'MÉDIA', role: 'assinatura-pak',
        why: 'Assinatura do pak irmão ' + pak + ' — enviar junto: patch precisa conviver com a assinatura.' };
    }
    return { category: 'MÉDIA', role: 'assinatura-pak',
      why: 'Arquivo de assinatura (.sig) sem pak irmão de mesmo nome — conferir o par.' };
  }
  if (ext === '.uasset' && /^dt_/i.test(path.basename(norm))) {
    return { category: 'MÉDIA', role: 'datatable-dialogo',
      why: 'DataTable de diálogo solta — enviar junto aos CSVs (pode espelhar um CSV ou guardar texto que só existe nela).' };
  }
  if (ext === '.pak') {
    return { category: 'MÉDIA', role: 'conteiner-legado',
      why: 'Contêiner .pak clássico (legado) com textos dentro — precisa de extração.' };
  }
  return { category: null, role: null, why: null };
}

/* Conjunto de envio do legado completo (W5): pak + .sig + .script +
   DT + CSVs de diálogo, com a nota de cifragem/assinatura do W1.
   candidatos: [{ rel, size, sizeHuman?, category, ext? }] (só jogo).
   opts: { pakInfoByRel: {rel: inspectPak}, signedRels: [rel do .pak] }
   Devolve { toSend: [{rel, size, sizeHuman, why, role}], notes }. */
function legacySendSet(candidates, opts) {
  opts = opts || {};
  const pakInfoByRel = opts.pakInfoByRel || {};
  const list = (candidates || []).map(function (c) {
    const rel = String(c.rel || '').replace(/\\/g, '/');
    return Object.assign({}, c, { rel: rel,
      ext: (c.ext || path.extname(rel)).toLowerCase() });
  });
  const rels = list.map(function (c) { return c.rel; });
  const toSend = [], sent = new Set(), notes = [];
  function push(c, why, role) {
    if (sent.has(c.rel)) return;
    sent.add(c.rel);
    toSend.push({ rel: c.rel, size: c.size, sizeHuman: c.sizeHuman,
      why: why, role: role || null });
  }
  for (const c of list) {
    if (c.ext === '.csv' && c.category === 'ALTA') {
      push(c, 'Texto traduzível direto (prioridade ALTA) — diálogo solto com colunas de língua.', 'dialogo-csv');
    }
  }
  for (const c of list) {
    if (c.ext !== '.pak') continue;
    if (/(^|\/)engine\//i.test(c.rel) || /cef3/i.test(c.rel) ||
        /_commonredist/i.test(c.rel)) continue;
    const info = pakInfoByRel[c.rel];
    let why = 'Contêiner .pak clássico (legado) com textos dentro — precisa de extração (repak/FModel).';
    if (info && info.indexEncrypted) {
      why += ' Índice cifrado: precisa da chave AES para abrir.';
    } else if (info && info.entriesEncrypted) {
      why += ' Entradas cifradas com AES (índice em claro): listar dá sem chave, extrair precisa da chave AES.';
    }
    push(c, why, 'conteiner-legado');
    const sigRel = c.rel.replace(/\.pak$/i, '.sig');
    const sig = list.find(function (x) {
      return x.rel.toLowerCase() === sigRel.toLowerCase();
    });
    if (sig) {
      push(sig, 'Assinatura do pak ' + c.rel + ' — enviar junto: o patch precisa ' +
        'de controle para conviver com cifragem e assinatura.', 'assinatura-pak');
      notes.push('Pak assinado: ' + c.rel + ' + ' + sig.rel + ' andam juntos.');
    }
  }
  for (const c of list) {
    if (c.ext === '.script' || c.ext === '.sig' ||
        (c.ext === '.uasset' && /^dt_/i.test(path.basename(c.rel)))) {
      const cls = classifyLegacyFile(c.rel, rels);
      if (cls.category) push(c, cls.why, cls.role);
    }
  }
  return { toSend: toSend, notes: notes };
}

module.exports = {
  parseCsv: parseCsv,
  analyzeCsvText: analyzeCsvText,
  analyzeCsvFile: analyzeCsvFile,
  aggregateCsvLanguages: aggregateCsvLanguages,
  languagesForReport: languagesForReport,
  exactEffortFromCsvs: exactEffortFromCsvs,
  classifyLegacyFile: classifyLegacyFile,
  legacySendSet: legacySendSet,
  languageOfHeader: languageOfHeader,
  normalizeHeader: normalizeHeader
};

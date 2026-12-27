'use strict';
/* Glossário + checagens de consistência — Passerelle
   (módulo puro, sem Electron). É o método de glossário do projeto virando trava automática:
     - glossário ANTES de traduzir: termo travado tem uma forma PT-BR
       só, e o que NÃO se traduz fica intacto;
     - placeholder atravessa a tradução idêntico ({name}, %s, [tag],
       \C[1], <b>...): placeholder que some ou muda quebra o jogo;
     - revisão cirúrgica com contagem por tipo: linha vazia, chave
       duplicada, resto provável (tradução igual ao original), termo
       fora do glossário.
   O glossário aceito é o formato que o projeto já usa: markdown com
   tabelas | Original | PT-BR | Nota | (formato usado pelo projeto — seção com
   "NÃO traduzir" no título, ou PT-BR "igual", significa não
   traduzir; o resto é termo travado) ou CSV original,ptbr. */

const fs = require('fs');
const path = require('path');
const textfiles = require('./textfiles');

const parseCsvText = textfiles.parseCsvText;
const DEFAULT_SAMPLE_LIMIT = 10;

/* ---------- Placeholders ---------- */

/* Extrai os placeholders de um texto, na ordem em que aparecem.
   Padrões (os que os jogos do projeto usam):
     {name} / {0} / {TimeValue}   — Unreal/Unity
     %s %d %i %f (e %1$s)         — printf
     [InputTutorial] / [ukG]      — tags entre colchetes
     \C[1] \N[1] \V[2]            — códigos do RPG Maker
     <b> </color> <br/>           — tags HTML-like
   A ordem importa: \C[1] é um placeholder só, não "\C" + "[1]" — por
   isso o padrão do RPG Maker vem antes do colchete genérico na
   alternância. %% é porcentagem escapada, não placeholder. */
/* H10: especificação printf inteira (flag/largura/precisão e a
   vírgula de "%0,2f") é um placeholder só — "%.2f" → "%0,2f" e
   "%0.1f" → "%.1f" divergem no multiconjunto e a classificação
   printf-alterado vem da auditoria de línguas. */
const PLACEHOLDER_RE = /\\[A-Za-z]\[\d+\]|\{[^{}]*\}|%(?:\d+\$)?[-+0-9.,]*[sdifxceEfFgGouxXaA]|\[[^\[\]]*\]|<\/?[A-Za-z][^<>]*>/g;

function extractPlaceholders(text) {
  const s = String(text == null ? '' : text).replace(/%%/g, '\u0001');
  return s.match(PLACEHOLDER_RE) || [];
}

/* Multiconjunto: placeholder repetido conta repetido ({0} {0} precisa
   de dois {0} na tradução), mas a ORDEM pode mudar — português
   reordena a frase e isso é legítimo. */
function placeholderMultiset(text) {
  const map = new Map();
  for (const ph of extractPlaceholders(text)) {
    /* H10: troca só-posicional (%s ↔ %1$s) é reordenação legítima,
       não divergência — normaliza a posição no multiconjunto. */
    const normalized = ph.replace(/^%(\d+)\$/, '%');
    map.set(normalized, (map.get(normalized) || 0) + 1);
  }
  return map;
}

function placeholdersDiffer(source, translation) {
  const a = placeholderMultiset(source);
  const b = placeholderMultiset(translation);
  const missing = [];
  const extra = [];
  for (const [ph, n] of a) {
    const m = b.get(ph) || 0;
    for (let i = m; i < n; i++) missing.push(ph);
  }
  for (const [ph, n] of b) {
    const m = a.get(ph) || 0;
    for (let i = m; i < n; i++) extra.push(ph);
  }
  return { differ: missing.length > 0 || extra.length > 0, missing: missing, extra: extra };
}

/* Linha só de placeholder/número/pontuação ("{0}", "100%", "—") não
   tem o que traduzir: tradução igual ao original aí não é resto. */
function isOnlyPlaceholderOrNumber(text) {
  const rest = String(text == null ? '' : text)
    .replace(PLACEHOLDER_RE, ' ')
    .replace(/[\d\s.,:%+\-/()[\]{}<>|'"!?¡¿…—–_=#@*~`^&;]/g, '');
  return rest === '';
}

/* ---------- Glossário ---------- */

/* Uma célula do glossário pode listar vários termos: "Lina, Theo,
   Mara" ou "Lanterna / Lanternas" ou "porto / cais". Para checar,
   cada termo entra separado; parênteses de contexto ("Farol (do
   Porto)", "Chave (do Portão)", "fato (mecânica)") são nota, não termo. */
function splitGlossaryTerms(cell) {
  return String(cell == null ? '' : cell)
    .split(/\s*[,/]\s*/)
    .map(function (t) { return t.replace(/\s*\([^)]*\)\s*/g, ' ').trim(); })
    .filter(function (t) { return t !== ''; });
}

function isSeparatorRow(cells) {
  return cells.every(function (c) { return /^:?-{2,}:?$/.test(c.trim()) || c.trim() === ''; });
}

/* Interpreta o texto do glossário (markdown ou CSV).
   Devolve { locked: [{original, ptbr}], keep: [termos] }:
     - locked: termo travado — se o original aparece no source, a
       forma PT-BR travada tem que aparecer na Translation;
     - keep: não traduzir — o termo tem que atravessar intacto.
   Markdown: tabelas | Original | PT-BR | Nota |. Seção cujo título
   contém "NÃO traduzir" (ou "nao traduzir") manda tudo para keep;
   linha com PT-BR "igual" também é keep (formato jogo comercial). Linha em
   que PT-BR == Original fora dessas seções (Slot→Slot, HUD→HUD) é
   keep também: forma travada idêntica é, na prática, não traduzir.
   CSV: cabeçalho original,ptbr (aceita também Original/PT-BR);
   ptbr vazio ou "igual" = keep. */
function parseGlossary(text) {
  const locked = [];
  const keep = [];
  const seenLocked = new Set();
  const seenKeep = new Set();

  function addKeep(term) {
    const k = term.toLowerCase();
    if (!seenKeep.has(k)) { seenKeep.add(k); keep.push(term); }
  }
  function addLocked(original, ptbr) {
    const k = original.toLowerCase() + '\u0000' + ptbr.toLowerCase();
    if (!seenLocked.has(k)) { seenLocked.add(k); locked.push({ original: original, ptbr: ptbr }); }
  }
  function addEntry(originalCell, ptbrCell, sectionIsKeep) {
    const originals = splitGlossaryTerms(originalCell);
    const ptbrRaw = String(ptbrCell == null ? '' : ptbrCell).trim();
    if (!originals.length) return;
    if (sectionIsKeep || ptbrRaw === '' || /^igual$/i.test(ptbrRaw)) {
      originals.forEach(addKeep);
      return;
    }
    const ptbrs = splitGlossaryTerms(ptbrRaw);
    if (ptbrs.length === originals.length && originals.length > 1) {
      /* "Objective Node / Inevitable Node" → "Nó de Objetivo / Nó
         Inevitável": pareia na ordem. */
      originals.forEach(function (o, i) {
        if (o.toLowerCase() === ptbrs[i].toLowerCase()) addKeep(o);
        else addLocked(o, ptbrs[i]);
      });
      return;
    }
    /* Vários originais para uma forma só ("sanctuary / sanctum" →
       "santuário"): cada original trava na mesma forma. */
    const ptbr = ptbrs.join(' / ') || ptbrRaw;
    originals.forEach(function (o) {
      if (o.toLowerCase() === ptbr.toLowerCase()) addKeep(o);
      else addLocked(o, ptbr);
    });
  }

  const src = String(text == null ? '' : text);
  const lines = src.split(/\r?\n/);
  const looksMarkdown = lines.some(function (l) { return /^\s*\|.*\|\s*$/.test(l); });

  if (looksMarkdown) {
    let sectionIsKeep = false;
    let inGlossaryTable = false;
    for (const line of lines) {
      const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
      if (heading) {
        sectionIsKeep = /n[aã]o\s+traduzir/i.test(heading[1]);
        inGlossaryTable = false;
        continue;
      }
      const rowMatch = line.match(/^\s*\|(.*)\|\s*$/);
      if (!rowMatch) { inGlossaryTable = false; continue; }
      const cells = rowMatch[1].split('|').map(function (c) { return c.trim(); });
      if (isSeparatorRow(cells)) continue;
      if (/^original$/i.test(cells[0] || '') && /pt-?br/i.test(cells[1] || '')) {
        inGlossaryTable = true;
        continue;
      }
      if (!inGlossaryTable || cells.length < 2) continue;
      addEntry(cells[0], cells[1], sectionIsKeep);
    }
    return { locked: locked, keep: keep };
  }

  /* CSV original,ptbr */
  const table = parseCsvText(src);
  if (!table.length) return { locked: locked, keep: keep };
  const header = table[0].map(function (h) { return String(h == null ? '' : h).trim().toLowerCase(); });
  let oIdx = header.indexOf('original');
  let pIdx = header.findIndex(function (h) { return h === 'ptbr' || h === 'pt-br' || h === 'traducao' || h === 'tradução'; });
  let start = 1;
  if (oIdx < 0 || pIdx < 0) { oIdx = 0; pIdx = 1; start = 0; }
  for (let i = start; i < table.length; i++) {
    const cells = table[i];
    if (!cells.some(function (c) { return String(c == null ? '' : c).trim() !== ''; })) continue;
    addEntry(cells[oIdx], cells[pIdx], false);
  }
  return { locked: locked, keep: keep };
}

/* O termo aparece no texto? Comparação sem diferenciar maiúsculas e
   com fronteira de palavra quando o termo é palavra comum — "Node"
   não pode casar dentro de "Nodes" nem "Theo" dentro de "Theodoro".
   Termo com caractere especial (ex.: "L'Atelier", MKTech) usa busca simples
   com fronteiras suaves. */
function termAppearsIn(term, text) {
  const t = String(term || '').trim();
  const s = String(text == null ? '' : text);
  if (!t || !s) return false;
  const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(^|[^\\p{L}\\p{N}_])' + escaped + '($|[^\\p{L}\\p{N}_])', 'iu');
  return re.test(s);
}

/* ---------- Checagem do CSV traduzido ---------- */

const ISSUE_LABELS = {
  placeholder: 'Placeholder divergente (sumiu, mudou ou sobrou na tradução)',
  vazia: 'Linha sem tradução (Translation vazia)',
  duplicada: 'Chave duplicada no CSV',
  resto: 'Resto provável: tradução igual ao texto original',
  glossario: 'Termo do glossário fora da forma travada',
  'nao-traduzir': 'Termo que não se traduz foi alterado ou sumiu',
  mojibake: 'Artefato de codificação (mojibake) na tradução',
  'registro-misturado': 'Registro português misturado na mesma frase (você × paradigma tu)'
};

/* Checa um CSV de tradução (key,source,Translation,...) contra as
   regras do método da Odile e, se dado, contra o glossário.
   Entrada: { csvPath, glossaryPath?, sampleLimit? }
   Devolve { ok, totals: { linhas, traduzidas, vazias },
             issues: [{ type, label, count,
                        samples: [{key, source, translation, detail}] }] }
   ou { ok:false, message }. Contagens são sempre totais; amostras
   são limitadas (padrão 10 por tipo) para a tela não afogar.
   `ok` é true quando a checagem rodou — problema encontrado mora em
   issues, não vira erro de execução. */
function checkTranslation(opts) {
  opts = opts || {};
  const csvPath = opts.csvPath;
  const sampleLimit = opts.sampleLimit >= 0 ? Math.floor(opts.sampleLimit) : DEFAULT_SAMPLE_LIMIT;
  if (!csvPath) {
    return { ok: false, message: 'Nenhum CSV foi escolhido para checar.' };
  }
  let text;
  try {
    text = fs.readFileSync(csvPath, 'utf8');
  } catch (e) {
    return { ok: false, message: 'Não achei o CSV ("' + csvPath + '"). Confira o caminho e tente de novo.' };
  }
  const table = parseCsvText(text);
  if (!table.length) {
    return { ok: false, message: 'O CSV ("' + path.basename(csvPath) + '") está vazio — nem o cabeçalho tem.' };
  }
  const header = table[0].map(function (h) { return String(h == null ? '' : h).trim(); });
  const keyIdx = header.indexOf('key');
  const sourceIdx = header.indexOf('source');
  const transIdx = header.indexOf('Translation');
  if (keyIdx < 0 || sourceIdx < 0 || transIdx < 0) {
    const faltando = [];
    if (keyIdx < 0) faltando.push('"key"');
    if (sourceIdx < 0) faltando.push('"source"');
    if (transIdx < 0) faltando.push('"Translation"');
    return { ok: false, message: 'O CSV ("' + path.basename(csvPath) + '") não tem a(s) coluna(s) ' +
      faltando.join(', ') + ' no cabeçalho. O formato esperado é key,source,Translation,... — confira se escolheu o CSV certo.' };
  }

  let glossary = { locked: [], keep: [] };
  if (opts.glossaryPath) {
    let gText;
    try {
      gText = fs.readFileSync(opts.glossaryPath, 'utf8');
    } catch (e) {
      return { ok: false, message: 'Não achei o glossário ("' + opts.glossaryPath + '"). Confira o caminho ou rode a checagem sem glossário.' };
    }
    glossary = parseGlossary(gText);
  }

  const issuesByType = new Map();
  function report(type, sample) {
    let issue = issuesByType.get(type);
    if (!issue) {
      issue = { type: type, label: ISSUE_LABELS[type], count: 0, samples: [] };
      issuesByType.set(type, issue);
    }
    issue.count++;
    if (issue.samples.length < sampleLimit) issue.samples.push(sample);
  }

  const totals = { linhas: 0, traduzidas: 0, vazias: 0 };
  const seenKeys = new Set();
  let audit = null;
  try { audit = require('./language-audit'); } catch (e) { audit = null; }

  for (let i = 1; i < table.length; i++) {
    const cells = table[i];
    if (!cells.some(function (c) { return String(c == null ? '' : c).trim() !== ''; })) continue;
    const key = cells[keyIdx] == null ? '' : String(cells[keyIdx]);
    const source = cells[sourceIdx] == null ? '' : String(cells[sourceIdx]);
    const translation = cells[transIdx] == null ? '' : String(cells[transIdx]);
    totals.linhas++;
    const base = { key: key, source: source, translation: translation };

    if (seenKeys.has(key)) {
      report('duplicada', Object.assign({}, base, { detail: 'A chave "' + key + '" aparece mais de uma vez; o jogo pode ler só a primeira.' }));
    } else {
      seenKeys.add(key);
    }

    if (translation.trim() === '') {
      totals.vazias++;
      report('vazia', Object.assign({}, base, { detail: 'Translation vazia — esta linha ainda não foi traduzida.' }));
      continue; /* sem tradução não há placeholder/glossário a conferir */
    }
    totals.traduzidas++;

    /* D8: placeholder nomeado é código — classificação da divergência
       (apagado/renomeado/trocado/digitado/pipe) vem da auditoria de
       línguas; o multiconjunto exato continua sendo o juiz. */
    const classifiedRaw = audit && typeof audit.classifyPlaceholderDivergence === 'function'
      ? audit.classifyPlaceholderDivergence(source, translation) : null;
    const classified = Array.isArray(classifiedRaw) ? classifiedRaw
      : (classifiedRaw && classifiedRaw.kind ? [classifiedRaw] : []);
    const ph = placeholdersDiffer(source, translation);
    if (ph.differ || classified.length) {
      const parts = [];
      if (ph.missing.length) parts.push('faltando na tradução: ' + ph.missing.join(' '));
      if (ph.extra.length) parts.push('sobrando na tradução: ' + ph.extra.join(' '));
      report('placeholder', Object.assign({}, base, {
        detail: 'Placeholder divergente' +
          (classified.length
            ? ' (' + classified.map(function (c) { return c.kind; }).join(', ') + ')'
            : '') +
          (parts.length ? ' — ' + parts.join('; ') : '') +
          (classified.length && classified[0].detail
            ? ' — ' + classified[0].detail : '') + '.'
      }));
    }
    /* D10: mojibake na tradução (â€¦, Ã suspeito, U+FFFD). */
    if (audit && typeof audit.detectMojibake === 'function') {
      const moji = audit.detectMojibake(translation);
      if (moji && moji.length) {
        report('mojibake', Object.assign({}, base, {
          detail: 'Mojibake provável (' + moji.join(', ') +
            ') — artefato de codificação, conferir a origem antes de corrigir à mão.'
        }));
      }
    }

    /* H12: mistura de registro na mesma frase (você + flexão/
       possessivo/imperativo de tu), pelo paradigma — léxico
       conservador da auditoria de línguas. */
    if (audit && typeof audit.detectPortugueseRegister === 'function') {
      const reg = audit.detectPortugueseRegister(translation);
      if (reg && reg.mixed) {
        report('registro-misturado', Object.assign({}, base, {
          detail: 'Mistura de registro na mesma frase: "' +
            reg.mixedSentences[0].sentence + '" (marcadores você=' +
            reg.mixedSentences[0].voceMarkers + ', tu=' +
            reg.mixedSentences[0].tuMarkers +
            ') — conferir o paradigma, não só o pronome.'
        }));
      }
    }

    /* Linha que é só um nome que não se traduz ("Lina.") igual ao
       original é acerto, não resto. */
    const bareSource = source.trim().replace(/^[\s"'“”‘’([{]+|[\s"'“”‘’.,!?;:…\])}]+$/g, '');
    const isKeepOnly = glossary.keep.some(function (term) {
      return term.toLowerCase() === bareSource.toLowerCase();
    });
    if (translation.trim() === source.trim() && !isOnlyPlaceholderOrNumber(source) && !isKeepOnly) {
      report('resto', Object.assign({}, base, { detail: 'A tradução é idêntica ao original — provável resto sem traduzir (ou nome próprio que devia estar no glossário).' }));
    }

    for (const entry of glossary.locked) {
      if (termAppearsIn(entry.original, source) && !termAppearsIn(entry.ptbr, translation)) {
        report('glossario', Object.assign({}, base, {
          detail: '"' + entry.original + '" no original pede a forma travada "' + entry.ptbr + '", que não aparece na tradução.'
        }));
        break; /* uma amostra por linha basta; a contagem é de linhas */
      }
    }
    for (const term of glossary.keep) {
      if (termAppearsIn(term, source) && !termAppearsIn(term, translation)) {
        report('nao-traduzir', Object.assign({}, base, {
          detail: '"' + term + '" não se traduz e devia atravessar intacto, mas não aparece na tradução.'
        }));
        break;
      }
    }
  }

  /* Ordem fixa e previsível para a tela: o que quebra o jogo primeiro. */
  const order = ['placeholder', 'mojibake', 'vazia', 'duplicada', 'resto', 'glossario', 'nao-traduzir', 'registro-misturado'];
  const issues = order.filter(function (t) { return issuesByType.has(t); })
    .map(function (t) { return issuesByType.get(t); });

  return { ok: true, totals: totals, issues: issues };
}

module.exports = {
  parseGlossary: parseGlossary,
  checkTranslation: checkTranslation,
  extractPlaceholders: extractPlaceholders,
  placeholdersDiffer: placeholdersDiffer,
  isOnlyPlaceholderOrNumber: isOnlyPlaceholderOrNumber,
  termAppearsIn: termAppearsIn,
  ISSUE_LABELS: ISSUE_LABELS
};

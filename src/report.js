'use strict';
/* Gerador dos três relatórios do Passerelle (v1.1):
   HTML (bonito, legível, autocontido), JSON (dados completos) e
   Markdown. Recebe o objeto devolvido por scanner.scanGame(). */
const fs = require('fs');
const path = require('path');
const { isReadableSample } = require('./scanner');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtDate(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  } catch (e) { return iso; }
}


/* N3: esforço desconhecido não exibe número falso. */
function effortStringsText(rep) {
  return rep.effort && rep.effort.totalStrings != null
    ? String(rep.effort.totalStrings)
    : 'desconhecido até extrair';
}
/* N7: confiança exibida é o nível real (certeza não vira "alta"). */
function confidenceOf(rep) {
  return (rep.engine && (rep.engine.confidenceLevel || rep.engine.confidence)) || '';
}
function versionProbableText(rep) {
  const e = rep.engine || {};
  if (e.version || !e.versionProbable) return '';
  return 'versão provável: ' + e.versionProbable +
    (e.versionProbableSource ? ' (' + e.versionProbableSource + ')' : '') +
    ' — não lida diretamente, declare-a nas ferramentas';
}
/* N7: proteção só quando há proteção; texto humano, nunca JSON cru. */
function protectionText(rep) {
  const prot = (rep.engine && rep.engine.protection) || rep.protection || null;
  if (!prot) return '';
  if (typeof prot === 'string') {
    return /^(aberto|sem prote|nenhuma)/i.test(prot) ? '' : prot;
  }
  const level = String(prot.level || '').toLowerCase();
  if (!level || level === 'aberto' || level === 'sem-protecao' ||
      level === 'sem proteção' || level === 'nenhuma') return '';
  const labels = { criptografado: 'criptografado', parcial: 'proteção parcial',
    desconhecido: 'proteção desconhecida' };
  const notes = Array.isArray(prot.notes) ? prot.notes.filter(Boolean) : [];
  return (labels[level] || level) + (notes.length ? ' — ' + notes.join('; ') : '');
}
function inventoryNoteOf(rep) {
  return rep.inventoryNote || (rep.engine && rep.engine.inventoryNote) || '';
}
function ignoredNoteText(rep) {
  if (!rep.ignored || !rep.ignored.length) return '';
  const onlyCrash = rep.ignored.every(function (i) {
    return /crashreportclient/i.test(i.rel + ' ' + (i.reason || ''));
  });
  if (onlyCrash) {
    return 'Ignorados: ' + rep.ignored.length + ' arquivo(s) do CrashReportClient (programa de relatório de erros — não é texto do jogo; fora da lista de envio e da contagem de textos).';
  }
  return 'Ignorados: ' + rep.ignored.length + ' arquivo(s) fora do jogo (Engine/resíduo/ferramenta — fora de línguas, contagem, manifesto e lista de envio): ' +
    rep.ignored.slice(0, 5).map(function (i) { return i.rel; }).join(', ') +
    (rep.ignored.length > 5 ? ', …' : '') + '.';
}
function manifestExcludedText(rep) {
  const ex = rep.manifestExcluded;
  if (ex && ex.count) {
    return 'Manifesto: ' + ex.count + ' arquivo(s) excluído(s) do hash (Engine/resíduo/ferramenta) — declarado, não escondido.';
  }
  if (rep.stats && rep.stats.excludedFiles) {
    return 'Manifesto: ' + rep.stats.excludedFiles + ' arquivo(s) excluído(s) do hash (Engine/resíduo/ferramenta).';
  }
  return '';
}
function languageLine(l) {
  const bits = [l.code || l.name || l.dir];
  if (l.locale && l.locale !== l.code) bits.push(l.locale);
  if (l.status === 'morta') bits.push('morta — fora do registro do projeto');
  else if (l.status === 'registrada') bits.push('registrada no projeto');
  else if (l.status === 'registro-nao-lido') bits.push('registro do projeto não lido');
  if (l.empty) bits.push('slot vazio');
  if (l.source) bits.push(l.source);
  else if (l.dir) bits.push(l.dir);
  return bits.join(' · ');
}
function auditLines(rep) {
  const lines = [];
  const tables = rep.languageAudit && rep.languageAudit.tables;
  if (tables) tables.forEach(function (t) {
    const a = t.audit;
    lines.push('Auditoria de línguas (' + t.rel + ', base: ' + a.totalKeys + ' chaves da fonte):');
    (a.perLanguage || []).forEach(function (l) {
      lines.push(l.code + ': medido ' + Math.round(l.measuredCompletionPct) +
        '% traduzido · ' + l.identical + ' idêntica(s) à fonte · ' +
        l.absent + ' ausente(s) · ' + l.empty + ' vazia(s)' +
        (l.masked ? ' · ' + l.masked + ' mascarada(s) (pseudo-localização; cobertura real ' +
          Math.round(l.realCoveragePct || 0) + '%)' : '') +
        (l.declaredPct != null
          ? ' · declarado ' + Math.round(l.declaredPct) + '%' +
            (l.divergent ? ' (DIVERGE do medido)' : '')
          : ''));
    });
    ((a.stratigraphy && a.stratigraphy.systems) || []).forEach(function (sys) {
      if ((sys.fullyIdenticalIn || []).length) {
        lines.push('Estratigrafia: sistema ' + sys.system + ' 100% idêntico à fonte em ' +
          sys.fullyIdenticalIn.join(', ') + ' (camada de conteúdo posterior à tradução).');
      }
      if ((sys.fullyAbsentIn || []).length) {
        lines.push('Estratigrafia: sistema ' + sys.system + ' 100% ausente em ' +
          sys.fullyAbsentIn.join(', ') + '.');
      }
      if ((sys.fullyMaskedIn || []).length) {
        lines.push('Estratigrafia: sistema ' + sys.system + ' 100% mascarado em ' +
          sys.fullyMaskedIn.join(', ') + ' (pseudo-localização).');
      }
    });
    ((a.stratigraphy && a.stratigraphy.jaccard) || []).slice(0, 3).forEach(function (j) {
      if (j.jaccard >= 0.5) {
        lines.push('Resíduo compartilhado: ' + j.a + ' × ' + j.b +
          ' Jaccard ' + j.jaccard.toFixed(3) + ' (' + j.intersection +
          ' chaves idênticas em comum) — mesma camada datada provável.');
      }
    });
    (a.siblings || []).forEach(function (x) {
      lines.push('Irmãs ' + x.a + ' × ' + x.b + ': base ' +
        x.baseBothTranslated + ' onde ambas traduziram · ' +
        x.lexicalDivergent + ' divergência(s) lexical(is) · ' +
        x.casePunctuationOnly + ' só caixa/pontuação.');
    });
    if (a.dualSource && a.dualSource.inference) {
      const inf = a.dualSource.inference;
      lines.push('Fonte dupla gettext: base entregue aos tradutores ' +
        (inf.baseEntregue ? '= ' + inf.baseEntregue : 'não inferida') +
        ' (confiança ' + inf.confidence + '; votos msgid ' +
        inf.votesMsgid + ' × editado ' + inf.votesEditado +
        ') — resíduo/placeholder declarados contra as duas bases.');
    }
    if (a.semanticLayer) {
      if (a.semanticLayer.layerAsserted) {
        (a.semanticLayer.perLanguage || []).forEach(function (l) {
          if (l.layer && l.layer !== 'sem-evidência') {
            lines.push('Camada semântica: ' + l.code + ' = ' + l.layer +
              ' pelos discriminantes (' + (l.oldHits || 0) + ' antigo × ' +
              (l.newHits || 0) + ' novo).');
          }
        });
      } else if (a.semanticLayer.candidateCount) {
        lines.push('Camada semântica: ' + a.semanticLayer.candidateCount +
          ' chave(s) cuja fonte mudou entre camadas são candidatas a revisão — sem discriminantes, camada não afirmada.');
      }
    }
    if (a.creditRegime) {
      if (!a.creditRegime.confrontable) {
        lines.push('Crédito × regime: não confrontável (sem créditos legíveis) — nenhum regime afirmado.');
      } else {
        (a.creditRegime.perLanguage || []).forEach(function (l) {
          if (l.signal || (l.confrontation && l.confrontation !== 'adaptação-compatível')) {
            lines.push('Crédito × regime: ' + l.code + ' — ' +
              (l.signal || l.confrontation) + ' (sinal, não prova).');
          }
        });
      }
    }
    (a.portugueseRegister || []).forEach(function (l) {
      lines.push('Registro pt por paradigma (' + l.code + '): você ' +
        (l.voceMarkers || 0) + ' marcador(es) × tu ' + (l.tuMarkers || 0) +
        (l.mixedCount ? ' · ' + l.mixedCount + ' frase(s) misturada(s)' : ' · sem mistura medida') + '.');
    });
  });
  if (rep.declaredCompletion && !rep.declaredCompletion.confrontable) {
    lines.push(rep.declaredCompletion.note);
  }
  return lines;
}
function readableSamples(c, n) {
  return (c.samples || []).filter(isReadableSample).slice(0, n);
}

function reportJSON(rep) {
  return JSON.stringify(rep, null, 2);
}

function reportMD(rep) {
  const L = [];
  L.push('# Relatório do Passerelle — ' + rep.gameName);
  L.push('');
  L.push('**Jogo:** ' + rep.gameName + '  ');
  L.push('**Pasta:** `' + rep.gameFolder + '`  ');
  L.push('**Escaneado em:** ' + fmtDate(rep.scannedAt) + '  ');
  L.push('**Scanner:** v' + rep.version);
  L.push('');
  L.push('## Engine detectada');
  L.push('');
  L.push('- **' + rep.engine.name + '**' + (rep.engine.backend ? ' (' + rep.engine.backend + ')' : '') + (rep.engine.version ? ' — ' + rep.engine.version : ''));
  if (versionProbableText(rep)) L.push('- ' + versionProbableText(rep));
  L.push('- Confiança: ' + confidenceOf(rep));
  if (protectionText(rep)) L.push('- Proteção: ' + protectionText(rep) + ' — o app diz o que sabe e não promete quebrar proteção.');
  if (inventoryNoteOf(rep)) L.push('- Inventário: ' + inventoryNoteOf(rep));
  rep.engine.evidence.forEach(function (e) { L.push('  - ' + e); });
  (rep.compatibilityNotes || []).forEach(function (n) {
    L.push('- Compatibilidade: ' + n);
  });
  L.push('');
  L.push('## Idiomas oficiais encontrados');
  L.push('');
  if (rep.languages.length) rep.languages.forEach(function (l) { L.push('- ' + languageLine(l)); });
  else L.push('- Nenhuma língua encontrada nas evidências lidas.');
  (rep.languageEvidence || []).forEach(function (e) { L.push('- Evidência: ' + e); });
  auditLines(rep).forEach(function (line) { L.push('- ' + line); });
  L.push('');
  L.push('## Estatísticas');
  L.push('');
  L.push('- Arquivos do jogo: ' + rep.stats.totalFiles + ' (' + rep.stats.totalHuman + ')' +
    (rep.stats.totalFilesAll != null && rep.stats.totalFilesAll !== rep.stats.totalFiles
      ? ' — total na pasta: ' + rep.stats.totalFilesAll + ' arquivo(s)' : ''));
  L.push('- Prioridade ALTA: ' + rep.stats.alta + ' · MÉDIA: ' + rep.stats.media + ' · BAIXA: ' + rep.stats.baixa);
  L.push('- Textos estimados: ' + effortStringsText(rep) + ' (esforço: ' + rep.effort.level + ')');
  if (ignoredNoteText(rep)) L.push('- ' + ignoredNoteText(rep));
  if (manifestExcludedText(rep)) L.push('- ' + manifestExcludedText(rep));
  L.push('');
  if (rep.manifestDiff) {
    L.push('## Mudanças desde o último scan');
    L.push('');
    L.push(rep.manifestDiff.summary);
    if (rep.manifestDiff.modified.length) { L.push(''); L.push('Modificados:'); rep.manifestDiff.modified.forEach(function (m) { L.push('- `' + m + '`'); }); }
    if (rep.manifestDiff.added.length) { L.push(''); L.push('Novos:'); rep.manifestDiff.added.forEach(function (m) { L.push('- `' + m + '`'); }); }
    if (rep.manifestDiff.removed.length) { L.push(''); L.push('Removidos:'); rep.manifestDiff.removed.forEach(function (m) { L.push('- `' + m + '`'); }); }
    L.push('');
  }
  L.push('## Arquivos candidatos (ALTA e MÉDIA)');
  L.push('');
  L.push('| Prioridade | Arquivo | Tamanho | Formato | Strings est. | Amostras |');
  L.push('|---|---|---|---|---|---|');
  rep.candidates.filter(function (c) { return c.category !== 'BAIXA'; }).forEach(function (c) {
    L.push('| ' + c.category + ' | `' + c.rel + '` | ' + c.sizeHuman + ' | ' + (c.format || '—') + ' | ' + (c.estStrings || '—') + ' | ' + (readableSamples(c, 2).map(function (s) { return s.replace(/\|/g, '/').slice(0, 60); }).join(' // ') || (c.samplesNote || '')) + ' |');
  });
  L.push('');
  L.push('## Riscos e bloqueios');
  L.push('');
  if (rep.risks.length) rep.risks.forEach(function (r) { L.push('- **' + r.type + ':** ' + r.detail); });
  else L.push('- Nenhum bloqueio detectado.');
  L.push('');
  L.push('## Ferramentas recomendadas');
  L.push('');
  rep.tools.forEach(function (t) { L.push('- **' + t.name + '**' + (t.url ? ' (' + t.url + ')' : '') + ' — ' + t.why); });
  L.push('');
  L.push('## O que guardar para quem for traduzir');
  L.push('');
  rep.toSend.forEach(function (t) { L.push('- `' + t.rel + '` (' + t.sizeHuman + ') — ' + t.why); });
  L.push('');
  L.push('## Estimativa de esforço');
  L.push('');
  L.push('**' + rep.effort.level + '** — ' + rep.effort.note);
  L.push('');
  L.push('---');
  L.push('Gerado pelo Passerelle — Passerelle para Tradutores de Jogos v' + rep.version + '. Relatório só de leitura: nenhum arquivo do jogo foi modificado.');
  return L.join('\n');
}

const REPORT_CSS = [
  '*{box-sizing:border-box}',
  'body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#22222e;line-height:1.55;background:repeating-linear-gradient(0deg,rgba(255,255,255,.10) 0 1px,rgba(0,0,0,.025) 1px 3px),linear-gradient(180deg,#e8e8e8,#cfcfcf 45%,#dddddd 55%,#c2c2c2)}',
  '.frame{max-width:960px;margin:14px auto;padding:10px;background:linear-gradient(180deg,#fbfbfb,#e2e2e2 48%,#c6c6c6 52%,#d6d6d6);border:3px outset #e8e8e8;border-radius:12px;box-shadow:inset 0 1px 0 #fff,0 8px 24px rgba(0,0,0,.25)}',
  'header{padding:10px 12px;border-bottom:2px groove #bdbdbd}',
  'h1{margin:0;font-size:24px;color:#2b2140;font-family:"Pixelify Sans",cursive;text-shadow:2px 2px 0 rgba(255,255,255,.9)}',
  'header p{margin:3px 0 0;color:#4a4460;font-size:13px}',
  '.panel{margin:12px 4px 0;border:2px inset #5d0d06;border-radius:10px;padding:16px;background:radial-gradient(120% 70% at 18% 0%,rgba(255,255,255,.34),rgba(255,255,255,0) 55%),linear-gradient(180deg,#f0785f,#c22a1b 42%,#a01c10 68%,#7d130c)}',
  '.card{background:linear-gradient(180deg,rgba(253,253,253,.97),rgba(239,239,239,.97));border:2px outset #e6e6e6;border-radius:10px;padding:14px 16px;margin-bottom:12px;box-shadow:inset 0 1px 0 #fff,0 3px 8px rgba(0,0,0,.28)}',
  'h2{margin:0 0 6px;font-size:19px;color:#4a3a6b;font-family:"Pixelify Sans",cursive;border-bottom:2px groove #d0d0d0;padding-bottom:5px}',
  'h3{margin:12px 0 4px;font-size:15px;color:#4a3a6b;font-family:"Pixelify Sans",cursive}',
  'p{margin:6px 0}',
  '.muted{color:#5f5a70;font-size:13px}',
  '.badge{display:inline-block;padding:3px 9px;border-radius:999px;font-size:12px;border:1px outset #fff;background:linear-gradient(180deg,rgba(255,255,255,.85),rgba(255,255,255,.5));box-shadow:0 1px 2px rgba(0,0,0,.18)}',
  '.alta{color:#7d130c;font-weight:700}.media{color:#b26a00;font-weight:700}.baixa{color:#5f5a70;font-weight:700}',
  'table{width:100%;border-collapse:collapse;font-size:13.5px;margin-top:8px}',
  'th,td{border-bottom:1px solid #c9c9c9;padding:7px 6px;text-align:left;vertical-align:top}',
  'th{color:#4a3a6b;font-size:12.5px;text-transform:uppercase;letter-spacing:.4px;background:linear-gradient(180deg,#f2f2f2,#d8d8d8);border-bottom:2px groove #bdbdbd}',
  'td code{font-size:12px;word-break:break-all}',
  '.sample{font-size:12px;color:#5f5a70;font-style:italic}',
  '.risk{border-left:4px solid #b26a00;padding:6px 10px;background:#fff8e6;border-radius:0 6px 6px 0;margin:6px 0}',
  '.ok{color:#2e7d32;font-weight:600}.warn{color:#b26a00;font-weight:600}',
  'footer{padding:8px;text-align:center;color:#5a5468;font-size:12px}'
].join('\n');

function reportHTML(rep) {
  const rows = rep.candidates.filter(function (c) { return c.category !== 'BAIXA'; }).map(function (c) {
    return '<tr><td class="' + c.category.toLowerCase() + '">' + c.category + '</td><td><code>' + esc(c.rel) + '</code></td><td>' + c.sizeHuman + '</td><td>' + esc(c.format || '—') + (c.encrypted ? ' <span class="warn">⚠ possível AES</span>' : '') + '</td><td>' + (c.estStrings || '—') + '</td><td class="sample">' + (readableSamples(c, 3).map(esc).join('<br>') || esc(c.samplesNote || '')) + '</td></tr>';
  }).join('\n');
  const risks = rep.risks.length
    ? rep.risks.map(function (r) { return '<div class="risk"><b>' + esc(r.type) + ':</b> ' + esc(r.detail) + '</div>'; }).join('\n')
    : '<p class="ok">✓ Nenhum bloqueio detectado.</p>';
  const langs = (rep.languages.length
    ? '<ul>' + rep.languages.map(function (l) { return '<li>' + esc(languageLine(l)) + '</li>'; }).join('') + '</ul>'
    : '<p class="muted">Nenhuma língua encontrada nas evidências lidas.</p>') +
    ((rep.languageEvidence || []).length
      ? '<ul>' + rep.languageEvidence.map(function (e) { return '<li class="muted">' + esc(e) + '</li>'; }).join('') + '</ul>' : '') +
    (auditLines(rep).length
      ? '<ul>' + auditLines(rep).map(function (line) { return '<li>' + esc(line) + '</li>'; }).join('') + '</ul>' : '');
  const diff = rep.manifestDiff
    ? '<div class="card"><h2>🔄 Mudanças desde o último scan</h2><p><b>' + esc(rep.manifestDiff.summary) + '</b></p>' +
      (rep.manifestDiff.modified.length ? '<h3>Modificados</h3><ul>' + rep.manifestDiff.modified.map(function (m) { return '<li><code>' + esc(m) + '</code></li>'; }).join('') + '</ul>' : '') +
      (rep.manifestDiff.added.length ? '<h3>Novos</h3><ul>' + rep.manifestDiff.added.map(function (m) { return '<li><code>' + esc(m) + '</code></li>'; }).join('') + '</ul>' : '') +
      (rep.manifestDiff.removed.length ? '<h3>Removidos</h3><ul>' + rep.manifestDiff.removed.map(function (m) { return '<li><code>' + esc(m) + '</code></li>'; }).join('') + '</ul>' : '') + '</div>'
    : '';
  const ignoredNote = ignoredNoteText(rep)
    ? '<br><span class="muted">' + esc(ignoredNoteText(rep)) + '</span>' : '';
  const manifestNote = manifestExcludedText(rep)
    ? '<br><span class="muted">' + esc(manifestExcludedText(rep)) + '</span>' : '';
  const protectionNote = protectionText(rep)
    ? '<div class="risk"><b>⚠ Proteção:</b> ' + esc(protectionText(rep)) + ' — o app diz o que sabe e não promete quebrar proteção.</div>' : '';
  const inventoryNote = inventoryNoteOf(rep)
    ? '<p class="muted">Inventário: ' + esc(inventoryNoteOf(rep)) + '</p>' : '';
  return '<!DOCTYPE html>\n<html lang="pt-BR">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Relatório do Passerelle — ' + esc(rep.gameName) + '</title>\n<style>\n' + REPORT_CSS + '\n</style>\n</head>\n<body>\n<div class="frame">\n<header>\n<h1>🔍 Relatório do Passerelle</h1>\n<p><b>' + esc(rep.gameName) + '</b> · <code>' + esc(rep.gameFolder) + '</code><br>Escaneado em ' + esc(fmtDate(rep.scannedAt)) + ' · Passerelle v' + esc(rep.version) + '</p>\n</header>\n<div class="panel">\n<div class="card">\n<h2>🎮 Engine detectada</h2>\n<p><span class="badge">' + esc(rep.engine.name) + '</span> ' + (rep.engine.backend ? '<span class="badge">' + esc(rep.engine.backend) + '</span> ' : '') + (rep.engine.version ? '<span class="badge">' + esc(rep.engine.version) + '</span> ' : '') + '<span class="badge">confiança: ' + esc(confidenceOf(rep)) + '</span>' + (versionProbableText(rep) ? ' <span class="badge">' + esc(versionProbableText(rep)) + '</span>' : '') + '</p>\n<ul>' + rep.engine.evidence.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>' + ((rep.compatibilityNotes || []).length ? '<ul>' + rep.compatibilityNotes.map(function (n) { return '<li class="muted">Compatibilidade: ' + esc(n) + '</li>'; }).join('') + '</ul>' : '') + protectionNote + inventoryNote + '\n</div>\n<div class="card">\n<h2>🌐 Idiomas oficiais encontrados</h2>\n' + langs + '\n</div>\n<div class="card">\n<h2>📊 Estatísticas</h2>\n<p>' + rep.stats.totalFiles + ' arquivos do jogo (' + esc(rep.stats.totalHuman) + ')' + (rep.stats.totalFilesAll != null && rep.stats.totalFilesAll !== rep.stats.totalFiles ? ' · total na pasta: ' + rep.stats.totalFilesAll : '') + ' · ALTA: <b>' + rep.stats.alta + '</b> · MÉDIA: <b>' + rep.stats.media + '</b> · BAIXA: ' + rep.stats.baixa + '<br>Textos estimados: <b>' + esc(effortStringsText(rep)) + '</b> · Esforço: <b>' + esc(rep.effort.level) + '</b> — ' + esc(rep.effort.note) + ignoredNote + manifestNote + '</p>\n</div>\n' + diff + '\n<div class="card">\n<h2>📁 Arquivos candidatos (ALTA e MÉDIA)</h2>\n<table><thead><tr><th>Prioridade</th><th>Arquivo</th><th>Tamanho</th><th>Formato</th><th>Strings est.</th><th>Amostras</th></tr></thead><tbody>\n' + rows + '\n</tbody></table>\n</div>\n<div class="card">\n<h2>⚠ Riscos e bloqueios</h2>\n' + risks + '\n</div>\n<div class="card">\n<h2>🧰 Ferramentas recomendadas</h2>\n<ul>' + rep.tools.map(function (t) { return '<li><b>' + esc(t.name) + '</b>' + (t.url ? ' — <a href="' + esc(t.url) + '">' + esc(t.url) + '</a>' : '') + '<br><span class="muted">' + esc(t.why) + '</span></li>'; }).join('') + '</ul>\n</div>\n<div class="card">\n<h2>📦 O que guardar para quem for traduzir</h2>\n<ul>' + rep.toSend.map(function (t) { return '<li><code>' + esc(t.rel) + '</code> (' + esc(t.sizeHuman) + ') — ' + esc(t.why) + '</li>'; }).join('') + '</ul>\n</div>\n</div>\n<footer>Gerado pelo Passerelle — Passerelle para Tradutores de Jogos v' + esc(rep.version) + ' · Só leitura: nenhum arquivo do jogo foi modificado.</footer>\n</div>\n</body>\n</html>\n';
}

function saveReports(rep, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = new Date(rep.scannedAt).toISOString().slice(0, 10);
  const safeName = rep.gameName.replace(/[^a-zA-Z0-9._-]+/g, '_');
  const base = 'relatorio-' + safeName + '-' + stamp;
  const files = {
    html: path.join(outDir, base + '.html'),
    json: path.join(outDir, base + '.json'),
    md: path.join(outDir, base + '.md'),
    manifest: path.join(outDir, 'manifesto-' + safeName + '.json')
  };
  fs.writeFileSync(files.html, reportHTML(rep), 'utf8');
  fs.writeFileSync(files.json, reportJSON(rep), 'utf8');
  fs.writeFileSync(files.md, reportMD(rep), 'utf8');
  fs.writeFileSync(files.manifest, JSON.stringify({ gameFolder: rep.gameFolder, scannedAt: rep.scannedAt, files: rep.manifest }, null, 2), 'utf8');
  return files;
}

module.exports = { reportHTML: reportHTML, reportJSON: reportJSON, reportMD: reportMD, saveReports: saveReports };

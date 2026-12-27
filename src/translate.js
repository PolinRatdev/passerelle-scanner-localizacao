'use strict';
/* Extração dos diálogos PARA TRADUZIR — Passerelle v1.5 (fase 5).
   Por que existe: num jogo comercial de teste, a varredura profunda (v1.4) ACHOU
   onde os diálogos moram, mas só guardou até 3 amostras por arquivo — não
   dá para traduzir com amostras. Esta fase lê o TEXTO COMPLETO de cada
   fala, nas 3 fontes que a varredura achou, e gera um CSV pronto para
   traduzir (<jogo>_traducao.csv, com a coluna Translation vazia):
     1. CUE_DLG_ — XYZ/Content/Cue/PKG01/ — UM ARQUIVO POR FALA, com o
        falante e o nº da linha no nome do arquivo
        (CUE_DLG_A01_M3_PRTO_Graph1OficinaDoPorto_130_Lina.uexp). A fala
        pode estar partida em segmentos dentro do arquivo ("Lina >
        Wait. ..." + "and then the bell stops ringing?" + o 1º
        segmento de novo, sem o prefixo) — os segmentos são juntados
        numa só linha de tradução, sem duplicar.
     2. GR_/LT_ (grafos de diálogo) — XYZ/Content/GameAsset/PKG01/Module/
        — todas as strings narrativas, em ordem de aparição, com o
        prefixo de falante ("Theo: ...", "Guarda: ...") separado do texto.
     3. STB_ (StringTables) — XYZ/Content/Localization/PKG01/Main/ —
        codex, tutorial, créditos, fatos, menus (sem falante).
     4. DA_ do plugin de diálogo — XYZ/Plugins/XYZDialogueStaging/ —
        DataAssets com falas (ex.: um DataAsset de diálogos em francês).
   Formato do texto: quase certamente FString (o UE4TextExtractor não leu
   nada disso como FText), por isso a extração é por LEITURA DE STRINGS,
   como a varredura profunda — não por .NET nem .usmap.
   Deduplicação: a mesma fala vive no grafo GR_ e no arquivo CUE_DLG_
   correspondente. Dedup por texto normalizado + falante; a origem
   canônica é o CUE_DLG_ (um arquivo por fala) e as demais origens ficam
   registradas no campo origem, separadas por ';'. Nenhuma fala se perde.
   Idioma: cada fala é marcada en ou fr (detecção simples por marcadores
   de francês + origem do arquivo — pastas marcadas como rascunho francês são em francês). Na dúvida, marca en e sinaliza a incerteza no resumo.
   SÓ LEITURA: nunca modifica o jogo nem os arquivos desempacotados — só
   lê e escreve o CSV/JSON do resultado na pasta extracoes. Usa a pasta
   desempacotada (unpacked/) da extração de diálogos se ela já existir;
   se não existir, roda primeiro os passos 1–2 do pipeline (retoc →
   repak) via prepareUnpacked de dialogues.js — o código NÃO é duplicado
   aqui. Pure Node.js: sem .NET, sem .usmap, sem downloads novos.
   Escopo fechado: SÓ a extração para o CSV de tradução — NADA de edição
   de .uasset, NADA de reempacotamento ou patch pak (trabalho futuro). */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const dialogues = require('./dialogues');
const deepscan = require('./deepscan');

const VERSION = '4.1.0';
const TRANSLATION_CSV_COLUMNS = ['key', 'source', 'Translation', 'falante', 'cena', 'origem', 'idioma'];
const MAX_READ_BYTES = 256 * 1024 * 1024; // .uexp de diálogo é pequeno; teto de segurança

function safeName(s) { return String(s).replace(/[^a-zA-Z0-9._-]+/g, '_'); }

/* Normalização para deduplicação: minúsculas, aspas e reticências
   unificadas, espaços colapsados. */
function normalizeForDedup(s) {
  return String(s || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/* ---------- Leitura de strings em ordem de aparição no arquivo --------
   Igual à ideia da amostragem do scanner.js / deepscan.js (UTF-8 e
   UTF-16LE), mas devolvendo TODAS as strings distintas NA ORDEM em que
   aparecem no arquivo — a ordem importa: nos grafos GR_ as falas saem
   na ordem da história, e nos CUE_DLG_ os segmentos da fala saem na
   ordem certa para juntar. Sem o teto de amostras da varredura.
   Correção de mojibake: um texto UTF-8 lido como latin1 vira "Ã©" no
   lugar de "é" — reencoda como latin1 e decodifica como UTF-8; se der
   inválido (U+FFFD), o texto não era UTF-8 e o original é mantido. */
const RUN_8 = /[\x20-\x7E\x09\x0A\x0D\xC0-\xFF]{4,}/g;
// v1.5.1: a passada UTF-16 agora aceita letras latinas acentuadas (à, é,
// ê, ç, ù…), aspas curvas, travessões, reticências e guillemets. Na
// v1.5.0 o regex era só ASCII e cortava o texto francês exatamente nos
// acentos, picando um parágrafo inteiro em 5 fragmentos. CJK continua
// fora — e é por isso que os DOIS alinhamentos UTF-16 foram mantidos:
// pares de bytes de texto latino lidos no alinhamento errado viram
// caracteres CJK (U+XX00), que o regex descarta; os dois alinhamentos
// são necessários porque strings podem começar em offset ímpar.
const RUN_16 = /[\x20-\x7E\u00C0-\u024F\u1E00-\u1EFF\u2013\u2014\u2018\u2019\u201C\u201D\u2026\u00AB\u00BB]{4,}/g;

/* Quantos bytes iniciais de `buf` formam UTF-8 válido (sequência
   completa, sem overlong, sem surrogate, ≤ U+10FFFF). 0 = o primeiro
   byte já não abre uma sequência válida. */
function utf8ValidPrefixBytes(buf) {
  let i = 0;
  while (i < buf.length) {
    const b = buf[i];
    let need = 0;
    let min = 0;
    if (b < 0x80) { i += 1; continue; }
    if (b >= 0xC2 && b <= 0xDF) { need = 1; min = 0x80; }
    else if (b >= 0xE0 && b <= 0xEF) { need = 2; min = 0x800; }
    else if (b >= 0xF0 && b <= 0xF4) { need = 3; min = 0x10000; }
    else return i; // 0x80-0xC1, 0xF5-0xFF: nunca abrem sequência válida
    if (i + need >= buf.length) return i; // sequência cortada no fim
    let cp = b & (need === 1 ? 0x1F : need === 2 ? 0x0F : 0x07);
    for (let j = 1; j <= need; j++) {
      const c = buf[i + j];
      if ((c & 0xC0) !== 0x80) return i;
      cp = (cp << 6) | (c & 0x3F);
    }
    if (cp < min) return i; // overlong
    if (cp >= 0xD800 && cp <= 0xDFFF) return i; // surrogate
    if (cp > 0x10FFFF) return i;
    i += need + 1;
  }
  return i;
}

/* Corrige mojibake UTF-8 (bytes UTF-8 lidos como latin1) numa run da
   passada UTF-8. v1.5.1: na v1.5.0, quando a reinterpretação UTF-8 era
   inválida (continha U+FFFD), a run ORIGINAL era devolvida intacta — e
   bytes binários aleatórios (0xD9 sozinho, 0xF2…) formavam "texto" como
   "YÙB." ou "T3òHkAÔÿ ÓÇ". Agora: só devolve o prefixo UTF-8 válido da
   run (cortando o lixo grudado no fim); se o prefixo válido tiver
   menos de 4 caracteres, devolve null (a run é descartada).
   Colateral aceito: texto latin1 de verdade (ex.: "café" com 0xE9
   sozinho) é descartado aqui — mas o UE guarda FString em UTF-16LE e o
   resto em UTF-8, então latin1 puro num .uexp de UE5 é muito
   improvável, e a passada UTF-16 lê os mesmos bytes de qualquer jeito.
   Limite conhecido: "Truth. yé?" (fala real + cauda de lixo que por
   acaso é UTF-8 válido) passa — a run não dá para separar os dois. */
function fixUtf8Mojibake(run) {
  if (!/[\xC0-\xFF]/.test(run)) return run;
  const buf = Buffer.from(run, 'latin1');
  const valid = utf8ValidPrefixBytes(buf);
  if (valid === 0) return null;
  const prefix = buf.subarray(0, valid).toString('utf8');
  if (prefix.length < 4) return null;
  return prefix;
}

/* Texto plausível? Filtro anti-lixo da v1.5.1, aplicado a TODA run
   (UTF-8 e UTF-16) antes de virar linha. Rejeita:
   - caracteres de controle (exceto \n em texto longo — quebras de linha
     existem em textos reais de codex/UI, sempre com 40+ caracteres);
   - mais de 25% de caracteres fora do conjunto plausível (ASCII
     imprimível + latino acentuado + aspas/travessões + \n);
   - 3+ letras sem nenhuma vogal e com menos de 1/3 de minúsculas
     (lixo tipo "KW!X,!") — gritos reais ("STOP!", "RUN!", "YES!") têm
     vogal e passam, e nomes próprios curtos ("BRAM?") também;
   - menos de 2 letras (lixo quase só de símbolos, tipo "~G(!").
   Não exige palavra com 3+ letras nem pontuação final: falas reais
   curtas existem ("Do we", "Oh my", "I, um", "There.", "What?"). */
function isPlausibleText(s) {
  const t = String(s || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!t) return false;
  // Caracteres de controle (C0, exceto \n) nunca são texto.
  if (/[\x00-\x09\x0B-\x1F\x7F]/.test(t)) return false;
  // \n só em texto longo (codex/UI): fala curta com \n é lixo.
  if (t.indexOf('\n') >= 0 && t.length < 40) return false;
  // Proporção de caracteres plausíveis.
  const bad = t.replace(/[\x20-\x7E\u00C0-\u024F\u1E00-\u1EFF\u2013\u2014\u2018\u2019\u201C\u201D\u2026\u00AB\u00BB\n]/g, '').length;
  if (bad / t.length > 0.25) return false;
  // Letras: quase sem letra, ou sem vogal e quase sem minúsculas.
  const letters = (t.match(/[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/g) || []);
  if (letters.length < 2) return false;
  if (letters.length >= 3) {
    const vowels = (t.match(/[aeiouyAEIOUY\u00E0\u00E8\u00E9\u00EA\u00EB\u00EC\u00ED\u00EE\u00EF\u00F2\u00F3\u00F4\u00F5\u00F6\u00F9\u00FA\u00FB\u00FC\u00FD\u00FF\u00C0\u00C8\u00C9\u00CA\u00CB\u00CC\u00CD\u00CE\u00CF\u00D2\u00D3\u00D4\u00D5\u00D6\u00D9\u00DA\u00DB\u00DC\u00DD]/g) || []);
    const lower = (t.match(/[a-z\u00E0-\u00FF\u0100-\u024F\u1E00-\u1EFF]/g) || []);
    if (vowels.length === 0 && lower.length / letters.length < 1 / 3) return false;
  }
  return true;
}

function readOrderedStrings(filePath) {
  const stat = fs.statSync(filePath);
  if (stat.size > MAX_READ_BYTES) throw new Error('arquivo grande demais para ler (' + stat.size + ' bytes)');
  const buf = fs.readFileSync(filePath);
  const runs = [];
  const t8 = buf.toString('latin1');
  let m;
  RUN_8.lastIndex = 0;
  while ((m = RUN_8.exec(t8)) !== null) {
    const fixed = fixUtf8Mojibake(m[0]);
    if (fixed !== null) runs.push({ text: fixed, offset: m.index });
  }
  // UTF-16LE em DOIS alinhamentos (a partir do byte 0 e do byte 1):
  // uma string UTF-16 que começa em offset ímpar seria ilegível com um
  // só alinhamento — e o tamanho total do arquivo não diz nada sobre o
  // alinhamento (é por isso que o guarda "só se o tamanho for par" da
  // varredura não basta). Decodificar do alinhamento errado só produz
  // caracteres CJK (pares U+XX00), que o regex descarta — v1.5.1: os
  // dois alinhamentos foram MANTIDOS, o lixo binário vinha da passada
  // UTF-8, não daqui (ver fixUtf8Mojibake e isPlausibleText).
  [0, 1].forEach(function (start) {
    const t16 = buf.slice(start).toString('utf16le');
    RUN_16.lastIndex = 0;
    while ((m = RUN_16.exec(t16)) !== null) runs.push({ text: m[0], offset: start + m.index * 2 });
  });
  runs.sort(function (a, b) { return (a.offset - b.offset) || (b.text.length - a.text.length); });
  const seen = new Set();
  const out = [];
  runs.forEach(function (r) {
    const t = r.text.trim();
    if (!t) return;
    if (!isPlausibleText(t)) return; // v1.5.1: lixo binário não vira linha
    const key = normalizeForDedup(t);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(t);
  });
  return out;
}

/* ---------- Prefixo de falante ("Theo: ...", "Lina > ...") -----------
   O nome tem no máximo 2 palavras, cada uma começando com maiúscula —
   isso evita confundir uma frase com dois-pontos ("The lighthouse keeper's
   disappearance: ...") com um falante. */
const SPEAKER_RE = /^([A-ZÀ-Þ][A-Za-zÀ-ÿ'’\- ]{1,24})[:>]\s+(.+)$/s;
function stripSpeakerPrefix(text) {
  const t = String(text || '').trim();
  const m = t.match(SPEAKER_RE);
  if (!m) return { falante: '', text: t };
  const name = m[1].trim();
  const rest = m[2].trim();
  if (name.split(/\s+/).length > 2 || rest.length < 2) return { falante: '', text: t };
  if (!name.split(/\s+/).every(function (w) { return /^[A-ZÀ-Þ]/.test(w); })) return { falante: '', text: t };
  return { falante: name, text: rest };
}

/* ---------- Segmento de fala? ----------------------------------------
   Uma string é um pedaço de fala quando tem cara de frase: o teste
   forte da varredura (30+ caracteres, 4+ palavras) OU uma frase curta
   com espaço e minúscula ("Come on.", "Yes, please.") OU uma fala
   curtíssima com pontuação final ("Yes.", "No!"). Rótulos de nó e
   interface ("Show Dialogue", "Dialogue Node" — poucas palavras, todas
   capitalizadas, sem pontuação) são excluídos. Caminhos, hashes, GUIDs
   e constantes caem no isJunkString da varredura. */
function looksLikeLabel(s) {
  const t = String(s || '').trim();
  if (/[.,!?'";:\[\]]/.test(t)) return false;
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length > 3) return false;
  return words.every(function (w) { return /^[A-ZÀ-Þ][a-zà-ÿ]*$/.test(w); });
}

/* Lixo estrutural (caminhos, hashes, GUIDs, IDs em maiúsculas, nomes
   internos com "__") — é o isJunkString da varredura SEM o corte de
   "menos de 10 caracteres depois de tirar os {...}", que mataria falas
   curtas ("Yes.", "Come on."). */
function isStructuralJunk(t) {
  if (/\.(uasset|uexp|umap|pak|ucas|utoc|png|jpg|jpeg|dds|tga|bmp|wav|ogg|mp3|fbx|uplugin|wem|bnk)$/i.test(t)) return true;
  if ((t.match(/[/\\]/g) || []).length >= 2) return true;
  if (t.indexOf('__') >= 0) return true;
  if (/^[0-9A-Fa-f]{16,}$/.test(t)) return true;
  if (/^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/.test(t)) return true;
  if (/^[A-Z0-9_\-.]+$/.test(t) && !/\s/.test(t)) return true;
  // Só placeholders ({0}, {FocalLength}mm…) com menos de 4 de texto real.
  const semPlaceholders = t.replace(/\{[^}]*\}/g, '').trim();
  if (semPlaceholders.length < 4) return true;
  return false;
}

function isLineSegment(s, speakerName) {
  const t = String(s || '').trim();
  if (!t || t.length < 2) return false;
  if (isStructuralJunk(t)) return false;
  if (speakerName && normalizeForDedup(t) === normalizeForDedup(speakerName)) return false;
  // Uma palavra só, sem pontuação final, não é fala (nome de grafo,
  // de plugin, de evento Wwise...).
  if (!/\s/.test(t) && !/[.!?…]$/.test(t)) return false;
  if (deepscan.looksLikeDialogue(t)) return true;
  if (/\s/.test(t) && /[a-zà-ÿ]/.test(t) && t.length >= 4) {
    if (looksLikeLabel(t)) return false;
    return true;
  }
  if (/[.!?…]["'’)]?$/.test(t) && !/_/.test(t) && !/^[A-Z0-9_\-.]+$/.test(t)) return true;
  return false;
}

/* ---------- Nomes de arquivo e cenas --------------------------------- */
/* CUE_DLG_<ato>_<módulo>_<cena>_<grafo>_<numero>_<Falante>.uexp
   Ex.: CUE_DLG_A01_M3_PRTO_Graph1OficinaDoPorto_130_Lina.uexp
   Narração (v1.5.1): sem falante no nome —
   CUE_DLG_<ato>_<módulo>_<cena>_<grafo>_<numero>.uexp
   Ex.: CUE_DLG_A01_M1_FARL_Graph1ChegadaAoPorto_000.uexp */
function parseCueFileName(base) {
  const name = String(base || '').replace(/\.(uexp|uasset)$/i, '');
  const m = name.match(/^CUE_DLG_(.+)$/);
  if (!m) return null;
  const parts = m[1].split('_');
  if (parts.length < 4) return null;
  const cena = parts[0] + '_' + parts[1] + '_' + parts[2];
  // Narração: o último pedaço é o número — não há falante no nome.
  // Na v1.5.0 isso caía no null e a fala virava uma linha de hash sem
  // falante nem cena (centenas de linhas num jogo comercial de teste).
  if (/^\d+$/.test(parts[parts.length - 1])) {
    return {
      ato: parts[0], modulo: parts[1], cenaCode: parts[2], cena: cena,
      grafo: parts.slice(3, parts.length - 1).join('_'),
      numero: parseInt(parts[parts.length - 1], 10), falante: '', key: name,
      narration: true
    };
  }
  // Com falante: o penúltimo pedaço é o número.
  if (parts.length < 5) return null;
  const falante = parts[parts.length - 1];
  const numero = parts[parts.length - 2];
  if (!/^\d+$/.test(numero)) return null;
  const grafo = parts.slice(3, parts.length - 2).join('_');
  return {
    ato: parts[0], modulo: parts[1], cenaCode: parts[2], cena: cena,
    grafo: grafo, numero: parseInt(numero, 10), falante: falante, key: name,
    narration: false
  };
}

/* Cena de um grafo GR_/LT_: as pastas depois de Module/ + os códigos
   curtos do nome do arquivo (A01, M3, PRTO...). Ex.: Module/A01/M3 +
   GR_A01_M3_PRTO_... → "A01_M3_PRTO"; Module/Draft/M2/STK +
   GR__Draft_M2_STK_... → "Draft_M2_STK"; Module/A02/IntOut +
   GR_A02_IntOut_RSC_... → "A02_IntOut_RSC". */
function sceneFromGraphPath(rel, base) {
  const parts = String(rel || '').split(/[\\/]+/);
  const modIdx = parts.findIndex(function (p) { return p === 'Module'; });
  const folderParts = modIdx >= 0 ? parts.slice(modIdx + 1, parts.length - 1) : [];
  const name = String(base || '').replace(/\.(uexp|uasset)$/i, '');
  const stripped = name.replace(/^(GR|LT)_/, '');
  const tokens = stripped.split('_').filter(Boolean);
  const codeTokens = [];
  for (const tok of tokens) {
    if (/^(Draft|IntOut|[A-Z]{1,4}\d{0,2})$/.test(tok)) codeTokens.push(tok); else break;
  }
  const all = folderParts.slice();
  codeTokens.forEach(function (t) { if (all.indexOf(t) < 0) all.push(t); });
  return all.length ? all.join('_') : (codeTokens.join('_') || name);
}

/* Cena de uma StringTable: o nome da tabela depois de "Main".
   Ex.: STB_GT_PKG01_Main_Codex_GT → "Codex"; ..._Main_TipsAct1_GT → "TipsAct1". */
function sceneFromStringTable(base) {
  const name = String(base || '').replace(/\.(uexp|uasset)$/i, '');
  const parts = name.split('_');
  const idx = parts.indexOf('Main');
  if (idx >= 0 && parts[idx + 1]) return parts[idx + 1];
  return name.replace(/^STB_/, '');
}

/* Cena de um DataAsset: a pasta antes de "DataAsset". */
function sceneFromDataAsset(rel, base) {
  const parts = String(rel || '').split(/[\\/]+/);
  const dirParts = parts.slice(0, parts.length - 1);
  const daIdx = dirParts.indexOf('DataAsset');
  if (daIdx > 0) return dirParts[daIdx - 1];
  if (dirParts.length) return dirParts[dirParts.length - 1];
  return String(base || '').replace(/\.(uexp|uasset)$/i, '');
}

/* ---------- Detecção de idioma (en/fr) — v1.5.1 ----------------------
   Na v1.5.0, FR_STRONG tinha palavras que também são inglesas comuns
   ("as", "car", "plus", "son", "ma", "ta", "ton", "pour", "dire",
   "voir", "sans", "dis", "non", "sous", "voila", "ai", "mal", "pas",
   "tres", "sera", "vas", "en") valendo 2 pontos cada — uma só palavra
   inglesa comum decidia o idioma: 556 linhas em inglês marcadas `fr`
   (132 com "as" solto). Agora há dois conjuntos:
   - FR_DISTINCTIVE: palavras que só existem em francês (ou quase) —
     UMA delas basta para marcar fr;
   - FR_WEAK: palavras que existem nas duas línguas — só decidem em
     dupla (2+ pontos fracos, somando acentos e a dica de origem).
   A origem do arquivo (pasta Draft ou marcada como francesa) vale 1 ponto FRACO: desempata
   quando o texto não decide sozinho, nunca sobrescreve o texto.
   Removidas de todos os conjuntos: "as", "ai", "plus" (os usos
   franceses delas sempre vêm com um marcador distintivo junto:
   "tu as" → "tu"; "j'ai" → "j'ai"; "plus jamais" → "jamais";
   "non plus" → "moi"/"toi") e "car"/"son" (o inglês "my son took the
   car" marcaria fr; em francês elas quase sempre vêm com um marcador
   distintivo junto). "sera" ficou em DISTINCTIVE (o verbo "il sera" é
   o uso comum; o nome próprio Sera é a colisão rara). Entradas com
   hífen que o tokenizador nunca casa ("il faut", "je vais", "tu vas",
   "peut-etre", "qu'est-ce") foram descartadas — as palavras que as
   compõem já estão nos conjuntos. */
const FR_DISTINCTIVE = new Set(('je tu il elle nous vous ils elles mon mes tes ses notre votre leur leurs sa toi moi c\'est j\'ai s\'il n\'est qu\'il d\'accord aujourd\'hui merde connerie putain bordel vieille voix monsieur madame bonjour merci oui cetait dans avec chez mais donc aussi comme tout tous toute faire etre avoir aller venir jamais toujours souvent parfois maintenant hier demain peut veux veut dois doit faut serait etait etaient avais avait serai seras sera avons avez ont ete seront etant ayant pourrais voudrais devrais saurais pouvez dites sais sait connais crois pense trouve regarde ecoute attends laisse donne prends vais allons allez vont viens vient qui que quoi dont ce cet cette ces ou sur bien ici alors salut coucou ecouter regarder parler penser aimer vivre mourir partir dormir manger boire trouver donner prendre laisser attendre connaitre croire savoir vouloir pouvoir devoir falloir').split(' '));
const FR_WEAK = new Set(('de la le un une des les du au aux sans non dis pas mal en ma ta ton pour dire voir sous voila tres vas y').split(' '));
const FR_TOKEN_RE = /[a-zàâäéèêëîïôöùûüç]+(?:'[a-zàâäéèêëîïôöùûüç]+)?/g;

function detectLanguage(text, rel) {
  const t = String(text || '').toLowerCase().replace(/[’‘]/g, "'");
  // Para a busca de marcadores, tira os acentos ("était" → "etait") —
  // o conjunto abaixo está sem acentos; o ponto de "acentos" é contado
  // no texto original, antes de tirar.
  const tn = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const tokens = tn.match(FR_TOKEN_RE) || [];
  let distinctive = 0, weakPoints = 0;
  const seen = new Set();
  tokens.forEach(function (tok) {
    if (seen.has(tok)) return; seen.add(tok);
    if (FR_DISTINCTIVE.has(tok)) { distinctive++; return; }
    if (FR_WEAK.has(tok)) { weakPoints++; return; }
    const after = tok.indexOf("'") >= 0 ? tok.split("'")[1] : '';
    if (after && FR_DISTINCTIVE.has(after)) distinctive++;
    else if (after && FR_WEAK.has(after)) weakPoints++;
  });
  const accents = /[àâäéèêëîïôöùûüç]/.test(t) ? 1 : 0;
  const pathHint = /(^|[\\/])(draft|francais|french|fr)([\\/]|$)/i.test(String(rel || '')) ? 1 : 0;
  weakPoints += accents + pathHint;
  const uncertain = distinctive === 0 && weakPoints >= 1;
  if (distinctive >= 1 || weakPoints >= 2) return { idioma: 'fr', uncertain: uncertain };
  return { idioma: 'en', uncertain: uncertain };
}

/* ---------- Extração por fonte --------------------------------------- */
/* CUE_DLG_: UM arquivo = UMA fala. A fala pode estar partida em
   segmentos (o 1º segmento aparece duas vezes: com o prefixo
   "Falante > " e sem ele). Junta os segmentos em ordem, tira o
   prefixo, dedup exato e tira o segmento que é pedaço de outro maior
   (ex.: a fala completa guardada junto com os segmentos). */
function extractCueLine(file) {
  const base = path.basename(file.full, '.uexp');
  const info = parseCueFileName(base);
  const strings = readOrderedStrings(file.full);
  const falante = info ? info.falante : '';
  const segments = [];
  strings.forEach(function (s) {
    if (!isLineSegment(s, falante)) return;
    const stripped = stripSpeakerPrefix(s);
    if (stripped.text) segments.push(stripped.text);
  });
  if (!segments.length) return null;
  const norm = segments.map(function (s) { return normalizeForDedup(s); });
  const kept = [];
  segments.forEach(function (s, i) {
    if (norm.indexOf(norm[i]) !== i) return; // duplicata exata
    for (let j = 0; j < segments.length; j++) {
      if (i === j) continue;
      if (norm[j].length > norm[i].length && norm[j].indexOf(norm[i]) >= 0) return; // pedaço de outro
    }
    kept.push(s);
  });
  if (!kept.length) return null;
  let source = kept[0];
  for (let i = 1; i < kept.length; i++) {
    source += (kept[i - 1].endsWith('-') ? '' : ' ') + kept[i];
  }
  source = source.replace(/\s+/g, ' ').trim();
  if (!source) return null;
  const lang = detectLanguage(source, file.rel);
  const fallbackSpeaker = info ? '' : stripSpeakerPrefix(strings[0] || '').falante;
  return {
    source: source,
    falante: info ? info.falante : fallbackSpeaker,
    cena: info ? info.cena : '',
    origem: file.rel,
    idioma: lang.idioma, uncertain: lang.uncertain,
    cueName: info ? info.key : null,
    group: 'cue'
  };
}

/* GR_/LT_: cada string narrativa é uma fala, em ordem de aparição. */
function extractGraphLines(file) {
  const base = path.basename(file.full, '.uexp');
  const cena = sceneFromGraphPath(file.rel, base);
  const strings = readOrderedStrings(file.full);
  const lines = [];
  strings.forEach(function (s) {
    if (!isLineSegment(s, '')) return;
    const stripped = stripSpeakerPrefix(s);
    if (!stripped.text) return;
    const lang = detectLanguage(stripped.text, file.rel);
    lines.push({
      source: stripped.text, falante: stripped.falante, cena: cena,
      origem: file.rel, idioma: lang.idioma, uncertain: lang.uncertain,
      cueName: null, group: 'graph'
    });
  });
  return lines;
}

/* STB_: cada string narrativa é um texto (codex, tutorial, créditos,
   fatos, menus) — sem falante. */
function extractStringTableLines(file) {
  const base = path.basename(file.full, '.uexp');
  const cena = sceneFromStringTable(base);
  const strings = readOrderedStrings(file.full);
  const lines = [];
  strings.forEach(function (s) {
    if (!isLineSegment(s, '')) return;
    const lang = detectLanguage(s, file.rel);
    lines.push({
      source: s, falante: '', cena: cena,
      origem: file.rel, idioma: lang.idioma, uncertain: lang.uncertain,
      cueName: null, group: 'stringtable'
    });
  });
  return lines;
}

/* DA_ (plugin de diálogo): mesmo formato dos grafos, cena pela pasta. */
function extractDataAssetLines(file) {
  const base = path.basename(file.full, '.uexp');
  const cena = sceneFromDataAsset(file.rel, base);
  const strings = readOrderedStrings(file.full);
  const lines = [];
  strings.forEach(function (s) {
    if (!isLineSegment(s, '')) return;
    const stripped = stripSpeakerPrefix(s);
    if (!stripped.text) return;
    const lang = detectLanguage(stripped.text, file.rel);
    lines.push({
      source: stripped.text, falante: stripped.falante, cena: cena,
      origem: file.rel, idioma: lang.idioma, uncertain: lang.uncertain,
      cueName: null, group: 'dataasset'
    });
  });
  return lines;
}

/* ---------- Coleta dos arquivos de diálogo na pasta desempacotada ----
   Só .uexp (validado na demo de um jogo comercial: os .uasset de CUE/GR/STB não
   trazem nenhuma fala — as 100 "falas" em .uasset eram nomes internos
   de partículas VFX). Pastas de áudio (WwiseAudio) são puladas, como
   nas outras extrações. */
function collectTranslationFiles(unpackedDir) {
  const groups = { cue: [], graph: [], stringtable: [], dataasset: [] };
  const skippedAudio = { files: 0, dirs: [] };
  const stack = [unpackedDir];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      const rel = path.relative(unpackedDir, full);
      if (ent.isDirectory()) {
        if (dialogues.isSkippedAudioDir(rel)) {
          if (skippedAudio.dirs.indexOf(rel) < 0) skippedAudio.dirs.push(rel);
          skippedAudio.files += dialogues.countAssetFiles(full);
          continue;
        }
        stack.push(full);
        continue;
      }
      if (!ent.isFile()) continue;
      if (path.extname(ent.name).toLowerCase() !== '.uexp') continue;
      const base = path.basename(ent.name, '.uexp');
      const relWin = rel.split(path.sep).join('\\');
      if (base.indexOf('CUE_DLG_') === 0) groups.cue.push({ full: full, rel: relWin });
      else if (/^(GR|LT)_/.test(base) && /GameAsset/i.test(relWin)) groups.graph.push({ full: full, rel: relWin });
      else if (base.indexOf('STB_') === 0) groups.stringtable.push({ full: full, rel: relWin });
      else if (/^DA_/.test(base) && /DialogueStaging/i.test(relWin)) groups.dataasset.push({ full: full, rel: relWin });
    }
  }
  return { groups: groups, skippedAudio: skippedAudio };
}

/* ---------- Deduplicação ----------------------------------------------
   Mesma fala em mais de uma fonte (o texto vive no grafo GR_ e no
   arquivo CUE_DLG_ correspondente): uma só linha no CSV. A ordem de
   processamento é CUE → GR → STB → DA, então a primeira ocorrência é
   a canônica (o CUE, quando existe) — a key dela é o nome do arquivo
   CUE; sem CUE, a key é um hash estável do texto normalizado +
   falante. As demais origens são registradas no campo origem.
   v1.5.1: falante vazio é compatível com qualquer falante — as linhas
   de grafo GR_ quase nunca trazem falante, e sem isso a mesma fala
   virava duas linhas (uma com hash e outra com a chave CUE, centenas de pares
   num jogo de teste). Só falantes DIFERENTES e não-vazios mantêm linhas
   separadas. Quando a linha que chega é um CUE e a linha canônica não
   tem chave CUE, a chave, a cena, o falante e o grupo do CUE são
   adotados. */
function mergeLines(allLines) {
  // Índice por texto: cada texto aponta para as linhas já criadas.
  const byText = new Map();
  const rows = [];
  allLines.forEach(function (ln) {
    const normText = normalizeForDedup(ln.source);
    const normFal = normalizeForDedup(ln.falante || '');
    const cands = byText.get(normText) || [];
    let target = null;
    for (let i = 0; i < cands.length; i++) {
      const candFal = normalizeForDedup(cands[i].falante || '');
      if (candFal === normFal || candFal === '' || normFal === '') { target = cands[i]; break; }
    }
    if (target) {
      if (target.origins.indexOf(ln.origem) < 0) target.origins.push(ln.origem);
      if (ln.cueName && !target.cueName) {
        target.cueName = ln.cueName;
        target.group = ln.group;
      }
      if (!target.cena && ln.cena) target.cena = ln.cena;
      if (!target.falante && ln.falante) target.falante = ln.falante;
      return;
    }
    const row = {
      key: null, source: ln.source, falante: ln.falante || '', cena: ln.cena || '',
      origins: [ln.origem], idioma: ln.idioma, uncertain: !!ln.uncertain,
      group: ln.group, seq: ln.seq, cueName: ln.cueName || null
    };
    if (!byText.has(normText)) byText.set(normText, []);
    byText.get(normText).push(row);
    rows.push(row);
  });
  rows.forEach(function (row) {
    if (row.cueName) row.key = row.cueName;
    else {
      const h = crypto.createHash('sha256').update(normalizeForDedup(row.source) + '|' + normalizeForDedup(row.falante)).digest('hex');
      row.key = 'H' + h.slice(0, 16);
    }
  });
  rows.sort(function (a, b) { return a.seq - b.seq; });
  return rows;
}

/* ---------- CSV de tradução ------------------------------------------ */
function translationToCSV(rows) {
  const out = [TRANSLATION_CSV_COLUMNS.join(',')];
  rows.forEach(function (r) {
    out.push([
      dialogues.csvEscape(r.key),
      dialogues.csvEscape(r.source),
      '',
      dialogues.csvEscape(r.falante || ''),
      dialogues.csvEscape(r.cena || ''),
      dialogues.csvEscape((r.origins || []).join(';')),
      dialogues.csvEscape(r.idioma || 'en')
    ].join(','));
  });
  return out.join('\r\n') + '\r\n';
}

/* Parser CSV completo (aspas, vírgula em aspas, campo multilinha) —
   cópia local equivalente à de textfiles.js: importar textfiles aqui
   criaria ciclo (textfiles importa translate). */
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

function buildConclusion(total, totalEn, totalFr, bySource, deduplicated) {
  let c = total + ' fala(s) extraída(s) para traduzir';
  c += ' (' + totalEn + ' em inglês, ' + totalFr + ' em francês)';
  c += ' — CUE_DLG_: ' + bySource.cue + ', grafos GR_/LT_: ' + bySource.graph +
    ', tabelas STB_: ' + bySource.stringtable + ', DataAssets: ' + bySource.dataasset + '.';
  if (deduplicated) c += ' ' + deduplicated + ' fala(s) repetida(s) em mais de uma fonte foram juntadas numa só linha (as origens ficam no campo origem).';
  c += ' Preencha a coluna Translation no CSV e guarde o arquivo para quem for traduzir.';
  return c;
}

/* ---------- Execução -------------------------------------------------- */
async function runTranslation(opts, onProgress) {
  opts = opts || {};
  const spawnFn = opts.spawn || childProcess.spawn;
  const gameFolder = path.resolve(opts.gameFolder || '');
  const gameName = path.basename(gameFolder);
  const paksFolder = opts.paksFolder ? path.resolve(opts.paksFolder) : null;
  const outDir = path.resolve(opts.outDir || process.cwd());
  const workDir = path.resolve(opts.workDir || path.join(outDir, safeName(gameName) + '_dialogos_work'));
  const unpackedDir = path.join(workDir, 'unpacked');
  const csvPath = path.join(outDir, safeName(gameName) + '_traducao.csv');
  const jsonPath = path.join(outDir, safeName(gameName) + '_traducao.json');
  const tools = opts.tools || {};

  function progress(phase, message, done, total) {
    if (typeof onProgress === 'function') {
      try { onProgress({ phase: phase, message: message, done: done, total: total }); } catch (e) { /* ignora */ }
    }
  }

  const prereq = dialogues.checkDialoguePrereqs({
    gameFolder: gameFolder, paksFolder: paksFolder, tools: tools,
    contextLabel: 'a extração para tradução'
  });
  if (!prereq.ok) return prereq;

  let reused = false;
  try { fs.mkdirSync(outDir, { recursive: true }); fs.mkdirSync(workDir, { recursive: true }); } catch (e) { /* ignora */ }
  if (fs.existsSync(unpackedDir) && dialogues.countAssetFiles(unpackedDir) > 0) {
    reused = true;
    progress('preparing', 'A pasta desempacotada já existe — reutilizando os arquivos (sem desempacotar de novo)…');
  } else {
    progress('preparing', 'A pasta desempacotada ainda não existe — desempacotando o jogo primeiro (mesmos passos da extração de diálogos)…');
    const prep = await dialogues.prepareUnpacked({
      tools: tools, gameFolder: gameFolder, paksFolder: paksFolder,
      outDir: outDir, workDir: workDir, gameSize: opts.gameSize,
      ioStore: !!opts.ioStore, aesKey: opts.aesKey, spawn: spawnFn,
      contextLabel: 'a extração para tradução'
    }, onProgress);
    if (!prep.ok) return { ok: false, kind: prep.kind, step: prep.step, message: prep.message, log: prep.log };
  }

  progress('collecting', 'Procurando os arquivos de diálogo (falas, grafos e tabelas)…');
  const collected = collectTranslationFiles(unpackedDir);
  const filesBySource = {
    cue: collected.groups.cue.length,
    graph: collected.groups.graph.length,
    stringtable: collected.groups.stringtable.length,
    dataasset: collected.groups.dataasset.length
  };
  const totalFiles = filesBySource.cue + filesBySource.graph + filesBySource.stringtable + filesBySource.dataasset;
  if (!totalFiles) {
    return { ok: false, kind: 'no-dialogues', step: 'extracting',
      message: 'Não achei nenhum arquivo de diálogo (CUE_DLG_, GR_/LT_, STB_ ou DA_ do plugin de diálogo) na pasta desempacotada. Os diálogos deste jogo podem estar em outro formato — veja a varredura profunda aqui mesmo, na aba Unreal (cartão 🔍).' };
  }

  progress('extracting', 'Extraindo as falas para traduzir…', 0, totalFiles);
  const allLines = [];
  const unreadable = [];
  let seq = 0;
  function cueSort(a, b) {
    const pa = parseCueFileName(path.basename(a.full, '.uexp'));
    const pb = parseCueFileName(path.basename(b.full, '.uexp'));
    if (pa && pb) {
      if (pa.cena !== pb.cena) return pa.cena < pb.cena ? -1 : 1;
      return pa.numero - pb.numero;
    }
    if (pa) return -1;
    if (pb) return 1;
    return a.rel < b.rel ? -1 : (a.rel > b.rel ? 1 : 0);
  }
  function byRel(a, b) { return a.rel < b.rel ? -1 : (a.rel > b.rel ? 1 : 0); }
  const ordered = [
    { group: 'cue', files: collected.groups.cue.slice().sort(cueSort) },
    { group: 'graph', files: collected.groups.graph.slice().sort(byRel) },
    { group: 'stringtable', files: collected.groups.stringtable.slice().sort(byRel) },
    { group: 'dataasset', files: collected.groups.dataasset.slice().sort(byRel) }
  ];
  let done = 0;
  for (const g of ordered) {
    for (const f of g.files) {
      done++;
      if (done % 100 === 0 || done === totalFiles) progress('extracting', 'Extraindo as falas… ' + done + ' de ' + totalFiles + ' arquivo(s).', done, totalFiles);
      try {
        let lines;
        if (g.group === 'cue') {
          const ln = extractCueLine(f);
          lines = ln ? [ln] : [];
        } else if (g.group === 'graph') lines = extractGraphLines(f);
        else if (g.group === 'stringtable') lines = extractStringTableLines(f);
        else lines = extractDataAssetLines(f);
        lines.forEach(function (ln) { ln.seq = seq++; ln.group = g.group; allLines.push(ln); });
      } catch (e) {
        if (unreadable.length < 10) unreadable.push({ arquivo: f.rel, erro: e.message || String(e) });
      }
    }
  }

  const rows = mergeLines(allLines);
  if (!rows.length) {
    return { ok: false, kind: 'no-dialogues', step: 'extracting',
      message: 'Os arquivos de diálogo foram encontrados (' + totalFiles + '), mas nenhuma fala foi extraída deles. Os diálogos deste jogo podem estar em outro formato — veja a varredura profunda aqui mesmo, na aba Unreal (cartão 🔍).' };
  }

  const bySource = { cue: 0, graph: 0, stringtable: 0, dataasset: 0 };
  let totalEn = 0, totalFr = 0, uncertainCount = 0;
  rows.forEach(function (r) {
    bySource[r.group] = (bySource[r.group] || 0) + 1;
    if (r.idioma === 'fr') totalFr++; else totalEn++;
    if (r.uncertain) uncertainCount++;
  });
  const deduplicated = allLines.length - rows.length;
  const samples = rows.slice(0, 5).map(function (r) {
    return { key: r.key, source: r.source.slice(0, 120), falante: r.falante, cena: r.cena, idioma: r.idioma };
  });

  progress('csv', 'Montando o CSV de tradução…');
  const csv = translationToCSV(rows);
  // P0: nunca sobrescrever CSV traduzido em silêncio; e a escrita é
  // provada relendo o mtime (arquivo novo de verdade).
  let csvBackup = null;
  let mtimeBefore = null;
  try { mtimeBefore = fs.statSync(csvPath).mtimeMs; } catch (e) { mtimeBefore = null; }
  try {
    csvBackup = backupTranslatedCsv(csvPath);
    fs.writeFileSync(csvPath, csv, 'utf8');
  } catch (e) {
    return { ok: false, kind: 'write-error', step: 'csv',
      message: 'Não consegui escrever o CSV de tradução sem risco de apagar o anterior. Confira o espaço em disco e as permissões da pasta de extrações e tente de novo. (Detalhe técnico no log copiável.)',
      log: String((e && e.stack) || e) };
  }
  let mtimeAfter = null;
  try { mtimeAfter = fs.statSync(csvPath).mtimeMs; } catch (e) { mtimeAfter = null; }
  if (mtimeAfter == null || (mtimeBefore != null && mtimeAfter < mtimeBefore)) {
    return { ok: false, kind: 'write-error', step: 'csv',
      message: 'O CSV de tradução não foi gravado de verdade (o arquivo novo não apareceu). Confira o espaço em disco e tente de novo.' };
  }
  const summary = {
    app: 'Passerelle — Passerelle para Tradutores de Jogos',
    version: VERSION,
    generatedAt: new Date().toISOString(),
    gameFolder: gameFolder,
    gameName: gameName,
    reusedUnpacked: reused,
    total: rows.length,
    totalEn: totalEn,
    totalFr: totalFr,
    bySource: bySource,
    deduplicated: deduplicated,
    uncertainLanguage: uncertainCount,
    files: totalFiles,
    filesBySource: filesBySource,
    skippedAudioFiles: collected.skippedAudio.files,
    skippedAudioDirs: collected.skippedAudio.dirs,
    unreadable: unreadable,
    samples: samples,
    csvBackup: csvBackup
  };
  fs.writeFileSync(jsonPath, JSON.stringify(summary, null, 2), 'utf8');

  return {
    ok: true, csvPath: csvPath, jsonPath: jsonPath,
    bytes: Buffer.byteLength(csv, 'utf8'),
    conclusion: buildConclusion(rows.length, totalEn, totalFr, bySource, deduplicated),
    total: rows.length, totalEn: totalEn, totalFr: totalFr, bySource: bySource,
    deduplicated: deduplicated, uncertainLanguage: uncertainCount,
    files: totalFiles, filesBySource: filesBySource,
    skippedAudioFiles: collected.skippedAudio.files,
    skippedAudioDirs: collected.skippedAudio.dirs,
    unreadable: unreadable, samples: samples, reusedUnpacked: reused,
    csvBackup: csvBackup, warning: csvBackupWarning(csvBackup),
    nextStep: 'Próximo passo: preencha a coluna Translation do CSV (ou guarde o CSV para quem for traduzir) e depois confira o resultado na aba Projeto, cartão 2.'
  };
}

module.exports = {
  VERSION: VERSION,
  TRANSLATION_CSV_COLUMNS: TRANSLATION_CSV_COLUMNS,
  normalizeForDedup: normalizeForDedup,
  readOrderedStrings: readOrderedStrings,
  isPlausibleText: isPlausibleText,
  isLineSegment: isLineSegment,
  stripSpeakerPrefix: stripSpeakerPrefix,
  parseCueFileName: parseCueFileName,
  sceneFromGraphPath: sceneFromGraphPath,
  sceneFromStringTable: sceneFromStringTable,
  sceneFromDataAsset: sceneFromDataAsset,
  detectLanguage: detectLanguage,
  extractCueLine: extractCueLine,
  extractGraphLines: extractGraphLines,
  extractStringTableLines: extractStringTableLines,
  extractDataAssetLines: extractDataAssetLines,
  collectTranslationFiles: collectTranslationFiles,
  mergeLines: mergeLines,
  translationToCSV: translationToCSV,
  runTranslation: runTranslation,
  backupTranslatedCsv: backupTranslatedCsv,
  parseCsvText: parseCsvText
};

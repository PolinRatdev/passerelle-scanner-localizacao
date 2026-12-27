'use strict';
/* Auditoria de línguas alinhadas por chave — Scanner v4.0.3, itens
   D6–D11 do Estudo nº 4 (Dome Keeper, 20/12/2026); v4.0.4, itens
   H7–H12 do Estudo nº 5 (Halls of Torment): máscara como quarto
   estado, fonte dupla gettext, camada semântica por discriminantes
   explícitos, printf alterado, crédito × regime, registro pt por
   paradigma. Contratos D6–D11 preservados — só campos acrescentados.

   O gabarito: o jogo declarava 99% de conclusão para uma língua com
   61% das mensagens idênticas à fonte em inglês e 1% para o próprio
   en_US; os sistemas novos (assignment, reward, gadget...) estavam
   100% em inglês nas línguas parciais, que compartilhavam quase o
   mesmo conjunto de resíduo (Jaccard 0,966); placeholder nomeado era
   traduzido ({cycles} → {ciclos}), trocado ({} → {0}), digitado ({))
   e pipe de ícone apagado/duplicado até em tradução profissional;
   pt_BR × pt_PT divergiam 68% onde ambas traduziram; o mesmo "â€¦"
   na mesma chave em pt_PT e hu_HU denunciava defeito de pipeline; e
   it_IT escondia 318 chaves ausentes atrás de "1,1% idênticas".

   Este módulo é puro (sem Electron, sem rede, sem dependência nova):
   recebe fonte + línguas já alinhadas por chave e taxas declaradas
   opcionais, e devolve tudo medido com a base nomeada em pt-BR.
   Número declarado nunca substitui número medido; ausente, vazia e
   idêntica são três buracos diferentes e nunca se somam sem nome.
   Quem liga isto no scanGame/report é a integração — aqui só a
   medição, reutilizável e testável com fixtures sintéticas. */

const csvlangs = require('./csvlangs');

/* ---------- Utilidades de base declarada ---------- */

/* Código de língua comparável: en_US, en-US e EN-us são o mesmo
   código para confrontar declarado × medido; a forma exibida é a que
   veio na entrada. */
function codeKey(code) {
  return String(code == null ? '' : code).trim().toLowerCase().replace(/_/g, '-');
}

/* Língua-base de um código: pt-BR e pt-PT são irmãs (base "pt"),
   es-419 e es-ES idem, zh-Hans e zh-Hant idem. Código sem região
   ("pt") tem base "pt" e também entra no par com a variante. */
function baseOfCode(code) {
  return codeKey(code).split('-')[0] || '';
}

/* Percentual com 1 casa; denominador zero devolve null (não 0% nem
   100% inventados). */
function pct(part, total) {
  if (!total) return null;
  return Math.round((part / total) * 1000) / 10;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

/* Sistema de uma chave: prefixo antes do primeiro '.', '/' ou '_'
   (o que vier primeiro). "assignment.reward.title" → "assignment";
   "level/tutorial_1" → "level"; "menu_start" → "menu". Chave sem
   separador é o próprio sistema. Limite declarado: o '_' corta
   cedo — chave "options_video_mode" vira sistema "options", que é
   a leitura certa no padrão Godot, mas quem usa '_' dentro do nome
   do sistema vê o sistema truncado no relatório. */
function systemOfKey(key) {
  const s = String(key == null ? '' : key);
  const m = s.match(/^[^./_]+/);
  return m ? m[0] : s;
}

/* Jaccard entre dois conjuntos (Set ou array): interseção/união.
   Ambos vazios = 1 por convenção declarada (conjuntos iguais);
   um vazio e outro não = 0. A estratigrafia só lista pares com
   resíduo não-vazio dos dois lados, então o caso vazio não infla
   o relatório. */
function jaccard(setA, setB) {
  const a = setA instanceof Set ? setA : new Set(setA || []);
  const b = setB instanceof Set ? setB : new Set(setB || []);
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 1 : inter / union;
}

/* Taxa declarada normalizada para percentual 0–100.
   Regra declarada (o caso-limite manda): valor estritamente entre
   0 e 1 é fração (0,99 → 99%); valor ≥ 1 é percentual (99 → 99%,
   e 1 → 1%, porque o en_US do gabarito declarava 1% — ler esse 1
   como fração 100% esconderia exatamente o defeito D6). Quem tem
   fração 1,0 querendo dizer 100% deve passar 100. String com ou
   sem '%' é aceita; lixo vira null (não confrontável). */
function normalizeDeclaredRate(value) {
  if (value == null) return null;
  let n = value;
  if (typeof n === 'string') n = parseFloat(n.replace('%', '').replace(',', '.').trim());
  if (typeof n !== 'number' || !isFinite(n)) return null;
  if (n > 0 && n < 1) return round1(n * 100);
  return round1(n);
}

/* ---------- D8: placeholders como código ---------- */

/* Extração detalhada de placeholders, na ordem em que aparecem.
   Padrões: {nome} {0} {} {.percent} {0:N0} (chaves), %s %d %.2f
   %1$s (printf; %% é porcentagem escapada, não placeholder),
   [tag] (colchete sem espaço — "[ver nota]" é texto, não tag),
   <b> </color> <br/> (HTML-like), \C[1] (RPG Maker, antes do
   colchete genérico para não partir em dois) e o pipe de ícone.
   Pipe só é token quando cercado de espaços (ou na ponta com
   espaço do outro lado): "adicione | ao forno" tem pipe-ícone;
   "a|b" e "sim|não" são texto comum e não geram token — sem isso
   todo separador legítimo viraria falso positivo.
   Fragmento quebrado ({), {(, {], {nome sem fechar, } solto,
   { } com espaço) entra como kind 'fragmento': é o placeholder
   digitado errado, e precisa ser visto para ser classificado. */
/* H10: a vírgula entra no padrão printf de propósito — "%0,2f" é
   especificação alterada (separador decimal localizado dentro do
   formato), e precisa ser token para ser classificado como
   printf-alterado em vez de sumir como placeholder apagado. */
const TOKEN_RE = /\\[A-Za-z]\[\d+\]|\{[^{}]*\}|%(?:\d+\$)?[-+0-9.,]*[sdifxceEfFgGouxXaA]|\[[A-Za-z][\w:./-]*\]|\[\d+\]|<\/?[A-Za-z][^<>]*>|\{[)\]}]|\{[A-Za-z0-9_.:-]*$|\}/g;

function classifyBraceToken(token) {
  const inner = token.slice(1, -1);
  if (inner === '') return { kind: 'vazio', name: '' };
  if (/^\s+$/.test(inner)) return { kind: 'fragmento', name: inner };
  if (/^\.[A-Za-z][\w-]*$/.test(inner)) return { kind: 'percentual', name: inner };
  if (/^\d+$/.test(inner)) return { kind: 'posicional', name: inner };
  if (/^\d+[:.,]/.test(inner)) return { kind: 'posicional', name: inner };
  if (/^[A-Za-z_][\w.-]*$/.test(inner)) return { kind: 'nomeado', name: inner };
  return { kind: 'fragmento', name: inner };
}

function extractPlaceholdersDetailed(text) {
  const s = String(text == null ? '' : text).replace(/%%/g, '');
  const out = [];
  let m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(s)) !== null) {
    const token = m[0];
    if (token.charAt(0) === '{' && token.length >= 2 && token.charAt(token.length - 1) === '}') {
      const c = classifyBraceToken(token);
      out.push({ token: token, kind: c.kind, name: c.name });
    } else if (token.charAt(0) === '{' || token === '}') {
      out.push({ token: token, kind: 'fragmento', name: token });
    } else if (token.charAt(0) === '%') {
      out.push({ token: token, kind: 'printf', name: token });
    } else if (token.charAt(0) === '<') {
      out.push({ token: token, kind: 'tag-html', name: token });
    } else if (token.charAt(0) === '\\') {
      out.push({ token: token, kind: 'codigo', name: token });
    } else {
      out.push({ token: token, kind: 'tag-colchete', name: token.slice(1, -1) });
    }
  }
  /* Pipe de ícone: cercado de espaços, ou na ponta com espaço do
     outro lado ("| começar", "terminar |"). */
  const pipeRe = /(?:^|\s)\|(?=\s|$)/g;
  while ((m = pipeRe.exec(s)) !== null) {
    out.push({ token: '|', kind: 'pipe-icone', name: '|' });
  }
  return out;
}

function multisetDiff(sourceTokens, translationTokens) {
  const count = new Map();
  for (const t of sourceTokens) count.set(t.token, (count.get(t.token) || 0) + 1);
  for (const t of translationTokens) count.set(t.token, (count.get(t.token) || 0) - 1);
  const byToken = new Map();
  for (const t of sourceTokens.concat(translationTokens)) {
    if (!byToken.has(t.token)) byToken.set(t.token, t);
  }
  const missing = [];
  const extra = [];
  for (const [token, n] of count) {
    for (let i = 0; i < n; i++) missing.push(byToken.get(token));
    for (let i = 0; i < -n; i++) extra.push(byToken.get(token));
  }
  return { missing: missing, extra: extra };
}

const PLACEHOLDER_KINDS = ['apagado', 'renomeado', 'trocado', 'digitado',
  'pipe-apagado', 'pipe-duplicado', 'divergente', 'printf-alterado'];

/* Classifica a divergência de placeholders entre fonte e tradução.
   Devolve array de {kind, missing, extra, detail} — vazio quando o
   conjunto é o mesmo (preservado ou reordenado: ordem não importa,
   multiconjunto sim; placeholder repetido conta repetido).
   Uma chave pode gerar mais de uma entrada (ex.: renomeado + pipe
   apagado), cada uma com o seu missing/extra.
     renomeado: faltou {x} nomeado e sobrou {y} nomeado diferente
       ({cycles} → {ciclos}: o jogo procura {cycles}, o número some);
     trocado: {} ↔ {0}, {0} ↔ {1}, {.percent} ↔ {} — os dois lados
       são placeholder de chave sem nome, mas de forma diferente;
     digitado: sobrou fragmento quebrado ({), {nome sem fechar...),
       consumindo o placeholder que faltou, se houver;
     apagado: faltou sem sobra correspondente;
     divergente: sobrou placeholder sem falta correspondente
       (inventado na tradução);
     pipe-apagado / pipe-duplicado: contagem de pipe de ícone;
     printf-alterado (H10): especificação printf mudou por dentro —
       "%0,2f" (vírgula decimal localizada), "%%" → "%" (escape
       perdido), "%0.1f" → "%.1f" (flag/largura/precisão mexida),
       "%d" → "%s". Formato não se localiza por dentro: atravessa
       idêntico. Preservado/reordenado (mesmo multiconjunto) e a
       troca só-posicional "%s" ↔ "%1$s" (reordenar com posição é
       técnica legítima) NÃO geram falso positivo.
   Pipe: só entra na conta se a FONTE tem pipe de ícone (cercado de
   espaços). Nesse contexto, todo '|' da tradução conta (inclusive
   '||' grudado, que é a duplicação típica); fonte sem pipe de
   ícone ignora pipes da tradução — separador legítimo não é erro. */
function classifyPlaceholderDivergence(source, translation) {
  const src = String(source == null ? '' : source);
  const dst = String(translation == null ? '' : translation);
  const srcTokens = extractPlaceholdersDetailed(src).filter(function (t) {
    return t.kind !== 'pipe-icone' && t.kind !== 'fragmento';
  });
  const dstTokens = extractPlaceholdersDetailed(dst).filter(function (t) {
    return t.kind !== 'pipe-icone';
  });
  const diff = multisetDiff(srcTokens, dstTokens);
  let missing = diff.missing.slice();
  let extra = diff.extra.slice();
  const issues = [];

  /* Digitado primeiro: fragmento na tradução consome uma falta. */
  const fragments = extra.filter(function (t) { return t.kind === 'fragmento'; });
  if (fragments.length > 0) {
    extra = extra.filter(function (t) { return t.kind !== 'fragmento'; });
    const consumed = missing.splice(0, fragments.length);
    issues.push({
      kind: 'digitado',
      missing: consumed.map(function (t) { return t.token; }),
      extra: fragments.map(function (t) { return t.token; }),
      detail: 'fragmento de placeholder quebrado na tradução: ' +
        fragments.map(function (t) { return t.token; }).join(' ')
    });
  }

  function pairUp(missingPred, extraPred, kind, detailFn) {
    const pairedMissing = [];
    const pairedExtra = [];
    const restExtra = [];
    const candidates = extra.filter(extraPred);
    const others = extra.filter(function (t) { return !extraPred(t); });
    const restMissing = [];
    for (const miss of missing) {
      if (missingPred(miss) && candidates.length > 0) {
        pairedMissing.push(miss);
        pairedExtra.push(candidates.shift());
      } else {
        restMissing.push(miss);
      }
    }
    if (pairedMissing.length > 0) {
      issues.push({
        kind: kind,
        missing: pairedMissing.map(function (t) { return t.token; }),
        extra: pairedExtra.map(function (t) { return t.token; }),
        detail: detailFn(pairedMissing, pairedExtra)
      });
    }
    missing = restMissing;
    extra = others.concat(candidates).concat(restExtra);
  }

  const isUnnamedBrace = function (t) {
    return t.kind === 'vazio' || t.kind === 'posicional' || t.kind === 'percentual';
  };
  const isNamed = function (t) {
    return t.kind === 'nomeado' || t.kind === 'tag-colchete';
  };

  /* H10 printf: primeiro a equivalência só-posicional (%s ↔ %1$s)
     consome os dois lados sem issue; depois falta printf × sobra
     printf é especificação alterada (não apagado+divergente). */
  const isPrintf = function (t) { return t.kind === 'printf'; };
  const stripPositional = function (token) { return token.replace(/^%(\d+)\$/, '%'); };
  for (let i = missing.length - 1; i >= 0; i--) {
    if (!isPrintf(missing[i])) continue;
    const j = extra.findIndex(function (t) {
      return isPrintf(t) && stripPositional(t.token) === stripPositional(missing[i].token);
    });
    if (j >= 0) { missing.splice(i, 1); extra.splice(j, 1); }
  }
  pairUp(isPrintf, isPrintf, 'printf-alterado', function (miss, ext) {
    return 'especificação printf alterada: ' +
      miss.map(function (t) { return t.token; }).join(' ') + ' → ' +
      ext.map(function (t) { return t.token; }).join(' ') +
      ' (formato atravessa idêntico, não se localiza por dentro)';
  });
  /* Sobra printf com vírgula sem falta correspondente: a própria
     forma "%0,2f" já é a alteração, mesmo sem printf na fonte. */
  const commaPrintf = extra.filter(function (t) {
    return isPrintf(t) && t.token.indexOf(',') >= 0;
  });
  if (commaPrintf.length > 0) {
    extra = extra.filter(function (t) { return commaPrintf.indexOf(t) < 0; });
    issues.push({
      kind: 'printf-alterado',
      missing: [],
      extra: commaPrintf.map(function (t) { return t.token; }),
      detail: 'especificação printf alterada: ' +
        commaPrintf.map(function (t) { return t.token; }).join(' ') +
        ' (vírgula decimal dentro do formato)'
    });
  }
  /* H10 "%%" → "%": escape de porcentagem perdido. Só nesta direção
     e só quando a fonte tinha "%%": "%" solto legítimo em texto sem
     "%%" na fonte não flaga. Se a sobra virou spec acidental
     ("100%%" → "100%f"), a spec sobrando é consumida aqui. */
  const srcEscaped = (src.match(/%%/g) || []).length;
  const dstEscaped = (dst.match(/%%/g) || []).length;
  if (srcEscaped > dstEscaped) {
    const lost = srcEscaped - dstEscaped;
    const dstBare = (dst.replace(/%%/g, '').match(/%/g) || []).length;
    const extraPrintf = extra.filter(isPrintf);
    if (true) { /* %% sumido de vez também é escape perdido */
      const consumed = extraPrintf.slice(0, lost);
      extra = extra.filter(function (t) { return consumed.indexOf(t) < 0; });
      issues.push({
        kind: 'printf-alterado',
        missing: Array(lost).fill('%%'),
        extra: consumed.length > 0
          ? consumed.map(function (t) { return t.token; })
          : Array(Math.min(lost, dstBare)).fill('%'),
        detail: 'especificação printf alterada: %% → % ' +
          '(escape de porcentagem perdido na tradução)'
      });
    }
  }

  pairUp(isUnnamedBrace, isUnnamedBrace, 'trocado', function (miss, ext) {
    return 'placeholder trocado de forma: ' +
      miss.map(function (t) { return t.token; }).join(' ') + ' → ' +
      ext.map(function (t) { return t.token; }).join(' ');
  });
  pairUp(isNamed, isNamed, 'renomeado', function (miss, ext) {
    return 'placeholder renomeado/traduzido: ' +
      miss.map(function (t) { return t.token; }).join(' ') + ' → ' +
      ext.map(function (t) { return t.token; }).join(' ') +
      ' (o jogo procura o nome da fonte)';
  });

  if (missing.length > 0) {
    issues.push({
      kind: 'apagado',
      missing: missing.map(function (t) { return t.token; }),
      extra: [],
      detail: 'placeholder apagado na tradução: ' +
        missing.map(function (t) { return t.token; }).join(' ')
    });
  }
  if (extra.length > 0) {
    issues.push({
      kind: 'divergente',
      missing: [],
      extra: extra.map(function (t) { return t.token; }),
      detail: 'placeholder sem correspondente na fonte: ' +
        extra.map(function (t) { return t.token; }).join(' ')
    });
  }

  /* Pipe de ícone, só com pipe de ícone na fonte. */
  const srcPipes = extractPlaceholdersDetailed(src).filter(function (t) {
    return t.kind === 'pipe-icone';
  }).length;
  if (srcPipes > 0) {
    const dstPipes = (dst.match(/\|/g) || []).length;
    if (dstPipes < srcPipes) {
      issues.push({
        kind: 'pipe-apagado',
        missing: Array(srcPipes - dstPipes).fill('|'),
        extra: [],
        detail: 'pipe de ícone apagado: fonte tem ' + srcPipes +
          ', tradução tem ' + dstPipes
      });
    } else if (dstPipes > srcPipes) {
      issues.push({
        kind: 'pipe-duplicado',
        missing: [],
        extra: Array(dstPipes - srcPipes).fill('|'),
        detail: 'pipe de ícone duplicado: fonte tem ' + srcPipes +
          ', tradução tem ' + dstPipes
      });
    }
  }
  return issues;
}

/* ---------- D10: mojibake ---------- */

/* Artefato de codificação: texto UTF-8 lido como cp1252/latin1.
   Padrões, do mais específico ao genérico:
     â€¦ / â€… — reticências e aspas/travessões quebrados;
     Ã + símbolo suspeito (Ã© Ã£ Ã§ Ã¡ Ã³ Ãª Ã´ Ãµ Ã± Ã¼ Ã‰ Ã‡...) —
       é a forma de todo acento latino quebrado;
     Ã + maiúscula fora dos ditongos legítimos ÃO/ÃE/ÃS (SÃO, MÃE,
       IRMÃS são português são e NÃO flagam; Ã seguido de outra
       maiúscula é suspeito e vai com amostra para revisão humana);
     Â + ©®°± ou espaço inquebrável (Â©, Â°);
     U+FFFD, o caractere de substituição.
   Português legítimo (ã ç é á õ minúsculos, ÃO/ÃE/ÃS maiúsculos)
   não flaga. Devolve os padrões encontrados, únicos, na ordem. */
const MOJIBAKE_RES = [
  { re: /â€¦/g, label: function () { return 'â€¦'; } },
  { re: /â€./g, label: function (m) { return m; } },
  { re: /Ã[¡¢£¤¥¦§¨©ª«¬®¯°±²³´µ¶·¸¹º»¼½¾¿€‚ƒ„…†‡ˆ‰Š‹ŒŽ''""•–—˜™š›œžŸ]/g, label: function (m) { return m; } },
  { re: /Ã(?![OES])[A-ZÀ-Þ]/g, label: function (m) { return m; } },
  { re: /Â[©®°± ]/g, label: function (m) { return m; } },
  { re: /�/g, label: function () { return 'U+FFFD'; } }
];

function detectMojibake(text) {
  const s = String(text == null ? '' : text);
  const found = [];
  for (const { re, label } of MOJIBAKE_RES) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(s)) !== null) {
      const pattern = label(m[0]);
      if (found.indexOf(pattern) < 0) found.push(pattern);
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  /* â€¦ já cobre o â€ da mesma ocorrência: não duplicar. */
  return found.filter(function (p) {
    return !(p.indexOf('â€') === 0 && p !== 'â€¦' && found.indexOf('â€¦') >= 0 &&
      p.charAt(2) === '¦');
  });
}

function mojibakeSample(text) {
  const s = String(text == null ? '' : text);
  let best = -1;
  for (const { re } of MOJIBAKE_RES) {
    re.lastIndex = 0;
    const m = re.exec(s);
    if (m && (best < 0 || m.index < best)) best = m.index;
  }
  if (best < 0) return s.slice(0, 40);
  const start = Math.max(0, best - 18);
  const end = Math.min(s.length, best + 22);
  return (start > 0 ? '…' : '') + s.slice(start, end) + (end < s.length ? '…' : '');
}

/* ---------- D9: variantes irmãs ---------- */

/* Normalização só-caixa/pontuação: minúsculas, sem pontuação nem
   símbolo, espaços colapsados. Acento FICA (é divergência lexical/
   ortográfica, não caixa). */
function normalizeCasePunctuation(text) {
  return String(text == null ? '' : text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ---------- H7: máscara / pseudo-localização ---------- */

/* Código que a máscara preserva: placeholder {…}/%printf/%%,
   BBCode [b] [color=#fff] [/color], tag <…>, código \C[1].
   "[ver nota]" (espaço dentro) NÃO é BBCode e não sai da conta. */
const MASK_CODE_RE = /\\[A-Za-z]\[\d+\]|\{[^{}]*\}|%%|%(?:\d+\$)?[-+0-9.,]*[sdifxceEfFgGouxXaA]|\[\/?[A-Za-z][\w-]*(?:=[^\]]*)?\]|<\/?[A-Za-z][^<>]*>/g;
const MASK_CHARS_RE = /[#*▓░█▒@]/g;

/* Quarto estado (H7): a tradução é máscara de pseudo-localização —
   sem letras fora de código, resto é #/símbolo de máscara — e não
   tradução. Conservador por construção, sem falso positivo:
     - vazia/idêntica à fonte não é máscara (são os outros estados);
     - fonte com menos de 4 letras (texto curto, número/formato
       "100%", nome curto "OK"/"HUD") nunca gera máscara;
     - tradução com qualquer letra fora de código não é máscara
       (nome próprio atravessa com letras: não flaga);
     - número/formato/pontuação sem símbolo de máscara ("1.000",
       "+5", "—", "{0}%") não é máscara: exige ≥3 símbolos de
       máscara (# * ▓ ░ █ ▒ @) ou corrida de ≥5 X/x, e eles são
       pelo menos metade do resto não-espaço fora de código.
   Devolve {masked, reason, maskSymbols, lettersOutsideCode}. */
function isMaskedTranslation(source, translation) {
  const src = String(source == null ? '' : source);
  const dst = String(translation == null ? '' : translation);
  const no = function (reason, extra) {
    return Object.assign(
      { masked: false, reason: reason, maskSymbols: 0, lettersOutsideCode: 0 },
      extra || {});
  };
  if (dst.trim() === '') return no('vazia');
  if (dst.trim() === src.trim()) return no('idêntica à fonte');
  const srcLetters = (src.replace(MASK_CODE_RE, ' ').match(/\p{L}/gu) || []).length;
  if (srcLetters < 4) return no('fonte curta ou sem letras (número/formato/nome curto)');
  const rest = dst.replace(MASK_CODE_RE, ' ');
  const letters = (rest.match(/\p{L}/gu) || []).length;
  const xRun = (rest.match(/[Xx]/g) || []).length;
  const otherLetters = letters - xRun;
  if (otherLetters > 0) {
    return no('há letras fora de código', { lettersOutsideCode: letters });
  }
  const maskSymbols = (rest.match(MASK_CHARS_RE) || []).length;
  const xMask = xRun >= 5 ? xRun : 0;
  if (letters > 0 && xMask === 0) {
    return no('texto curto com letras (nome/sigla)', { lettersOutsideCode: letters });
  }
  const symbols = maskSymbols + xMask;
  const nonSpace = rest.replace(/\s/g, '').length;
  if (symbols < 3) {
    return no('sem símbolos de máscara suficientes (número/formato/pontuação)',
      { maskSymbols: symbols });
  }
  if (nonSpace > 0 && symbols / nonSpace < 0.5) {
    return no('símbolos de máscara são minoria do resto', { maskSymbols: symbols });
  }
  return {
    masked: true,
    reason: 'sem letras fora de código; resto é máscara (#/símbolos) ' +
      'com placeholder/BBCode/tags preservados',
    maskSymbols: symbols,
    lettersOutsideCode: 0
  };
}

/* ---------- Auditoria principal (D6 + D7 + D11, com D8–D10) ---------- */

/* Entrada:
     source: {code, messages: {chave: texto}}
     languages: [{code, messages: {chave: texto}}]
     declaredRates?: {code: número} — percentual 0–100 ou fração
       0–1 (normalização declarada em normalizeDeclaredRate);
       código casa sem importar '_' × '-' nem caixa.
     sampleLimit?: teto das listas de chaves/amostras devolvidas
       (residueKeys, absentKeys, placeholders, mojibake); as
       contagens nunca são cortadas. Sem sampleLimit, listas
       inteiras.
   Semântica por chave da fonte (a base é sempre totalKeys):
     ausente  = chave da fonte sem mensagem na língua (nem null);
     vazia    = mensagem presente mas vazia ou só espaços;
     idêntica = igual à fonte após trim das pontas dos dois lados
       (espaço de ponta não é tradução nem resíduo novo);
     mascarada (H7) = presente, diferente da fonte, mas máscara de
       pseudo-localização (isMaskedTranslation) — quarto estado;
     traduzida = presente, não vazia, não mascarada, diferente.
   present = vazia + idêntica + mascarada + traduzida; absent +
   present = totalKeys. realCoveragePct = (present − vazia −
   mascarada)/totalKeys: cobertura que o jogador lê (idêntica por
   escolha conta; máscara registrada não).
   measuredCompletionPct = traduzidas/totalKeys — o
   número que o jogador sente. A fonte mede 100% por definição,
   mesmo declarada a 1%. Divergência = |declarado − medido| em
   pontos percentuais; > 5 sinaliza. Declarado sem texto acessível
   (língua fora da entrada) é "não confrontável": measuredPct null,
   nunca aceito como medido.
   Placeholders e mojibake são varridos nas línguas (não na fonte),
   só em mensagem presente e não vazia — ausente/vazia já contam
   no D11 e não inundam a lista de placeholder apagado. */
function auditLanguages(input) {
  const opts = input || {};
  const source = opts.source || {};
  const sourceMessages = source.messages || null;
  if (!sourceMessages || typeof sourceMessages !== 'object') {
    return { ok: false, message: 'fonte sem mensagens: esperado source {code, messages}' };
  }
  const languages = Array.isArray(opts.languages) ? opts.languages : [];
  const declaredRates = opts.declaredRates || {};
  const sampleLimit = (typeof opts.sampleLimit === 'number' && opts.sampleLimit >= 0)
    ? Math.floor(opts.sampleLimit) : null;

  const keys = Object.keys(sourceMessages);
  const totalKeys = keys.length;
  const sourceCode = source.code || 'fonte';

  const declaredByKey = new Map();
  for (const code of Object.keys(declaredRates)) {
    declaredByKey.set(codeKey(code), {
      code: code,
      declaredPct: normalizeDeclaredRate(declaredRates[code])
    });
  }

  const systemsTotal = new Map();
  for (const key of keys) {
    const sys = systemOfKey(key);
    systemsTotal.set(sys, (systemsTotal.get(sys) || 0) + 1);
  }

  const perLanguage = [];
  const residueSets = new Map(); /* code → Set de chaves idênticas */
  const placeholders = [];
  const placeholderCounts = {};
  for (const kind of PLACEHOLDER_KINDS) placeholderCounts[kind] = 0;
  const mojibake = [];
  const mojibakeCodesByKey = new Map();
  let listsTruncated = false;

  function limitList(list) {
    if (sampleLimit == null || list.length <= sampleLimit) return list;
    listsTruncated = true;
    return list.slice(0, sampleLimit);
  }

  for (const lang of languages) {
    const code = lang.code || '(sem código)';
    const messages = lang.messages || {};
    let absent = 0, empty = 0, identical = 0, translated = 0, masked = 0;
    const residueKeys = [];
    const absentKeys = [];
    const maskedKeys = [];
    const bySystem = {};
    for (const [sys, total] of systemsTotal) {
      bySystem[sys] = { total: total, absent: 0, empty: 0, identical: 0, masked: 0, translated: 0 };
    }

    for (const key of keys) {
      const sys = bySystem[systemOfKey(key)];
      const has = Object.prototype.hasOwnProperty.call(messages, key) &&
        messages[key] != null;
      if (!has) {
        absent++; sys.absent++; absentKeys.push(key);
        continue;
      }
      const text = String(messages[key]);
      if (text.trim() === '') {
        empty++; sys.empty++;
        continue;
      }
      const sourceText = String(sourceMessages[key] == null ? '' : sourceMessages[key]);
      if (text.trim() === sourceText.trim()) {
        identical++; sys.identical++; residueKeys.push(key);
      } else if (isMaskedTranslation(sourceText, text).masked) {
        /* H7: máscara sai da cobertura real — presente não é traduzida. */
        masked++; sys.masked++; maskedKeys.push(key);
      } else {
        translated++; sys.translated++;
      }

      /* D8: placeholder é código, em toda mensagem com texto. */
      for (const issue of classifyPlaceholderDivergence(sourceText, text)) {
        placeholderCounts[issue.kind]++;
        placeholders.push({
          code: code, key: key, kind: issue.kind, base: sourceCode,
          missing: issue.missing, extra: issue.extra, detail: issue.detail
        });
      }
      /* D10: mojibake por língua/chave, com amostra p/ revisão. */
      for (const pattern of detectMojibake(text)) {
        mojibake.push({
          code: code, key: key, pattern: pattern, sample: mojibakeSample(text)
        });
        if (!mojibakeCodesByKey.has(key)) mojibakeCodesByKey.set(key, new Set());
        mojibakeCodesByKey.get(key).add(code);
      }
    }

    residueSets.set(code, new Set(residueKeys));
    const measuredCompletionPct = pct(translated, totalKeys);
    const declared = declaredByKey.get(codeKey(code));
    const declaredPct = declared ? declared.declaredPct : null;
    const divergencePp = (declaredPct != null && measuredCompletionPct != null)
      ? round1(Math.abs(declaredPct - measuredCompletionPct)) : null;

    perLanguage.push({
      code: code,
      present: totalKeys - absent,
      absent: absent,
      empty: empty,
      identical: identical,
      masked: masked,
      translated: translated,
      measuredCompletionPct: measuredCompletionPct,
      realCoveragePct: pct(identical + translated, totalKeys),
      identicalPct: pct(identical, totalKeys),
      absentPct: pct(absent, totalKeys),
      emptyPct: pct(empty, totalKeys),
      maskedPct: pct(masked, totalKeys),
      declaredPct: declaredPct,
      divergencePp: divergencePp,
      divergent: divergencePp != null && divergencePp > 5,
      bySystem: bySystem,
      residueKeys: limitList(residueKeys),
      absentKeys: limitList(absentKeys),
      maskedKeys: limitList(maskedKeys)
    });
  }

  /* D6: declarado × medido, só línguas com declarado; a fonte entra
     se declarada (medida 100% por definição — en_US a 1% diverge);
     declarado sem texto na entrada é não confrontável. */
  const completion = [];
  const measuredByKey = new Map();
  measuredByKey.set(codeKey(sourceCode), { code: sourceCode, measuredPct: 100, isSource: true });
  for (const entry of perLanguage) {
    if (!measuredByKey.has(codeKey(entry.code))) {
      measuredByKey.set(codeKey(entry.code), {
        code: entry.code, measuredPct: entry.measuredCompletionPct, isSource: false
      });
    }
  }
  for (const [key, declared] of declaredByKey) {
    const measured = measuredByKey.get(key);
    if (!measured || declared.declaredPct == null) {
      completion.push({
        code: declared.code,
        declaredPct: declared.declaredPct,
        measuredPct: null,
        divergencePp: null,
        divergent: false,
        note: declared.declaredPct == null
          ? 'taxa declarada ilegível: não confrontável, não aceita como medida'
          : 'declarado sem texto acessível nesta auditoria: não confrontável, não aceito como medido'
      });
      continue;
    }
    const divergencePp = measured.measuredPct == null
      ? null : round1(Math.abs(declared.declaredPct - measured.measuredPct));
    completion.push({
      code: measured.code,
      declaredPct: declared.declaredPct,
      measuredPct: measured.measuredPct,
      divergencePp: divergencePp,
      divergent: divergencePp != null && divergencePp > 5,
      note: measured.isSource
        ? 'fonte: medida 100% por definição, mesmo declarada diferente'
        : 'medido = traduzidas/total de chaves da fonte (' + totalKeys + ')'
    });
  }

  /* D7: estratigrafia — sistema inteiro idêntico/ausente por língua
     e sobreposição (Jaccard) entre conjuntos de resíduo. Pares só
     com resíduo não-vazio dos dois lados, ordenados desc, teto de
     50 pares (o relatório nomeia a camada, não despeja a matriz). */
  const stratSystems = [];
  for (const [sys, total] of systemsTotal) {
    const fullyIdenticalIn = [];
    const fullyAbsentIn = [];
    const fullyMaskedIn = [];
    for (const entry of perLanguage) {
      const s = entry.bySystem[sys];
      if (s && total > 0 && s.identical === total) fullyIdenticalIn.push(entry.code);
      if (s && total > 0 && s.absent === total) fullyAbsentIn.push(entry.code);
      if (s && total > 0 && s.masked === total) fullyMaskedIn.push(entry.code);
    }
    stratSystems.push({
      system: sys, total: total,
      fullyIdenticalIn: fullyIdenticalIn, fullyAbsentIn: fullyAbsentIn,
      fullyMaskedIn: fullyMaskedIn
    });
  }
  stratSystems.sort(function (a, b) {
    return b.total - a.total || (a.system < b.system ? -1 : 1);
  });

  const jaccardPairs = [];
  const residueCodes = Array.from(residueSets.keys()).filter(function (code) {
    return residueSets.get(code).size > 0;
  });
  for (let i = 0; i < residueCodes.length; i++) {
    for (let j = i + 1; j < residueCodes.length; j++) {
      const a = residueCodes[i], b = residueCodes[j];
      const setA = residueSets.get(a), setB = residueSets.get(b);
      let inter = 0;
      for (const k of setA) if (setB.has(k)) inter++;
      jaccardPairs.push({
        a: a, b: b,
        jaccard: Math.round(jaccard(setA, setB) * 10000) / 10000,
        intersection: inter,
        union: setA.size + setB.size - inter
      });
    }
  }
  jaccardPairs.sort(function (x, y) {
    return y.jaccard - x.jaccard || (x.a + x.b < y.a + y.b ? -1 : 1);
  });
  const jaccardCapped = jaccardPairs.slice(0, 50);

  /* D9: irmãs de mesma língua-base, só onde AMBAS traduziram
     (presentes, não vazias, diferentes da fonte) — senão o resíduo
     infla a divergência. Idêntica exata (trim das pontas) × só
     caixa/pontuação × divergência lexical. A fonte não entra como
     irmã: ela não "traduziu" nada. */
  const siblings = [];
  for (let i = 0; i < languages.length; i++) {
    for (let j = i + 1; j < languages.length; j++) {
      const langA = languages[i], langB = languages[j];
      if (!baseOfCode(langA.code) || baseOfCode(langA.code) !== baseOfCode(langB.code)) continue;
      let base = 0, same = 0, casePunct = 0, lexical = 0;
      for (const key of keys) {
        const sourceText = String(sourceMessages[key] == null ? '' : sourceMessages[key]).trim();
        const a = langA.messages && langA.messages[key] != null ? String(langA.messages[key]) : null;
        const b = langB.messages && langB.messages[key] != null ? String(langB.messages[key]) : null;
        const aTranslated = a != null && a.trim() !== '' && a.trim() !== sourceText &&
          !isMaskedTranslation(sourceText, a).masked;
        const bTranslated = b != null && b.trim() !== '' && b.trim() !== sourceText &&
          !isMaskedTranslation(sourceText, b).masked;
        if (!aTranslated || !bTranslated) continue;
        base++;
        if (a.trim() === b.trim()) same++;
        else if (normalizeCasePunctuation(a) === normalizeCasePunctuation(b)) casePunct++;
        else lexical++;
      }
      siblings.push({
        a: langA.code, b: langB.code,
        baseBothTranslated: base,
        identical: same,
        casePunctuationOnly: casePunct,
        lexicalDivergent: lexical,
        identicalPct: pct(same, base),
        casePunctuationPct: pct(casePunct, base),
        lexicalPct: pct(lexical, base)
      });
    }
  }

  /* D10 cruzado: mesma chave quebrada em ≥2 línguas é defeito de
     pipeline (sincronização), não de tradutor. */
  const mojibakeByKey = [];
  for (const [key, codes] of mojibakeCodesByKey) {
    if (codes.size >= 2) {
      mojibakeByKey.push({ key: key, codes: Array.from(codes), pipelineSuspect: true });
    }
  }
  mojibakeByKey.sort(function (x, y) { return x.key < y.key ? -1 : 1; });

  const notes = [
    'base de todas as percentagens por língua: totalKeys=' + totalKeys +
      ' chaves da fonte (' + sourceCode + '); medido = traduzidas/totalKeys',
    'ausente (sem mensagem) ≠ vazia (presente vazia/espaços) ≠ idêntica ' +
      '(igual à fonte após trim das pontas); traduzida = presente, não vazia, diferente da fonte',
    'sistema da chave = prefixo antes do primeiro ".", "/" ou "_" (o "_" corta cedo: ver systemOfKey)',
    'taxa declarada: valor entre 0 e 1 (exclusivo) é fração ×100; ≥1 é percentual ' +
      '(1 = 1%, o caso en_US do gabarito; fração 100% deve vir como 100); divergência >5 p.p. sinaliza',
    'placeholder: conjunto exato por string, ordem livre; pipe só é token de ícone ' +
      'com pipe cercado de espaços na fonte (pipe comum sem pipe na fonte não gera falso positivo)',
    'irmãs: mesma língua-base, contadas só onde ambas traduziram; acento conta como divergência lexical, não caixa',
    'mojibake: amostras para revisão humana; português legítimo (ã ç é, ÃO/ÃE/ÃS) não flaga; ' +
      'fonte não é varrida, só as línguas',
    'idêntica à fonte pode ser escolha legítima (OK, HUD, nome próprio): a auditoria mede, ' +
      'quem julga resíduo × escolha é a revisão',
    'mascarada (H7) é quarto estado: sem letras fora de código e resto em #/símbolos; ' +
      'sai de traduzidas e da cobertura real (realCoveragePct = idênticas+traduzidas/totalKeys); ' +
      'fonte curta/número/formato/nome curto nunca vira máscara',
    'printf-alterado (H10): especificação printf mexida por dentro (%0,2f, %%→%, %0.1f→%.1f) ' +
      'é classe própria; preservado/reordenado e troca só-posicional (%s↔%1$s) não flagam'
  ];
  if (jaccardPairs.length > jaccardCapped.length) {
    notes.push('jaccard: ' + jaccardPairs.length + ' pares com resíduo, listados os ' +
      jaccardCapped.length + ' maiores');
  }
  const limitedPlaceholders = limitList(placeholders);
  const limitedMojibake = limitList(mojibake);
  if (listsTruncated) {
    notes.push('listas de chaves/amostras cortadas em sampleLimit=' + sampleLimit +
      ' por lista; contagens inteiras, sem corte');
  }

  const result = {
    ok: true,
    sourceCode: sourceCode,
    totalKeys: totalKeys,
    perLanguage: perLanguage,
    completion: completion,
    stratigraphy: { systems: stratSystems, jaccard: jaccardCapped },
    placeholders: limitedPlaceholders,
    placeholderCounts: placeholderCounts,
    siblings: siblings,
    mojibake: limitedMojibake,
    mojibakeByKey: mojibakeByKey,
    /* H12: registro pt por paradigma, só línguas de base pt. */
    portugueseRegister: auditPortugueseRegister({
      languages: languages, sampleLimit: sampleLimit
    }).perLanguage,
    notes: notes
  };
  /* H8/H9/H11 opcionais: só entram quando a entrada os pede, para
     não inventar base/camada/crédito que ninguém forneceu. */
  if (opts.dualSource) {
    result.dualSource = auditDualSource({
      msgid: opts.dualSource.msgid,
      edited: opts.dualSource.edited,
      languages: languages,
      sampleLimit: sampleLimit
    });
  }
  if (opts.semanticLayer) {
    result.semanticLayer = auditSemanticLayer({
      msgid: opts.semanticLayer.msgid ||
        (opts.dualSource && opts.dualSource.msgid),
      edited: opts.semanticLayer.edited ||
        (opts.dualSource && opts.dualSource.edited),
      languages: languages,
      discriminants: opts.semanticLayer.discriminants,
      sampleLimit: sampleLimit
    });
  }
  if (opts.credits !== undefined || opts.registeredCodes !== undefined) {
    result.creditRegime = auditCreditRegime({
      registered: opts.registeredCodes ||
        languages.map(function (l) { return l.code; }),
      credits: opts.credits,
      siblings: siblings,
      adaptationMaxLexicalPct: opts.adaptationMaxLexicalPct
    });
  }
  return result;
}

/* ---------- H8: fonte dupla gettext (msgid × locale editado) ---------- */

/* Normaliza uma base {code, messages} ou objeto de mensagens solto. */
function normalizeBase(base, fallbackCode) {
  if (!base || typeof base !== 'object') return null;
  if (base.messages && typeof base.messages === 'object') {
    return { code: base.code || fallbackCode, messages: base.messages };
  }
  return { code: fallbackCode, messages: base };
}

function placeholderTokenMultiset(text) {
  const map = new Map();
  for (const t of extractPlaceholdersDetailed(text)) {
    if (t.kind === 'pipe-icone' || t.kind === 'fragmento') continue;
    map.set(t.token, (map.get(t.token) || 0) + 1);
  }
  return map;
}

function multisetsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const [k, n] of a) if (b.get(k) !== n) return false;
  return true;
}

/* Confiança declarada da inferência de base (H8): votos são chaves
   discriminantes de placeholder em que a língua casa com UMA base
   só. Sem voto = sem evidência (nunca escolhe); empate = conflitante
   (não escolhe); 1 voto ou maioria fraca = baixa; ≥2 votos com
   ≥2/3 = média; ≥3 votos com ≥80% = alta. */
function inferBaseFromVotes(votesMsgid, votesEditado) {
  const total = votesMsgid + votesEditado;
  if (total === 0) {
    return { baseEntregue: null, confidence: 'sem-evidência' };
  }
  if (votesMsgid === votesEditado) {
    return { baseEntregue: null, confidence: 'conflitante' };
  }
  const winner = votesEditado > votesMsgid ? 'editado' : 'msgid';
  const share = Math.max(votesMsgid, votesEditado) / total;
  let confidence = 'baixa';
  if (total >= 3 && share >= 0.8) confidence = 'alta';
  else if (total >= 2 && share >= 2 / 3) confidence = 'média';
  return { baseEntregue: winner, confidence: confidence };
}

/* Auditoria de fonte dupla: o msgid é a fonte pré-edição e o locale
   editado (ex.: en_US) é a mesma língua-fonte depois da edição.
   Resíduo e placeholder são reportados contra as DUAS bases, cada
   número com a base nomeada — sem isso o programa inventa erros de
   placeholder contra a base que os tradutores nunca viram.
   Entrada: {msgid: {code, messages}|messages,
             edited: {code, messages}|messages,
             languages: [{code, messages}], sampleLimit?}
   Por língua e base: totalKeys/absent/empty/identical/masked/
   translated + placeholderIssues/placeholderByKind/placeholderKeys.
   Evidência contável da base entregue: chaves em que o conjunto de
   placeholders difere entre as bases (discriminantes) e a língua
   casa com uma base só. A língua que É o locale editado não vota
   no agregado (casaria trivialmente). */
function auditDualSource(input) {
  const opts = input || {};
  const msgid = normalizeBase(opts.msgid, 'msgid');
  const edited = normalizeBase(opts.edited, 'editado');
  if (!msgid || !edited) {
    return { ok: false, message: 'fonte dupla exige msgid e edited (locale editado)' };
  }
  const languages = Array.isArray(opts.languages) ? opts.languages : [];
  const sampleLimit = (typeof opts.sampleLimit === 'number' && opts.sampleLimit >= 0)
    ? Math.floor(opts.sampleLimit) : null;
  const limit = function (list) {
    return sampleLimit == null ? list : list.slice(0, sampleLimit);
  };

  const bases = [
    { id: 'msgid', code: msgid.code, messages: msgid.messages },
    { id: 'editado', code: edited.code, messages: edited.messages }
  ];
  const allKeys = Array.from(new Set(
    Object.keys(msgid.messages).concat(Object.keys(edited.messages))));
  const changedKeys = [];
  const placeholderChangedKeys = [];
  for (const key of allKeys) {
    const a = msgid.messages[key], b = edited.messages[key];
    if (a == null || b == null) continue;
    if (String(a).trim() !== String(b).trim()) changedKeys.push(key);
    if (!multisetsEqual(placeholderTokenMultiset(a), placeholderTokenMultiset(b))) {
      placeholderChangedKeys.push(key);
    }
  }

  const perLanguage = [];
  let aggMsgid = 0, aggEditado = 0;
  for (const lang of languages) {
    const code = lang.code || '(sem código)';
    const messages = lang.messages || {};
    const byBase = {};
    for (const base of bases) {
      const keys = Object.keys(base.messages);
      let absent = 0, empty = 0, identical = 0, masked = 0, translated = 0;
      let placeholderIssues = 0;
      const placeholderByKind = {};
      const placeholderKeys = [];
      const residueKeys = [];
      for (const key of keys) {
        const baseText = String(base.messages[key] == null ? '' : base.messages[key]);
        const has = Object.prototype.hasOwnProperty.call(messages, key) &&
          messages[key] != null;
        if (!has) { absent++; continue; }
        const text = String(messages[key]);
        if (text.trim() === '') { empty++; continue; }
        if (text.trim() === baseText.trim()) {
          identical++; residueKeys.push(key);
        } else if (isMaskedTranslation(baseText, text).masked) {
          masked++;
        } else {
          translated++;
        }
        const issues = classifyPlaceholderDivergence(baseText, text);
        if (issues.length > 0) placeholderKeys.push(key);
        for (const issue of issues) {
          placeholderIssues++;
          placeholderByKind[issue.kind] = (placeholderByKind[issue.kind] || 0) + 1;
        }
      }
      byBase[base.id] = {
        base: base.id, code: base.code, totalKeys: keys.length,
        absent: absent, empty: empty, identical: identical,
        masked: masked, translated: translated,
        placeholderIssues: placeholderIssues,
        placeholderByKind: placeholderByKind,
        placeholderKeys: limit(placeholderKeys),
        residueKeys: limit(residueKeys)
      };
    }

    /* Evidência: só chaves discriminantes de placeholder, com texto
       presente e não mascarado na língua. */
    let votesMsgid = 0, votesEditado = 0, matchesBoth = 0, matchesNeither = 0;
    let evaluated = 0;
    for (const key of placeholderChangedKeys) {
      if (!Object.prototype.hasOwnProperty.call(messages, key) ||
          messages[key] == null) continue;
      const text = String(messages[key]);
      if (text.trim() === '') continue;
      if (isMaskedTranslation(String(msgid.messages[key]), text).masked) continue;
      evaluated++;
      const okMsgid = classifyPlaceholderDivergence(
        String(msgid.messages[key]), text).length === 0;
      const okEditado = classifyPlaceholderDivergence(
        String(edited.messages[key]), text).length === 0;
      if (okMsgid && okEditado) matchesBoth++;
      else if (okEditado) votesEditado++;
      else if (okMsgid) votesMsgid++;
      else matchesNeither++;
    }
    const inferred = inferBaseFromVotes(votesMsgid, votesEditado);
    const isEditedLocale = codeKey(code) === codeKey(edited.code);
    if (!isEditedLocale) { aggMsgid += votesMsgid; aggEditado += votesEditado; }
    perLanguage.push({
      code: code,
      isEditedLocale: isEditedLocale,
      byBase: byBase,
      evidence: {
        discriminatingPlaceholderKeys: placeholderChangedKeys.length,
        evaluated: evaluated,
        votesMsgid: votesMsgid,
        votesEditado: votesEditado,
        matchesBoth: matchesBoth,
        matchesNeither: matchesNeither
      },
      inferredBase: inferred.baseEntregue,
      confidence: inferred.confidence
    });
  }

  const aggregate = inferBaseFromVotes(aggMsgid, aggEditado);
  return {
    ok: true,
    bases: bases.map(function (b) {
      return { id: b.id, code: b.code, totalKeys: Object.keys(b.messages).length };
    }),
    discriminating: {
      changedKeys: changedKeys.length,
      placeholderChangedKeys: placeholderChangedKeys.length,
      changedKeySamples: limit(changedKeys),
      placeholderChangedKeySamples: limit(placeholderChangedKeys)
    },
    perLanguage: perLanguage,
    inference: {
      baseEntregue: aggregate.baseEntregue,
      confidence: aggregate.confidence,
      votesMsgid: aggMsgid,
      votesEditado: aggEditado,
      note: aggregate.baseEntregue
        ? 'base entregue inferida por placeholder que só uma camada tem ' +
          '(votos msgid=' + aggMsgid + ', editado=' + aggEditado +
          '); confiança declarada, não certeza'
        : 'sem evidência contável suficiente: nenhuma base é escolhida; ' +
          'reportar resíduo/placeholder contra as duas bases nomeadas'
    },
    notes: [
      'toda contagem nomeia a base: msgid (pré-edição) × editado (' +
        edited.code + '); divergência que some numa base não é erro do tradutor',
      'confiança: sem voto = sem-evidência; empate = conflitante; ' +
        '≥3 votos e ≥80% = alta; ≥2 votos e ≥2/3 = média; resto = baixa',
      'o locale editado não vota no agregado (casaria trivialmente consigo)'
    ]
  };
}

/* ---------- H9: camada semântica datada ---------- */

function normalizeStemText(text) {
  return String(text == null ? '' : text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

function stemHit(text, stems) {
  const hay = normalizeStemText(text);
  return (stems || []).some(function (stem) {
    const needle = normalizeStemText(stem).trim();
    return needle !== '' && hay.indexOf(needle) >= 0;
  });
}

/* Camada semântica sem fingir semântica automática multilíngue.
   Entrada: {msgid?, edited?, languages,
             discriminants?: [{id?, keys?, old:[radicais],
               new:[radicais],
               byLanguage?: {code|base: {old, new}}}],
             sampleLimit?}
   Com discriminantes explícitos: conta, por língua, chaves com
   radical do sentido antigo × novo (substring sem caixa/acento) e
   nomeia a camada: antiga/nova/mista/sem-evidência. Escopo de
   chaves: discriminant.keys, senão chaves cuja fonte mudou entre
   msgid×editado, senão todas as chaves da língua.
   SEM discriminantes: nunca afirma camada — só expõe as chaves cuja
   fonte mudou entre as camadas como candidatas a revisão. */
function auditSemanticLayer(input) {
  const opts = input || {};
  const msgid = normalizeBase(opts.msgid, 'msgid');
  const edited = normalizeBase(opts.edited, 'editado');
  const languages = Array.isArray(opts.languages) ? opts.languages : [];
  const sampleLimit = (typeof opts.sampleLimit === 'number' && opts.sampleLimit >= 0)
    ? Math.floor(opts.sampleLimit) : null;
  const limit = function (list) {
    return sampleLimit == null ? list : list.slice(0, sampleLimit);
  };

  const candidateKeys = [];
  if (msgid && edited) {
    for (const key of Object.keys(msgid.messages)) {
      if (edited.messages[key] == null) continue;
      if (String(msgid.messages[key]).trim() !==
          String(edited.messages[key]).trim()) {
        candidateKeys.push(key);
      }
    }
  }
  const candidates = candidateKeys.map(function (key) {
    return {
      key: key,
      msgid: String(msgid.messages[key]),
      edited: String(edited.messages[key])
    };
  });

  const discriminants = (Array.isArray(opts.discriminants)
    ? opts.discriminants : []).filter(function (d) {
      return d && typeof d === 'object' &&
        ((Array.isArray(d.old) && d.old.length > 0) ||
         (Array.isArray(d.new) && d.new.length > 0) ||
         (d.byLanguage && typeof d.byLanguage === 'object'));
    });

  if (discriminants.length === 0) {
    return {
      ok: true,
      discriminantsProvided: false,
      layerAsserted: false,
      candidateCount: candidates.length,
      candidates: limit(candidates),
      perLanguage: languages.map(function (lang) {
        return { code: lang.code || '(sem código)', layer: null };
      }),
      note: 'sem discriminantes explícitos nenhuma camada é afirmada: ' +
        'as chaves cuja fonte mudou entre msgid×editado são só ' +
        'candidatas a revisão de sentido'
    };
  }

  const perLanguage = languages.map(function (lang) {
    const code = lang.code || '(sem código)';
    const messages = lang.messages || {};
    let oldHits = 0, newHits = 0, bothHits = 0, evaluated = 0;
    const byDiscriminant = [];
    for (const disc of discriminants) {
      let oldStems = disc.old, newStems = disc.new;
      if (disc.byLanguage) {
        const per = disc.byLanguage[code] ||
          disc.byLanguage[baseOfCode(code)] || null;
        if (per) { oldStems = per.old; newStems = per.new; }
        else if (!oldStems && !newStems) continue; /* não se aplica */
      }
      const scope = Array.isArray(disc.keys) && disc.keys.length > 0
        ? disc.keys
        : (candidateKeys.length > 0 ? candidateKeys : Object.keys(messages));
      let dOld = 0, dNew = 0, dBoth = 0, dEval = 0;
      for (const key of scope) {
        if (!Object.prototype.hasOwnProperty.call(messages, key) ||
            messages[key] == null) continue;
        const text = String(messages[key]);
        if (text.trim() === '') continue;
        dEval++;
        const hasOld = stemHit(text, oldStems);
        const hasNew = stemHit(text, newStems);
        if (hasOld && hasNew) dBoth++;
        else if (hasOld) dOld++;
        else if (hasNew) dNew++;
      }
      oldHits += dOld; newHits += dNew; bothHits += dBoth; evaluated += dEval;
      byDiscriminant.push({
        id: disc.id || null, evaluated: dEval,
        oldHits: dOld, newHits: dNew, bothHits: dBoth
      });
    }
    let layer = 'sem-evidência';
    if (oldHits > 0 && newHits === 0 && bothHits === 0) layer = 'antiga';
    else if (newHits > 0 && oldHits === 0 && bothHits === 0) layer = 'nova';
    else if (oldHits + newHits + bothHits > 0) layer = 'mista';
    return {
      code: code, layer: layer, evaluated: evaluated,
      oldHits: oldHits, newHits: newHits, bothHits: bothHits,
      byDiscriminant: byDiscriminant
    };
  });

  return {
    ok: true,
    discriminantsProvided: true,
    layerAsserted: true,
    candidateCount: candidates.length,
    candidates: limit(candidates),
    perLanguage: perLanguage,
    note: 'camada nomeada só por discriminantes explícitos fornecidos ' +
      '(radical antigo × novo, sem caixa/acento); template em dia ' +
      'não prova sentido em dia — quem fornece o discriminante ' +
      'responde pelo sentido dele'
  };
}

/* ---------- H11: crédito × regime ---------- */

/* Cruzamento declarado entre línguas registradas e créditos legíveis.
   Entrada: {registered: [code|{code}],
             credits: null | [{code, role?, names?}] |
                      {code: role | {role, names}},
             siblings?: [{a, b, lexicalPct, baseBothTranslated}],
             adaptationMaxLexicalPct? (padrão 35, declarado)}
   Sem créditos legíveis (null/vazio): não confrontável — nenhum
   sinal é emitido. Registrada sem crédito é SINAL externo, não
   prova de regime. Papel "adaptação" creditado é confrontado com a
   divergência lexical de irmãs medida: acima do teto declarado, o
   crédito de adaptação não combina com a divergência (reescrita). */
function auditCreditRegime(input) {
  const opts = input || {};
  const registered = (Array.isArray(opts.registered) ? opts.registered : [])
    .map(function (r) {
      return typeof r === 'string' ? r : (r && r.code) || null;
    })
    .filter(Boolean);
  const threshold = typeof opts.adaptationMaxLexicalPct === 'number'
    ? opts.adaptationMaxLexicalPct : 35;

  const creditByKey = new Map();
  if (Array.isArray(opts.credits)) {
    for (const c of opts.credits) {
      if (!c || !c.code) continue;
      creditByKey.set(codeKey(c.code), {
        code: c.code, role: c.role || null, names: c.names || null
      });
    }
  } else if (opts.credits && typeof opts.credits === 'object') {
    for (const code of Object.keys(opts.credits)) {
      const v = opts.credits[code];
      creditByKey.set(codeKey(code), {
        code: code,
        role: typeof v === 'string' ? v : (v && v.role) || null,
        names: (v && typeof v === 'object' && v.names) || null
      });
    }
  }

  if (creditByKey.size === 0) {
    return {
      ok: true,
      confrontable: false,
      adaptationMaxLexicalPct: threshold,
      perLanguage: registered.map(function (code) {
        return {
          code: code, registered: true, credited: null, role: null,
          signal: null, confrontation: null
        };
      }),
      unregisteredCredits: [],
      note: 'sem créditos legíveis fornecidos/encontrados: não ' +
        'confrontável — ausência de crédito não é afirmada sem a ' +
        'lista de créditos na mão'
    };
  }

  const siblings = Array.isArray(opts.siblings) ? opts.siblings : [];
  const registeredKeys = new Set(registered.map(codeKey));
  const perLanguage = registered.map(function (code) {
    const credit = creditByKey.get(codeKey(code)) || null;
    const entry = {
      code: code,
      registered: true,
      credited: !!credit,
      role: credit ? credit.role : null,
      names: credit ? credit.names : null,
      signal: credit ? null : 'registrada-sem-crédito',
      confrontation: null,
      siblingDivergence: null
    };
    if (credit && credit.role && /adapt/i.test(credit.role)) {
      const pair = siblings.find(function (s) {
        return codeKey(s.a) === codeKey(code) || codeKey(s.b) === codeKey(code);
      });
      if (!pair || pair.lexicalPct == null) {
        entry.confrontation = 'sem-divergência-de-irmãs-medida';
      } else {
        entry.siblingDivergence = {
          a: pair.a, b: pair.b, lexicalPct: pair.lexicalPct,
          baseBothTranslated: pair.baseBothTranslated
        };
        entry.confrontation = pair.lexicalPct <= threshold
          ? 'adaptação-compatível'
          : 'adaptação-creditada-mas-divergência-alta';
      }
    }
    return entry;
  });

  return {
    ok: true,
    confrontable: true,
    adaptationMaxLexicalPct: threshold,
    perLanguage: perLanguage,
    unregisteredCredits: Array.from(creditByKey.values())
      .filter(function (c) { return !registeredKeys.has(codeKey(c.code)); })
      .map(function (c) { return c.code; }),
    note: 'registrada sem crédito é sinal externo, não prova de ' +
      'regime; adaptação creditada confrontada com divergência ' +
      'lexical de irmãs (teto declarado ' + threshold + '%)'
  };
}

/* ---------- H12: registro português por paradigma ---------- */

/* Léxico conservador e EXPLÍCITO: só marcador inequívoco entra.
   "seu/sua" (ambíguo: dele/dela/você) e "te" solto (comum no
   pt-BR informal com você) NÃO contam; imperativo só conta em
   início de frase/cláusula (forma de tu = 3ª pessoa no meio da
   frase é ambígua). Pronome sozinho não decide o sistema: a
   contagem é do paradigma inteiro (pronome + possessivo + flexão
   verbal + imperativo). */
const PT_REGISTER_LEXICON = {
  vocePronouns: ['você', 'vocês'],
  tuPronouns: ['tu', 'ti', 'contigo'],
  tuPossessives: ['teu', 'tua', 'teus', 'tuas'],
  tuVerbForms: ['és', 'estás', 'tens', 'vais', 'queres', 'podes',
    'sabes', 'fazes', 'dizes', 'vens', 'vês', 'moves', 'consegues',
    'precisas', 'deves', 'foste', 'fizeste', 'disseste', 'tiveste',
    'estiveste', 'quiseste', 'pudeste', 'soubeste'],
  imperativeVoce: ['derrote', 'avance', 'use', 'pressione', 'escolha',
    'colete', 'equipe', 'abra', 'feche', 'clique', 'selecione',
    'confirme', 'volte', 'entre', 'pegue', 'venda', 'compre',
    'melhore', 'desbloqueie', 'ative', 'desative', 'mova', 'ataque',
    'defenda', 'olhe', 'fale', 'leia', 'escreva', 'saia', 'fuja',
    'cure', 'examine', 'verifique', 'aguarde', 'espere', 'continue',
    'tente', 'evite', 'destrua', 'construa', 'recolha', 'apanhe',
    'carregue', 'prima', 'lute', 'vença'],
  imperativeTu: ['derrota', 'avança', 'usa', 'pressiona', 'escolhe',
    'coleta', 'equipa', 'abre', 'fecha', 'clica', 'seleciona',
    'confirma', 'volta', 'entra', 'pega', 'vende', 'compra',
    'melhora', 'desbloqueia', 'ativa', 'desativa', 'move', 'ataca',
    'defende', 'olha', 'fala', 'lê', 'escreve', 'sai', 'foge',
    'cura', 'examina', 'verifica', 'aguarda', 'espera', 'continua',
    'tenta', 'evita', 'destrói', 'constrói', 'recolhe', 'apanha',
    'carrega', 'prime', 'luta', 'vence']
};

function countWordOccurrences(words, lexicon) {
  const set = new Set(lexicon);
  let n = 0;
  const found = [];
  for (const w of words) {
    if (set.has(w)) { n++; if (found.indexOf(w) < 0) found.push(w); }
  }
  return { count: n, forms: found };
}

/* Registro de um texto pt: contagens por paradigma + frases com
   mistura (marcador você-sistema e tu-sistema na MESMA frase).
   Devolve {voce, tu, possessiveTu, verbTu, imperativeVoce,
   imperativeTu, voceMarkers, tuMarkers, mixed, mixedSentences:
   [{sentence, voceMarkers, tuMarkers}], forms:{...}}. */
function detectPortugueseRegister(text) {
  const s = String(text == null ? '' : text);
  const sentences = s.split(/(?<=[.!?…])\s+|\n+/)
    .map(function (x) { return x.trim(); })
    .filter(Boolean);
  const totals = {
    voce: 0, tu: 0, possessiveTu: 0, verbTu: 0,
    imperativeVoce: 0, imperativeTu: 0
  };
  const forms = {
    voce: [], tu: [], possessiveTu: [], verbTu: [],
    imperativeVoce: [], imperativeTu: []
  };
  const mixedSentences = [];

  for (const sentence of sentences) {
    const words = (sentence.toLowerCase().match(/[\p{L}]+/gu) || []);
    const voce = countWordOccurrences(words, PT_REGISTER_LEXICON.vocePronouns);
    const tu = countWordOccurrences(words, PT_REGISTER_LEXICON.tuPronouns);
    const poss = countWordOccurrences(words, PT_REGISTER_LEXICON.tuPossessives);
    const verb = countWordOccurrences(words, PT_REGISTER_LEXICON.tuVerbForms);
    /* Imperativo: só a primeira palavra da frase/cláusula. */
    const first = words[0] || '';
    const impVoce = PT_REGISTER_LEXICON.imperativeVoce.indexOf(first) >= 0 ? 1 : 0;
    const impTu = PT_REGISTER_LEXICON.imperativeTu.indexOf(first) >= 0 ? 1 : 0;
    totals.voce += voce.count; totals.tu += tu.count;
    totals.possessiveTu += poss.count; totals.verbTu += verb.count;
    totals.imperativeVoce += impVoce; totals.imperativeTu += impTu;
    const merge = function (dst, srcForms) {
      for (const f of srcForms) if (dst.indexOf(f) < 0) dst.push(f);
    };
    merge(forms.voce, voce.forms); merge(forms.tu, tu.forms);
    merge(forms.possessiveTu, poss.forms); merge(forms.verbTu, verb.forms);
    if (impVoce) merge(forms.imperativeVoce, [first]);
    if (impTu) merge(forms.imperativeTu, [first]);
    const voceMarkers = voce.count + impVoce;
    const tuMarkers = tu.count + poss.count + verb.count + impTu;
    if (voceMarkers > 0 && tuMarkers > 0) {
      mixedSentences.push({
        sentence: sentence, voceMarkers: voceMarkers, tuMarkers: tuMarkers
      });
    }
  }

  return {
    voce: totals.voce,
    tu: totals.tu,
    possessiveTu: totals.possessiveTu,
    verbTu: totals.verbTu,
    imperativeVoce: totals.imperativeVoce,
    imperativeTu: totals.imperativeTu,
    voceMarkers: totals.voce + totals.imperativeVoce,
    tuMarkers: totals.tu + totals.possessiveTu + totals.verbTu +
      totals.imperativeTu,
    mixed: mixedSentences.length > 0,
    mixedSentences: mixedSentences,
    forms: forms
  };
}

/* Registro agregado por língua pt (base "pt"); outra base é pulada
   e nomeada em skipped. Mistura é por frase, com amostras. */
function auditPortugueseRegister(input) {
  const opts = input || {};
  const languages = Array.isArray(opts.languages) ? opts.languages : [];
  const sampleLimit = (typeof opts.sampleLimit === 'number' && opts.sampleLimit >= 0)
    ? Math.floor(opts.sampleLimit) : null;
  const perLanguage = [];
  const skipped = [];
  for (const lang of languages) {
    const code = lang.code || '(sem código)';
    if (baseOfCode(code) !== 'pt') { skipped.push(code); continue; }
    const messages = lang.messages || {};
    const totals = {
      voce: 0, tu: 0, possessiveTu: 0, verbTu: 0,
      imperativeVoce: 0, imperativeTu: 0, voceMarkers: 0, tuMarkers: 0
    };
    let mixedCount = 0;
    const mixedSamples = [];
    for (const key of Object.keys(messages)) {
      if (messages[key] == null) continue;
      const reg = detectPortugueseRegister(String(messages[key]));
      for (const field of Object.keys(totals)) totals[field] += reg[field];
      if (reg.mixed) {
        mixedCount++;
        if (sampleLimit == null || mixedSamples.length < sampleLimit) {
          mixedSamples.push({
            key: key,
            sentence: reg.mixedSentences[0].sentence,
            voceMarkers: reg.mixedSentences[0].voceMarkers,
            tuMarkers: reg.mixedSentences[0].tuMarkers
          });
        }
      }
    }
    perLanguage.push(Object.assign(
      { code: code, mixedCount: mixedCount, mixedSamples: mixedSamples },
      totals));
  }
  return {
    ok: true,
    perLanguage: perLanguage,
    skipped: skipped,
    note: 'registro pelo paradigma (pronome+possessivo+flexão+imperativo), ' +
      'não pelo pronome sozinho; léxico conservador explícito ' +
      '(PT_REGISTER_LEXICON); "seu/sua" e "te" solto não contam; ' +
      'imperativo só em início de frase'
  };
}

/* ---------- Tabela CSV multilíngue → auditoria ---------- */

/* Código genérico de coluna (hu_HU, pt_PT, es_419, zh_Hans) quando o
   csvlangs não conhece o cabeçalho pelo nome: base minúscula,
   região maiúscula (script com inicial maiúscula). */
function codeOfHeaderFallback(header) {
  const raw = String(header == null ? '' : header).trim();
  const m = raw.match(/^([A-Za-z]{2,3})(?:[_-]([A-Za-z]{2,4}|\d{3}))?$/);
  if (!m) return null;
  const base = m[1].toLowerCase();
  if (!m[2]) return base;
  const region = /^\d+$/.test(m[2]) ? m[2]
    : (m[2].length === 4
      ? m[2].charAt(0).toUpperCase() + m[2].slice(1).toLowerCase()
      : m[2].toUpperCase());
  return base + '-' + region;
}

const KEY_HEADERS = ['keys', 'key', 'id', 'chave', 'chaves', 'string_id',
  'stringid', 'identifier', 'name', 'nome'];

/* Tabela multilíngue já parseada: {headers, rows, declaredRates?,
   sourceCode?, sampleLimit?}. rows pode ser array de arrays (na
   ordem dos headers) ou array de objetos (por header). Coluna de
   chave: header conhecido (keys/key/id/chave...) ou a primeira
   coluna que não é língua. Colunas de língua pelo csvlangs
   (English, Portuguese_Brazil...) ou código genérico (pt_BR).
   Fonte: sourceCode pedido, senão a coluna de inglês, senão a
   primeira língua. Célula ausente (undefined/null) vira chave
   ausente; célula '' vira vazia — a distinção D11 atravessa.
   Chave duplicada: a última linha vence (declarado em notes).
   Não sendo tabela de línguas (<2 colunas de língua ou sem coluna
   de chave): {ok:false, message}, sem inventar auditoria. */
function auditCsvTable(input) {
  const opts = input || {};
  const headers = Array.isArray(opts.headers) ? opts.headers : [];
  const rows = Array.isArray(opts.rows) ? opts.rows : [];
  if (headers.length === 0) {
    return { ok: false, message: 'tabela sem cabeçalhos: não é tabela de línguas' };
  }

  const languageColumns = []; /* {index, header, code} */
  let keyIndex = -1;
  headers.forEach(function (header, index) {
    const known = csvlangs.languageOfHeader(header);
    const code = known ? known.code : codeOfHeaderFallback(header);
    const normalized = csvlangs.normalizeHeader(header);
    if (KEY_HEADERS.indexOf(normalized) >= 0 && keyIndex < 0) {
      keyIndex = index;
    } else if (code) {
      languageColumns.push({ index: index, header: header, code: code });
    }
  });
  if (keyIndex < 0) {
    const languageIndexes = new Set(languageColumns.map(function (c) { return c.index; }));
    for (let i = 0; i < headers.length; i++) {
      if (!languageIndexes.has(i)) { keyIndex = i; break; }
    }
  }
  if (keyIndex < 0 || languageColumns.length < 2) {
    return {
      ok: false,
      message: 'não é tabela de línguas: ' + languageColumns.length +
        ' coluna(s) de língua reconhecida(s), coluna de chave ' +
        (keyIndex < 0 ? 'ausente' : '"' + headers[keyIndex] + '"')
    };
  }

  let sourceColumn = null;
  if (opts.sourceCode) {
    sourceColumn = languageColumns.find(function (c) {
      return codeKey(c.code) === codeKey(opts.sourceCode);
    }) || null;
  }
  if (!sourceColumn) {
    sourceColumn = languageColumns.find(function (c) {
      return baseOfCode(c.code) === 'en';
    }) || languageColumns[0];
  }

  const messagesByCode = new Map();
  for (const col of languageColumns) {
    if (!messagesByCode.has(col.code)) messagesByCode.set(col.code, {});
  }
  let duplicateKeys = 0;
  const seenKeys = new Set();
  for (const row of rows) {
    const cell = function (index) {
      if (Array.isArray(row)) return row[index];
      return row ? row[headers[index]] : undefined;
    };
    const key = cell(keyIndex);
    if (key == null || String(key).trim() === '') continue;
    const keyStr = String(key);
    if (seenKeys.has(keyStr)) duplicateKeys++;
    seenKeys.add(keyStr);
    for (const col of languageColumns) {
      const value = cell(col.index);
      if (value == null) continue; /* ausente, não vazia */
      messagesByCode.get(col.code)[keyStr] = String(value);
    }
  }

  const languages = languageColumns
    .filter(function (col) { return col !== sourceColumn; })
    .map(function (col) {
      return { code: col.code, messages: messagesByCode.get(col.code) };
    });

  const result = auditLanguages({
    source: { code: sourceColumn.code, messages: messagesByCode.get(sourceColumn.code) },
    languages: languages,
    declaredRates: opts.declaredRates,
    sampleLimit: opts.sampleLimit,
    dualSource: opts.dualSource,
    semanticLayer: opts.semanticLayer,
    credits: opts.credits,
    registeredCodes: opts.registeredCodes,
    adaptationMaxLexicalPct: opts.adaptationMaxLexicalPct
  });
  if (!result.ok) return result;
  result.table = {
    keyColumn: headers[keyIndex],
    sourceCode: sourceColumn.code,
    languageCodes: languageColumns.map(function (c) { return c.code; })
  };
  if (duplicateKeys > 0) {
    result.notes.push('tabela com ' + duplicateKeys +
      ' chave(s) duplicada(s): a última linha venceu');
  }
  return result;
}

module.exports = {
  auditLanguages: auditLanguages,
  auditCsvTable: auditCsvTable,
  extractPlaceholdersDetailed: extractPlaceholdersDetailed,
  classifyPlaceholderDivergence: classifyPlaceholderDivergence,
  detectMojibake: detectMojibake,
  systemOfKey: systemOfKey,
  jaccard: jaccard,
  normalizeDeclaredRate: normalizeDeclaredRate,
  PLACEHOLDER_KINDS: PLACEHOLDER_KINDS,
  /* v4.0.4 H7–H12 */
  isMaskedTranslation: isMaskedTranslation,
  auditDualSource: auditDualSource,
  auditSemanticLayer: auditSemanticLayer,
  auditCreditRegime: auditCreditRegime,
  detectPortugueseRegister: detectPortugueseRegister,
  auditPortugueseRegister: auditPortugueseRegister,
  PT_REGISTER_LEXICON: PT_REGISTER_LEXICON
};

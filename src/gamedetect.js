'use strict';
/* Detecção rápida de engine e de pastas de texto — Scanner v2.0.
   Node PURO (sem Electron): só lê disco, nunca modifica nada.
   - quickFileList: inventário LEVE (profundidade e teto limitados)
     para a detecção não travar em pastas de jogos gigantes.
   - detectGameEngine: usa o MESMO detectors.detect do scan
     completo, com o inventário limitado equivalente (profundidade
     5 / teto 4000 de detectors.limitedInventory) — mesma pasta,
     mesmo status/confidence/needsConfirmation nos dois caminhos
     (N1, dogfooding jogo comercial). Não depende mais do scanner.js.
     Pasta vazia/inexistente: retorno honesto, sem exceção.
   - findTextLocations: onde o texto do jogo provavelmente mora, por
     engine — só inclui o que EXISTE no disco.
   - detectInstalledGames: recebe a lista do steam.js e anota a engine
     de cada jogo, para a aba Escanear listar "jogo — engine".
   Nada aqui é específico de um jogo: vale para qualquer jogo. */

const fs = require('fs');
const path = require('path');
const detectors = require('./detectors');

const DEFAULT_MAX_DEPTH = 4;      // pastas abaixo da raiz do jogo
const DEFAULT_MAX_ENTRIES = 2000; // teto de arquivos listados
// (contrato antigo mantido: quem chama detectors.detect direto, sem
// inventário injetado, usa o orçamento maior de lá — profundidade 5,
// teto 4000; as assinaturas pesquisadas cabem neste inventário)
const DEFAULT_IGNORE_DIRS = ['node_modules', '.git'];
const TEXT_EXTS = ['.csv', '.json', '.xml', '.po', '.txt'];

function fail(kind, message) {
  const e = new Error(message);
  e.kind = kind;
  return e;
}

function isDir(p) {
  try { return fs.existsSync(p) && fs.statSync(p).isDirectory(); } catch (e) { return false; }
}

/* Lista recursiva LEVE de arquivos: [{ rel, size }], com rel em
   barras /. Profundidade máx. 4 pastas e teto de 2000 arquivos por
   padrão; ignora node_modules e .git. Não segue links simbólicos
   (evita loops) e não lê o conteúdo de nenhum arquivo — só lista. */
function quickFileList(root, opts) {
  opts = opts || {};
  const maxDepth = opts.maxDepth != null ? opts.maxDepth : DEFAULT_MAX_DEPTH;
  const maxEntries = opts.maxEntries != null ? opts.maxEntries : DEFAULT_MAX_ENTRIES;
  const ignore = new Set((opts.ignoreDirs || DEFAULT_IGNORE_DIRS)
    .map(function (s) { return String(s).toLowerCase(); }));
  const base = path.resolve(root);
  const out = [];
  /* N9: omissão declarada. O retorno continua sendo o array de
     sempre (quem chama usa .length/.map), com a declaração anexada
     como propriedades: depthLimited/depthOmitted (subpasta além da
     profundidade), truncated (teto de entradas) e inventoryNote. */
  let depthOmitted = false;
  let truncated = false;
  const stack = [{ dir: base, depth: 0 }];
  while (stack.length) {
    if (out.length >= maxEntries) { truncated = true; break; }
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur.dir, { withFileTypes: true }); } catch (e) { continue; }
    for (const ent of entries) {
      if (out.length >= maxEntries) { truncated = true; break; }
      const full = path.join(cur.dir, ent.name);
      if (ent.isDirectory()) {
        if (ignore.has(ent.name.toLowerCase())) continue;
        if (cur.depth + 1 <= maxDepth) stack.push({ dir: full, depth: cur.depth + 1 });
        else depthOmitted = true;
      } else if (ent.isFile()) {
        let size = 0;
        try { size = fs.statSync(full).size; } catch (e) { /* ignora */ }
        out.push({ rel: path.relative(base, full).replace(/\\/g, '/'), size: size });
      }
      // Links simbólicos e outros tipos: ignorados de propósito.
    }
  }
  const notes = [];
  if (depthOmitted) {
    notes.push('Inventário limitado a ' + maxDepth + ' pastas de profundidade: ' +
      'subpastas mais fundas foram omitidas e podem conter arquivos não listados ' +
      '(' + out.length + ' arquivo(s) listados não são necessariamente a pasta inteira).');
  }
  if (truncated) {
    notes.push('Inventário truncado no teto de ' + maxEntries +
      ' arquivos: há arquivos além dos ' + out.length + ' listados.');
  }
  out.depthLimited = depthOmitted;
  out.depthOmitted = depthOmitted;
  out.truncated = truncated;
  out.maxDepth = maxDepth;
  out.maxEntries = maxEntries;
  out.inventoryNote = notes.length ? notes.join(' ') : null;
  return out;
}

/* Primeiro caminho relativo que casa com a expressão, ou null. */
function firstRel(rels, re) {
  for (let i = 0; i < rels.length; i++) {
    if (re.test(rels[i])) return rels[i];
  }
  return null;
}

/* Caminho absoluto até a pasta cujo nome casa com `re` dentro de um
   caminho relativo (ex.: a pasta "Paks" de Game/Content/Paks/...).
   Preserva as maiúsculas/minúsculas reais do disco. */
function dirUpTo(root, rel, re) {
  const parts = rel.split('/');
  for (let i = 0; i < parts.length; i++) {
    if (re.test(parts[i])) {
      return path.join.apply(null, [root].concat(parts.slice(0, i + 1)));
    }
  }
  return null;
}

/* Detecta a engine de um jogo e já localiza as pastas de interesse.
   Devolve { engine, confidence, version, backend, evidence, paths },
   onde paths traz: paks (Content/Paks), content (Content/),
   dataDir (pasta *_Data do Unity), gameDir (game/ do Ren'Py),
   dataJsonDir (www/data ou data do RPG Maker), pckFiles (lista de
   .pck do Godot) e textFiles (primeiros .csv/.json/.xml/.po/.txt,
   máx. 20). Caminhos são absolutos; os que não existem ficam null
   (as listas, vazias). Pasta vazia/inexistente: retorno
   honesto status 'desconhecido' (detectError 'no-folder'), sem lançar. */
function emptyPaths() {
  return { paks: null, content: null, dataDir: null, gameDir: null,
    dataJsonDir: null, pckFiles: [], textFiles: [], addressables: null,
    bundles: [] };
}

/* B6: DLLs de localização em Managed/ são evidência citada também no
   caminho rápido (nome de arquivo é evidência barata). */
const LOCALIZATION_DLLS = {
  'unity.localization.dll': 'Unity.Localization.dll em Managed/ — StringTables do Unity Localization prováveis',
  'unity.addressables.dll': 'Unity.Addressables.dll em Managed/ — conteúdo (incl. localização) servido por Addressables',
  'yarnspinner.unity.dll': 'YarnSpinner.Unity.dll em Managed/ — diálogo Yarn provável (linhas podem morar em StringTable)',
  'yarnspinner.dll': 'YarnSpinner.dll em Managed/ — diálogo Yarn provável'
};
function localizationDllEvidence(rels) {
  const out = [];
  rels.forEach(function (rel) {
    const base = rel.split('/').pop().toLowerCase();
    if (LOCALIZATION_DLLS[base] && out.indexOf(LOCALIZATION_DLLS[base]) === -1) {
      out.push(LOCALIZATION_DLLS[base]);
    }
  });
  return out;
}
function isUnityFsFile(root, rel) {
  try {
    const fd = fs.openSync(path.join(root, rel), 'r');
    const buf = Buffer.alloc(8);
    fs.readSync(fd, buf, 0, 8, 0);
    fs.closeSync(fd);
    return buf.slice(0, 7).toString('latin1') === 'UnityFS';
  } catch (e) { return false; }
}

/* Retorno honesto para pasta vazia/inexistente no caminho rápido:
   mesmo formato de sempre, status desconhecido, sem exceção —
   quem chama mostra a mensagem em vez de tratar erro. */
function unknownResult(message, kind) {
  return {
    engine: 'Desconhecida', confidence: 'baixa', version: null,
    backend: null, evidence: [message], paths: emptyPaths(),
    engineId: null, status: 'desconhecido', confidenceLevel: 'nenhuma',
    score: 0, versionSource: null, versionProbable: null,
    versionProbableSource: null, wrapper: null, protection: null,
    candidates: [], needsConfirmation: true, subfolderHints: [],
    parentHint: null, message: message, warnings: [message],
    tools: [], pipeline: null, tab: null, textHint: null,
    truncated: false, depthLimited: false, depthOmitted: false,
    inventoryNote: null, filesScanned: 0, detectorErrors: [],
    detectError: kind || null
  };
}

function detectGameEngine(gameFolder) {
  if (!gameFolder || !isDir(path.resolve(gameFolder))) {
    return unknownResult(
      'Pasta do jogo não encontrada: ' + (gameFolder || '(nenhuma)') +
      '. Confira o caminho e escolha a pasta do jogo.', 'no-folder');
  }
  const root = path.resolve(gameFolder);
  /* N1: mesmo detectors.detect e inventário equivalente ao do
     caminho completo (limitedInventory: profundidade 5, teto
     4000) — o veredito rápido e o do scan não divergem mais por
     profundidade de inventário. */
  const inv = detectors.limitedInventory(root);
  const result = detectors.detect(root, {
    files: inv.files, truncated: inv.truncated,
    depthOmitted: inv.depthOmitted, inventoryNote: inv.inventoryNote,
    maxDepth: inv.maxDepth
  });
  const winner = result.winner;
  const isEngine = !!(winner && winner.id !== 'generic-text');
  const confidenceMap = { certeza: 'alta', alta: 'alta',
    'provável': 'média', baixa: 'baixa', nenhuma: 'baixa' };
  const evidence = winner ? winner.evidence.slice() : [result.message];
  if (winner) {
    winner.warnings.forEach(function (w) { evidence.push('⚠ ' + w); });
  }
  if (result.wrapper) {
    evidence.push('Invólucro: ' + result.wrapper.kind +
      ' (' + result.wrapper.evidence.join('; ') + ')');
  }
  const engine = {
    name: isEngine ? winner.label : 'Desconhecida',
    confidence: confidenceMap[result.confidence] || 'baixa',
    version: isEngine ? winner.version : null,
    versionProbable: isEngine ? (winner.versionProbable || null) : null,
    versionProbableSource: isEngine ? (winner.versionProbableSource || null) : null,
    backend: isEngine ? winner.backend : null,
    evidence: evidence,
    id: isEngine ? winner.id : null,
    status: result.status,
    confidenceLevel: result.confidence,
    score: winner ? winner.score : 0,
    versionSource: isEngine ? winner.versionSource : null,
    wrapper: result.wrapper,
    protection: result.protection,
    candidates: result.candidates,
    needsConfirmation: result.needsConfirmation,
    subfolderHints: result.subfolderHints,
    parentHint: result.parentHint,
    message: result.message,
    warnings: winner ? winner.warnings.slice() : [],
    tools: isEngine ? winner.tools : [],
    pipeline: isEngine ? winner.pipeline : null,
    tab: isEngine ? winner.tab : null,
    textHint: isEngine ? winner.textHint : null
  };
  if (!inv.files.length) {
    engine.warnings.push('Pasta vazia (ou só com pastas ignoradas): ' +
      'nenhum arquivo para detectar. Confira se escolheu a pasta do jogo.');
    engine.evidence.push('⚠ Pasta vazia: nenhum arquivo listado.');
  }
  /* Caminhos de interesse a partir do MESMO inventário, sem
     arquivo não-jogo (CrashReportClient/Engine/Programs|Redist
     não vira "pasta de paks do jogo"). */
  const rels = inv.files.map(function (f) { return f.rel; })
    .filter(function (rel) { return !detectors.isNonGamePath(rel); });
  localizationDllEvidence(rels).forEach(function (e) {
    if (engine.evidence.indexOf(e) === -1) engine.evidence.push(e);
  });

  const paths = emptyPaths();

  const paksRel = firstRel(rels, /(^|\/)content\/paks\//i);
  if (paksRel) paths.paks = dirUpTo(root, paksRel, /^paks$/i);
  const contentRel = firstRel(rels, /(^|\/)content\//i);
  if (contentRel) paths.content = dirUpTo(root, contentRel, /^content$/i);
  const dataRel = firstRel(rels, /^[^/]+_data\//i);
  if (dataRel) paths.dataDir = path.join(root, dataRel.split('/')[0]);
  const gameRel = firstRel(rels, /^game\//i);
  if (gameRel) paths.gameDir = path.join(root, gameRel.split('/')[0]);
  const dataJsonRel = firstRel(rels, /^www\/data\//i) || firstRel(rels, /^data\//i);
  if (dataJsonRel) {
    const parts = dataJsonRel.split('/');
    const n = parts[0].toLowerCase() === 'www' ? 2 : 1; // www/data ou data
    paths.dataJsonDir = path.join.apply(null, [root].concat(parts.slice(0, n)));
  }
  rels.forEach(function (rel) {
    if (/\.pck$/i.test(rel)) paths.pckFiles.push(path.join(root, rel));
  });
  const aaRel = firstRel(rels, /\/streamingassets\/aa\//i);
  if (aaRel) paths.addressables = dirUpTo(root, aaRel, /^aa$/i);
  rels.forEach(function (rel) {
    const base = rel.split('/').pop();
    if (/\.(bundle|unity3d)$/i.test(base) ||
        (base.indexOf('.') === -1 && isUnityFsFile(root, rel))) {
      paths.bundles.push(path.join(root, rel));
    }
  });
  rels.forEach(function (rel) {
    if (paths.textFiles.length >= 20) return;
    if (TEXT_EXTS.indexOf(path.extname(rel).toLowerCase()) >= 0) {
      paths.textFiles.push(path.join(root, rel));
    }
  });

  // Caminhos extras que o detector vencedor localizou (exe, arquivo
  // RGSS/package.nw, ...) entram sem sobrescrever os clássicos acima.
  if (winner && winner.paths) {
    Object.keys(winner.paths).forEach(function (k) {
      if (paths[k] == null || (Array.isArray(paths[k]) && !paths[k].length)) {
        paths[k] = winner.paths[k];
      }
    });
  }

  return {
    engine: engine.name,
    confidence: engine.confidence,
    version: engine.version,
    backend: engine.backend,
    evidence: engine.evidence,
    paths: paths,
    // --- enriquecido v4 (aditivo; chamadores antigos ignoram) ---
    engineId: engine.id,
    status: engine.status,
    confidenceLevel: engine.confidenceLevel,
    score: engine.score,
    versionSource: engine.versionSource,
    versionProbable: engine.versionProbable,
    versionProbableSource: engine.versionProbableSource,
    wrapper: engine.wrapper,
    protection: engine.protection,
    candidates: engine.candidates,
    needsConfirmation: engine.needsConfirmation,
    subfolderHints: engine.subfolderHints,
    parentHint: engine.parentHint,
    message: engine.message,
    warnings: engine.warnings,
    tools: engine.tools,
    pipeline: engine.pipeline,
    tab: engine.tab,
    textHint: engine.textHint,
    // --- N9: declaração do inventário usado ---
    truncated: result.truncated,
    depthLimited: result.depthLimited,
    depthOmitted: result.depthOmitted,
    inventoryNote: result.inventoryNote,
    filesScanned: result.filesScanned,
    detectorErrors: result.detectorErrors
  };
}

/* Onde o texto do jogo provavelmente mora, por engine.
   engineName pode ser omitido (aí é detectado). Devolve uma lista de
   { kind, path, detail } — SÓ com o que existe no disco.
   kinds: paks | locres | content | data-dir | globalgamemanagers |
   assets | streamingassets | pck | text-file | rpy | tl | rpa |
   data-json. */
function findTextLocations(gameFolder, engineName) {
  const root = path.resolve(gameFolder || '');
  if (!gameFolder || !isDir(root)) return []; // pasta inexistente: nenhum local, sem exceção
  let name = engineName;
  if (!name) name = detectGameEngine(root).engine;
  const lower = String(name || '').toLowerCase();
  const listed = detectors.limitedInventory(root).files;
  const rels = listed.map(function (f) { return f.rel; })
    .filter(function (rel) { return !detectors.isNonGamePath(rel); });
  const full = function (rel) { return path.join(root, rel); };
  const locs = [];
  function push(kind, p, detail) { locs.push({ kind: kind, path: p, detail: detail }); }

  if (lower.indexOf('faith') >= 0) {
    rels.forEach(function (rel) {
      if (/(^|\/)0001\.[a-z]{2}\.pac$/i.test(rel)) {
        push('faith-pac', full(rel),
          'Pacote de texto Faith Engine (PACK) por língua — tabelas .nxd (Nex) e diálogos .pzd (Panzer) dentro dele; precisa extrair.');
      }
    });
  } else if (lower.indexOf('re engine') >= 0) {
    rels.forEach(function (rel) {
      if (/(^|\/)re_chunk_\d+\.pak(\.patch_\d+\.pak)?$/i.test(rel)) {
        push('re-pak', full(rel),
          'Contêiner RE Engine (KPKA) — o texto mora nos .msg (GMSG) dentro dele, todas as línguas num arquivo só; precisa extrair.');
      }
    });
  } else if (lower.indexOf('unreal') >= 0) {
    const paksRel = firstRel(rels, /(^|\/)content\/paks\//i);
    if (paksRel) {
      push('paks', dirUpTo(root, paksRel, /^paks$/i),
        'Pacotes do jogo (.pak/.utoc/.ucas) — o texto mora dentro deles; precisa extrair.');
    } else {
      const contentRel = firstRel(rels, /(^|\/)content\//i);
      if (contentRel) {
        push('content', dirUpTo(root, contentRel, /^content$/i),
          'Pasta Content/ sem Paks — assets soltos (.uasset) com o texto dentro.');
      }
    }
    rels.forEach(function (rel) {
      if (/\.locres$/i.test(rel)) {
        push('locres', full(rel), 'Arquivo de localização Unreal — interface e menus.');
      }
    });
  } else if (lower.indexOf('unity') >= 0) {
    const dataRel = firstRel(rels, /^[^/]+_data\//i);
    if (dataRel) {
      push('data-dir', path.join(root, dataRel.split('/')[0]),
        'Pasta de dados do Unity — assets, configurações e textos.');
    }
    const ggmRel = firstRel(rels, /_data\/globalgamemanagers$/i);
    if (ggmRel) push('globalgamemanagers', full(ggmRel), 'Configuração global do Unity — traz a versão da engine.');
    rels.forEach(function (rel) {
      if (/\.assets$/i.test(rel)) {
        // B4: .assets é arquivo serializado Unity, NÃO AssetBundle.
        push('assets', full(rel), 'Arquivo serializado Unity (.assets) — textos/fontes podem estar dentro dele.');
      }
    });
    // B4: mesmo inventário de contêineres do scan completo — bundles
    // UnityFS por magia (sem extensão inclusive) e a pasta aa/.
    rels.forEach(function (rel) {
      const base = rel.split('/').pop();
      if (/\.(bundle|unity3d)$/i.test(base) ||
          (base.indexOf('.') === -1 && isUnityFsFile(root, rel))) {
        push('bundle', full(rel), 'AssetBundle UnityFS' +
          (base.indexOf('.') === -1 ? ' sem extensão' : '') +
          ' — textos podem estar dentro dele; precisa de extração.');
      }
    });
    const aaRel = firstRel(rels, /\/streamingassets\/aa\//i);
    if (aaRel) {
      push('addressables', dirUpTo(root, aaRel, /^aa$/i),
        'Addressables (aa/) — catálogo + bundles; StringTables de localização costumam morar aqui.');
    }
    const assemblyRel = firstRel(rels, /(^|\/)managed\/assembly-csharp\.dll$/i);
    if (assemblyRel) {
      push('assembly-csharp', full(assemblyRel),
        'Assembly-CSharp.dll (Mono) — campos/classes de localização podem morar no código.');
    }
    const saRel = firstRel(rels, /\/streamingassets\//i);
    if (saRel) {
      push('streamingassets', dirUpTo(root, saRel, /^streamingassets$/i),
        'Arquivos soltos do jogo — textos em JSON e outros formatos.');
    }
  } else if (lower.indexOf('godot') >= 0) {
    rels.forEach(function (rel) {
      if (/\.pck$/i.test(rel)) {
        push('pck', full(rel), 'Pacote Godot — o texto mora dentro dele.');
      }
    });
    rels.forEach(function (rel) {
      if (/\.(csv|po|translation)$/i.test(rel)) {
        push('text-file', full(rel), 'Arquivo de tradução solto.');
      }
    });
  } else if (lower.indexOf('ren') >= 0 && lower.indexOf('py') >= 0) {
    rels.forEach(function (rel) {
      if (/^game\/.+\.rpy$/i.test(rel)) {
        push('rpy', full(rel), 'Script Ren\'Py — diálogos em texto claro.');
      }
    });
    const tlRel = firstRel(rels, /^game\/tl\//i);
    if (tlRel) {
      push('tl', dirUpTo(root, tlRel, /^tl$/i),
        'Pasta de traduções do Ren\'Py (game/tl/).');
    }
    rels.forEach(function (rel) {
      if (/\.rpa$/i.test(rel)) {
        push('rpa', full(rel), 'Arquivo Ren\'Py — textos podem estar dentro dele.');
      }
    });
  } else if (lower.indexOf('rpg maker') >= 0) {
    const dataRel = firstRel(rels, /^www\/data\//i) || firstRel(rels, /^data\//i);
    if (dataRel) {
      const isWww = dataRel.split('/')[0] === 'www';
      const dirRel = isWww ? 'www/data' : 'data';
      const count = rels.filter(function (r) {
        return r.toLowerCase().indexOf(dirRel + '/') === 0 && /\.json$/i.test(r);
      }).length;
      push('data-json', path.join(root, dirRel),
        count + ' arquivo(s) JSON de dados do jogo (diálogos, itens, mapas).');
    }
  } else if (lower.indexOf('gamemaker') >= 0) {
    rels.forEach(function (rel) {
      if (/(^|\/)(data\.win|game\.(unx|droid|ios|wad))$/i.test(rel)) {
        push('data-win', full(rel), 'Arquivo de dados do GameMaker — o texto mora na tabela de strings (STRG).');
      }
    });
  } else if (lower.indexOf('construct') >= 0) {
    rels.forEach(function (rel) {
      if (/(^|\/)(data\.js|data\.json)$/i.test(rel)) {
        push('data-js', full(rel), 'Lógica/eventos exportados do Construct — texto dentro, frequentemente minificado.');
      }
    });
  } else if (lower.indexOf('tyrano') >= 0) {
    rels.forEach(function (rel) {
      if (/\.ks$/i.test(rel) && locs.length < 20) {
        push('ks', full(rel), 'Cenário TyranoScript — diálogos em texto claro (preservar [tags]).');
      }
    });
  } else if (lower.indexOf('kirikiri') >= 0) {
    rels.forEach(function (rel) {
      if (/\.xp3$/i.test(rel)) {
        push('xp3', full(rel), 'Arquivo KiriKiri — cenários .ks dentro (entradas podem ser criptografadas).');
      }
    });
  } else if (lower.indexOf('wolf') >= 0) {
    rels.forEach(function (rel) {
      if (/\.wolf$/i.test(rel)) {
        push('wolf', full(rel), 'Arquivo do Wolf RPG Editor — texto dentro (Shift-JIS comum).');
      }
    });
  } else if (lower.indexOf('source') >= 0) {
    rels.forEach(function (rel) {
      if (/(^|\/)resource\/[^/]+_[a-z]+\.txt$/i.test(rel)) {
        push('resource-txt', full(rel), 'Localização Valve (KeyValues) — um dos formatos mais simples de traduzir.');
      }
    });
  } else if (lower.indexOf('monogame') >= 0 || lower.indexOf('fna') >= 0 || lower.indexOf('xna') >= 0) {
    rels.forEach(function (rel) {
      if (/\.xnb$/i.test(rel) && locs.length < 20) {
        push('xnb', full(rel), 'Conteúdo compilado (Content Pipeline) — texto pode estar dentro.');
      }
    });
  } else if (lower.indexOf('love') >= 0 || lower.indexOf('löve') >= 0) {
    rels.forEach(function (rel) {
      if (/\.(lua|love)$/i.test(rel) && locs.length < 20) {
        push('lua', full(rel), 'Script LÖVE — texto claro em Lua (ou dentro do .love).');
      }
    });
  } else if (lower.indexOf('nscripter') >= 0) {
    rels.forEach(function (rel) {
      if (/(^|\/)(nscript\.dat|nscr_sec\.dat)$/i.test(rel) || /\.(nsa|ns2|ns3)$/i.test(rel)) {
        push('nscripter', full(rel), 'Script/arquivos NScripter — Shift-JIS comum.');
      }
    });
  } else if (lower.indexOf('neosphere') >= 0) {
    rels.forEach(function (rel) {
      if (/\.js$/i.test(rel) && locs.length < 20) {
        push('js', full(rel), 'Script neoSphere — texto claro.');
      }
    });
  } else {
    // Genérico: arquivos de texto soltos (máx. 20).
    rels.forEach(function (rel) {
      if (locs.length >= 20) return;
      if (TEXT_EXTS.indexOf(path.extname(rel).toLowerCase()) >= 0) {
        push('text-file', full(rel), 'Arquivo de texto — pode conter textos do jogo.');
      }
    });
  }
  return locs;
}

/* Recebe a lista de listInstalledGames (steam.js) e devolve cada jogo
   com a engine detectada (via detectGameEngine), para a aba Escanear
   listar "jogo — engine". Se a pasta do jogo não existir mais (jogo
   desinstalado, manifesto órfão), a engine fica 'Desconhecida' e o
   motivo vai para detectError — o jogo continua na lista. */
function detectInstalledGames(games) {
  return (games || []).map(function (g) {
    const out = {
      appid: g.appid,
      name: g.name,
      installdir: g.installdir,
      fullPath: g.fullPath
    };
    try {
      if (!g.fullPath || !isDir(path.resolve(g.fullPath))) {
        throw fail('no-folder', 'Pasta do jogo não encontrada: ' + (g.fullPath || '(nenhuma)'));
      }
      const d = detectGameEngine(g.fullPath);
      out.engine = d.engine;
      out.confidence = d.confidence;
      out.version = d.version;
      out.backend = d.backend;
      out.evidence = d.evidence;
      out.paths = d.paths;
      out.engineId = d.engineId;
      out.status = d.status;
      out.confidenceLevel = d.confidenceLevel;
      out.versionProbable = d.versionProbable;
      out.versionProbableSource = d.versionProbableSource;
      out.wrapper = d.wrapper;
      out.protection = d.protection;
      out.needsConfirmation = d.needsConfirmation;
      out.subfolderHints = d.subfolderHints;
    } catch (e) {
      out.engine = 'Desconhecida';
      out.confidence = 'baixa';
      out.version = null;
      out.backend = null;
      out.evidence = ['Não foi possível detectar a engine: ' + (e.message || String(e))];
      out.paths = null;
      out.detectError = (e && e.kind) || 'unknown';
    }
    return out;
  });
}

module.exports = {
  quickFileList: quickFileList,
  detectGameEngine: detectGameEngine,
  findTextLocations: findTextLocations,
  detectInstalledGames: detectInstalledGames
};

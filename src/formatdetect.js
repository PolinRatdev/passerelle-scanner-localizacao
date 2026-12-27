'use strict';
/* Detector de formato legado × Zen dos .uasset — Scanner de
   Localização (módulo puro, sem Electron).

   Por que existe (lição do jogo comercial completo, 19/12/2026): a rota de
   escrita de volta no Unreal depende do formato dos assets, e a rota
   errada quebra o jogo:
     - arquivo LEGADO começa com a tag 0x9E2A83C1 (little-endian);
     - chunk ZEN (IoStore) começa com 0x00000000.
   O UnrealPak espera arquivos Zen e crasha (assertion IsValid()) ao
   receber legados; o `retoc to-zen` quebra StringTables em UE 5.0
   (menu com <MISSING STRING TABLE ENTRY> mesmo no trio de controle
   com arquivos originais). A rota que funcionou: extrair os arquivos
   Zen ORIGINAIS (FModel), aplicar a tradução e empacotar com o
   UnrealReZen — sem passar pela conversão defeituosa.

   Este módulo só LÊ os primeiros bytes de cada .uasset (open/read,
   nunca o arquivo inteiro — a auditoria de 19/12 apontou o readHead
   que lia binários gigantes para espiar 4 KB) e devolve a rota
   recomendada em pt-BR claro. Nada aqui modifica o jogo. */

const fs = require('fs');
const path = require('path');

const LEGACY_TAG = 0x9e2a83c1;
const DEFAULT_MAX_FILES = 20000;
const DEFAULT_SAMPLE_LIMIT = 5;

/* Classifica UM .uasset pelos primeiros bytes.
   Devolve { format: 'legacy'|'zen'|'unknown'|'nao-uasset', filePath, size, reason }.
   Nunca lança: arquivo ausente, ilegível ou curto demais vira
   'unknown' com o motivo em pt-BR (quem chama decide o que mostrar;
   um arquivo ruim não pode derrubar a varredura da pasta inteira). */
function classifyUassetFile(filePath) {
  const result = { format: 'unknown', filePath: filePath, size: null, reason: '' };
  let fd = null;
  try {
    const st = fs.statSync(filePath);
    result.size = st.size;
    if (!st.isFile()) {
      result.reason = 'Não é um arquivo comum.';
      return result;
    }
    /* N6: guarda de extensão — contêiner (.pak/.utoc/.ucas) ou
       qualquer arquivo que não seja .uasset/.umap NÃO é classificado
       pelos primeiros bytes (um .pak começando com zeros viraria
       "zen" por acidente). Quem tem contêiner usa detectFolder. */
    const ext = path.extname(String(filePath)).toLowerCase();
    if (ext !== '.uasset' && ext !== '.umap') {
      result.format = 'nao-uasset';
      /* SF2 (Estudo 9): .pak nem sempre é Unreal — o da Capcom
         (RE Engine) começa com a magia KPKA. Chamar de Unreal e
         mandar repak/FModel é rota errada com confiança. */
      let reEnginePak = false;
      let faithPac = false;
      if (ext === '.pac' && st.size >= 4) {
        try {
          const fd4 = fs.openSync(filePath, 'r');
          const h4 = Buffer.alloc(4);
          faithPac = fs.readSync(fd4, h4, 0, 4, 0) === 4 &&
            h4.toString('latin1') === 'PACK';
          fs.closeSync(fd4);
        } catch (e) { /* segue genérico */ }
      }
      if (ext === '.pak' && st.size >= 4) {
        try {
          const fd2 = fs.openSync(filePath, 'r');
          const h = Buffer.alloc(4);
          reEnginePak = fs.readSync(fd2, h, 0, 4, 0) === 4 &&
            h.toString('latin1') === 'KPKA';
          fs.closeSync(fd2);
        } catch (e) { /* segue genérico */ }
      }
      result.reason = 'Não é .uasset/.umap (extensão "' + (ext || '(nenhuma)') +
        '"): esta classificação é só para asset solto. ' +
        (faithPac
          ? 'Isto é um .pac da Faith Engine (Square Enix, magia PACK) — NÃO é Unreal: repak/FModel não abrem. O texto mora nos .nxd (Nex) e .pzd (Panzer) dentro dos pacotes por língua.'
          : (reEnginePak
          ? 'Isto é um .pak da RE Engine (Capcom, magia KPKA) — NÃO é Unreal: repak/FModel não abrem. O texto mora nos .msg (GMSG) dentro dele.'
          : (ext === '.pak' || ext === '.utoc' || ext === '.ucas'
            ? 'Isto é um contêiner Unreal — use a detecção de pasta, que reconhece o contêiner IoStore/Zen.'
            : 'Confira se escolheu o arquivo certo.')));
      return result;
    }
    if (st.size < 4) {
      result.reason = 'Arquivo curto demais (' + st.size + ' byte(s)) para ter a assinatura de formato.';
      return result;
    }
    fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(4);
    const read = fs.readSync(fd, head, 0, 4, 0);
    if (read < 4) {
      result.reason = 'Não consegui ler os 4 primeiros bytes (li ' + read + ').';
      return result;
    }
    const tag = head.readUInt32LE(0);
    if (tag === LEGACY_TAG) {
      result.format = 'legacy';
      result.reason = 'Começa com a tag legada 0x9E2A83C1.';
    } else if (tag === 0x00000000 && st.size > 16) {
      result.format = 'zen';
      result.reason = 'Começa com 0x00000000 e tem mais de 16 bytes: chunk Zen (IoStore).';
    } else if (tag === 0x00000000) {
      result.reason = 'Começa com zeros, mas é curto demais (' + st.size + ' bytes) para ser um chunk Zen de verdade.';
    } else {
      result.reason = 'Assinatura 0x' + tag.toString(16).toUpperCase().padStart(8, '0') +
        ' não é nem a tag legada nem o início de um chunk Zen.';
    }
    return result;
  } catch (e) {
    result.reason = 'Não consegui ler o arquivo: ' + (e && e.message ? e.message : String(e));
    return result;
  } finally {
    if (fd !== null) { try { fs.closeSync(fd); } catch (e) { /* ignora */ } }
  }
}

/* W6/W7: contêiner que NÃO é o jogo — .pak de locale/recurso do CEF
   (Engine/.../CEF3/...), redistribuível da Steam (_CommonRedist/),
   CrashReportClient e Engine/Programs/. No gabarito Wanderstop eram
   58 .pak do CEF contados como contêiner do jogo. */
function isExcludedContainerPath(rel) {
  const norm = String(rel == null ? '' : rel).replace(/\\/g, '/')
    .replace(/^\.\//, '').toLowerCase();
  if (!norm) return false;
  if (/(^|\/)crashreportclient(\/|[-_.]|$)/.test(norm)) return true;
  if (/(^|\/)engine\/programs\//.test(norm)) return true;
  if (/(^|\/)engine\/extras\/redist(\/|$)/.test(norm)) return true;
  if (/(^|\/)_commonredist(\/|$)/.test(norm)) return true;
  if (/(^|\/)cef3(\/|$)/.test(norm)) return true;
  return false;
}

/* Rota recomendada para cada situação, em pt-BR claro, com os avisos
   das lições. Texto pensado para quem não sabe o que é Zen: diz o
   que foi achado, o que fazer e o que NÃO fazer.
   W6: rota por GERAÇÃO — legado com .pak e sem IoStore é UE4 legado
   (repak/FModel + AES + assinatura), sem narrativa Zen/UE5; legado
   solto sem contêiner tem origem incerta e os dois ramos são
   condicionais. opts: { generation, pakProtection: {level, notes} }. */
function buildRoute(counts, containers, opts) {
  opts = opts || {};
  const legacy = counts.legacy, zen = counts.zen, unknown = counts.unknown;
  const cont = containers || { utoc: 0, ucas: 0, pak: 0 };
  const hasIoStore = cont.utoc > 0 || cont.ucas > 0;
  /* SF2 (Estudo 9): .pak com magia KPKA é RE Engine (Capcom), não
     Unreal legado — sem esta guarda a rota mandava repak/FModel
     num contêiner que eles não abrem. */
  /* FF2 (Estudo 10): .pac com magia PACK é Faith Engine (Square
     Enix), não Unreal — sem esta guarda a pasta da demo caía em
     "nenhum .uasset reconhecido" com 14 pacotes de texto na frente. */
  if (cont.faithPac > 0 && !hasIoStore && legacy === 0 && zen === 0 &&
      !(cont.reEnginePak > 0)) {
    return {
      kind: 'faith-pac',
      title: 'Contêiner Faith Engine (Square Enix) — não é Unreal',
      steps: [
        'Achei ' + cont.faithPac + ' .pac com magia PACK (data/NNNN.pac): é o contêiner da Faith Engine. O texto mora nos pacotes por língua (0001.<código>.pac: tabelas .nxd Nex + diálogos .pzd Panzer); a voz, em pacotes separados (0002.<código>.pac).',
        'Extraia os .nxd/.pzd do pacote da língua (índice com nomes em XOR do formato, dados em chunks GDeflate) e conte linhas preenchidas × vazias por língua antes de traduzir.',
        'Faça um pacote .diff.pac de controle com os arquivos originais e confirme que o jogo abre antes de aplicar a tradução.'
      ],
      warnings: [
        'Não use repak/FModel/UnrealReZen aqui: são ferramentas Unreal e não abrem .pac PACK.',
        'Pacote de língua presente não é língua traduzida: pb = pt-BR, ls = espanhol latino-americano, cs/ct = chinês simplificado/tradicional — e voz só existe para parte das línguas de texto.'
      ]
    };
  }
  if (cont.reEnginePak > 0 && !hasIoStore && legacy === 0 && zen === 0) {
    return {
      kind: 're-engine-pak',
      title: 'Contêiner RE Engine (Capcom) — não é Unreal',
      steps: [
        'Achei ' + cont.reEnginePak + ' .pak com magia KPKA (re_chunk_*.pak): é o contêiner da RE Engine. O texto mora nos arquivos .msg (GMSG) dentro dele, todas as línguas num arquivo só.',
        'Extraia os .msg do .pak (índice em claro, entradas deflate cru/armazenadas) e decodifique o pool de strings (UTF-16 com XOR encadeado) antes de traduzir.',
        'Faça um patch .pak de controle com os arquivos originais e confirme que o jogo abre antes de aplicar a tradução.'
      ],
      warnings: [
        'Não use repak/FModel/UnrealReZen aqui: são ferramentas Unreal e não abrem .pak KPKA.',
        'Slot de língua presente no .msg não é língua traduzida: conte preenchidas × vazias por língua antes de estimar esforço.'
      ]
    };
  }
  /* N6: contêiner IoStore na pasta É prova de Zen — afirmar a rota
     mesmo sem nenhum .uasset solto, em vez de "nenhum .uasset /
     confira a pasta" na pasta certa (dogfooding jogo comercial). */
  if (hasIoStore && legacy === 0 && zen === 0) {
    const trio = cont.utoc > 0 && cont.ucas > 0;
    return {
      kind: 'iostore-container',
      title: 'Contêiner IoStore (Zen) nesta pasta — rota FModel → UnrealReZen',
      steps: [
        'Achei ' + cont.utoc + ' .utoc e ' + cont.ucas + ' .ucas' +
          (cont.pak > 0 ? ' (e ' + cont.pak + ' .pak acompanhante)' : '') +
          ': isto é o contêiner IoStore/Zen do jogo, onde os assets e textos moram — não há .uasset solto para classificar nesta pasta, e está tudo certo com a pasta.',
        'Extraia os arquivos Zen ORIGINAIS com o FModel (ferramenta externa, GPL — baixe na página oficial), declarando a versão do Unreal do jogo.',
        'Aplique a tradução nos arquivos Zen extraídos e empacote o resultado com o UnrealReZen.',
        'Faça um patch de controle com os arquivos originais e confirme que o jogo abre e os menus aparecem antes de aplicar a tradução.'
      ],
      warnings: [
        trio
          ? 'O trio .pak + .utoc + .ucas anda junto: guarde cópia dos originais antes de qualquer pacote.'
          : 'Contêiner incompleto nesta pasta: falta o par ' +
            (cont.utoc > 0 ? '.ucas' : '.utoc') +
            ' — confira se a pasta é mesmo a Content/Paks completa do jogo.',
        'Não converta Zen para legado e de volta sem necessidade: o retoc to-zen quebra StringTables em UE 5.0.',
        unknown > 0
          ? unknown + ' .uasset solto(s) não foram reconhecidos (nem legado, nem Zen) — confira as amostras antes de seguir.'
          : 'Este detector só reconhece e recomenda: nada foi extraído nem modificado.'
      ]
    };
  }
  if (legacy > 0 && zen > 0) {
    return {
      kind: 'mixed',
      title: 'Pasta mista: arquivos legados e Zen juntos',
      steps: [
        'Separe os dois grupos antes de qualquer empacotamento: legado e Zen não vão no mesmo pacote.',
        'Para os arquivos Zen originais: extraia com o FModel, aplique a tradução e empacote com o UnrealReZen.',
        'Para os arquivos legados: trate como leitura/extração; a escrita de volta segura é voltar aos Zen originais do jogo (FModel) e empacotar com o UnrealReZen.',
        'Teste cada grupo separado no jogo antes de juntar o resultado.'
      ],
      warnings: [
        'Não mande arquivo legado para o UnrealPak: ele espera arquivos Zen e crasha (assertion IsValid()).',
        'O retoc to-zen quebra StringTables em UE 5.0 — se usar, faça sempre um patch de controle com os arquivos originais antes de confiar.',
        unknown > 0
          ? unknown + ' arquivo(s) não foram reconhecidos (nem legado, nem Zen) — confira as amostras antes de seguir.'
          : 'Confira se a mistura não é resto de uma extração anterior misturada com o jogo atual.'
      ]
    };
  }
  if (legacy > 0) {
    /* W6: .pak clássico presente e nenhum IoStore ⇒ geração legada
       (UE4): a rota é repak/FModel sobre o .pak, com chave AES se
       cifrado e patch de controle convivendo com a assinatura .sig.
       Nada de Zen/UnrealReZen/UE5 onde não há IoStore. */
    if (cont.pak > 0 && !hasIoStore) {
      const prot = opts.pakProtection || {};
      const protNotes = (prot.notes || []).slice();
      return {
        kind: 'legacy',
        title: 'Arquivos legados de .pak clássico (geração UE4, sem IoStore)',
        steps: [
          'Achei ' + cont.pak + ' .pak clássico(s) e nenhum .utoc/.ucas nesta pasta: é o contêiner legado do Unreal, sem IoStore — a rota é sobre o .pak clássico.',
          'Extraia os textos do .pak com repak ou FModel (ferramentas externas), declarando a versão do Unreal do jogo' +
            (prot.level === 'criptografado'
              ? ' — este contêiner está cifrado: sem a chave AES a extração não abre.'
              : '.'),
          'Aplique a tradução e empacote um patch .pak de controle (arquivos originais, sem tradução) antes do patch traduzido; confirme que o jogo abre e os menus aparecem.' +
            (protNotes.some(function (n) { return /assinad/i.test(n); })
              ? ' Há .sig de assinatura: o patch precisa conviver com ela.'
              : '')
        ],
        warnings: protNotes.concat([
          unknown > 0
            ? unknown + ' arquivo(s) não foram reconhecidos (nem legado, nem Zen) — confira as amostras antes de seguir.'
            : 'Guarde cópia do .pak (e do .sig, se houver) originais antes de qualquer patch.'
        ])
      };
    }
    /* Legado solto sem contêiner nesta pasta: a origem NÃO está
       provada. Pode ser extração de .pak clássico (UE4) ou conversão
       do retoc a partir de um jogo IoStore (lição de um jogo comercial) — os
       dois ramos são condicionais, sem afirmar Zen sem prova. */
    return {
      kind: 'legacy',
      title: 'Arquivos legados (formato clássico) — origem a confirmar',
      steps: [
        'Estes arquivos servem para ler/extrair os textos. Sem .pak/.utoc/.ucas nesta pasta, não dá para afirmar de qual contêiner eles vieram.',
        'Se vieram de um .pak clássico (jogo UE4 legado): a rota é repak/FModel sobre o .pak original, com chave AES se o contêiner for cifrado, e patch .pak de controle (convivendo com o .sig, se houver).',
        'Se vieram de conversão do retoc a partir de um jogo IoStore: para escrever de volta, extraia os arquivos Zen ORIGINAIS do jogo com o FModel, aplique a tradução neles e empacote com o UnrealReZen.',
        'Antes de confiar em qualquer pacote, faça um patch de controle (arquivos originais, sem tradução) e confirme que o jogo abre e os menus aparecem.'
      ],
      warnings: [
        'Não use o UnrealPak com arquivos legados de um jogo IoStore: ele espera arquivos Zen e crasha (assertion IsValid()).',
        'O retoc to-zen quebra StringTables em UE 5.0 (menu com <MISSING STRING TABLE ENTRY>) — sempre faça o patch de controle antes.',
        unknown > 0
          ? unknown + ' arquivo(s) não foram reconhecidos (nem legado, nem Zen) — confira as amostras antes de seguir.'
          : 'Confira a pasta do jogo instalado: é o contêiner de lá (.pak clássico ou IoStore) que decide a rota, não esta pasta extraída.'
      ]
    };
  }
  if (zen > 0) {
    return {
      kind: 'zen',
      title: 'Arquivos Zen (IoStore) — o formato original do jogo',
      steps: [
        'Estes são os arquivos no formato que o jogo usa: é neles que a tradução deve ser aplicada.',
        'Extraia/edite com o FModel (ferramenta externa, GPL — baixe na página oficial) e empacote o resultado com o UnrealReZen ou com o UnrealPak.',
        'Faça um patch de controle com os arquivos originais e confirme que o jogo abre antes de aplicar a tradução.'
      ],
      warnings: [
        'O UnrealReZen é experimental (v1.0, de 2024) e só é usado como chamada externa — confira o pacote no jogo antes de distribuir.',
        'Não converta Zen para legado e de volta sem necessidade: cada conversão é uma chance de quebrar StringTable.',
        unknown > 0
          ? unknown + ' arquivo(s) não foram reconhecidos (nem legado, nem Zen) — confira as amostras antes de seguir.'
          : 'Guarde uma cópia dos arquivos Zen originais: eles são a base de qualquer nova tentativa.'
      ]
    };
  }
  return {
    kind: 'none',
    title: cont.pak > 0
      ? 'Sem .uasset solto e sem contêiner IoStore — só .pak nesta pasta'
      : 'Nenhum .uasset reconhecido nesta pasta',
    steps: cont.pak > 0 ? [
      /* W6: só .pak clássico, sem IoStore ⇒ rota legada UE4. */
      'Achei ' + cont.pak + ' .pak clássico(s) e nenhum .utoc/.ucas: contêiner legado do Unreal (geração UE4), sem IoStore/Zen nesta pasta.',
      'Extraia os textos do .pak com repak ou FModel (ferramentas externas), declarando a versão do Unreal do jogo' +
        ((opts.pakProtection && opts.pakProtection.level === 'criptografado')
          ? ' — este contêiner está cifrado: sem a chave AES a extração não abre.'
          : ' — se o contêiner for cifrado, a extração precisa da chave AES.'),
      'Empacote um patch .pak de controle (arquivos originais) antes do traduzido, convivendo com o .sig de assinatura se houver, e confirme que o jogo abre.'
    ] : [
      'Confira se a pasta escolhida é mesmo a do jogo (ou a pasta extraída dele): os .uasset costumam morar dentro do contêiner IoStore (.utoc/.ucas) ou do .pak, não soltos na pasta de instalação.',
      'Se o jogo é Unreal com IoStore, extraia primeiro os arquivos Zen originais com o FModel e rode esta detecção na pasta extraída.',
      'Se não é Unreal, este detector não se aplica: use a aba da engine do jogo para extrair os textos.'
    ],
    warnings: [
      unknown > 0
        ? 'Achei .uasset, mas nenhum com assinatura legada ou Zen — podem ser arquivos truncados, criptografados ou de outro formato. Veja as amostras.'
        : 'Sem .uasset não há o que classificar: nada foi modificado.'
    ]
  };
}

/* Varre uma pasta (recursivo) classificando só os .uasset.
   options: { maxFiles? (teto de arquivos examinados, padrão 20000),
              sampleLimit? (amostras por formato, padrão 5),
              generation?, pakProtection? (rota por geração, W6) }
   Devolve { ok, folder, total, legacy, zen, unknown, truncated,
             containers: {utoc, ucas, pak, total}, excludedContainers,
             iostore, samples: {legacy:[], zen:[], unknown:[],
             containers:[]}, route } — contêiner IoStore na pasta
             afirma Zen (rota 'iostore-container') mesmo sem .uasset
             solto. W6/W7: .pak do CEF, _CommonRedist/, CrashReportClient
             e Engine/Programs/ fora da contagem, declarados em
             excludedContainers (nunca escondidos em silêncio).
   Pasta inexistente/ilegível: { ok:false, message, ...contagens 0,
   route 'none' } — nunca lança, para a tela mostrar o motivo.
   `truncated: true` quando o teto cortou a varredura (contagens são
   do que foi examinado, não da pasta inteira — dizer isso importa). */
function detectFolder(folder, options) {
  options = options || {};
  const maxFiles = options.maxFiles > 0 ? Math.floor(options.maxFiles) : DEFAULT_MAX_FILES;
  const sampleLimit = options.sampleLimit >= 0 ? Math.floor(options.sampleLimit) : DEFAULT_SAMPLE_LIMIT;
  const counts = { legacy: 0, zen: 0, unknown: 0 };
  const containers = { utoc: 0, ucas: 0, pak: 0, pac: 0, reEnginePak: 0, faithPac: 0, total: 0 };
  let excludedContainers = 0;
  const samples = { legacy: [], zen: [], unknown: [], containers: [] };
  let total = 0;
  let truncated = false;

  function finish(ok, message) {
    const out = {
      ok: ok,
      folder: folder,
      total: total,
      legacy: counts.legacy,
      zen: counts.zen,
      unknown: counts.unknown,
      /* N6 (aditivo): contêineres achados na mesma varredura.
         iostore=true afirma Zen mesmo com total de .uasset = 0. */
      containers: containers,
      excludedContainers: excludedContainers,
      iostore: containers.utoc > 0 || containers.ucas > 0,
      truncated: truncated,
      samples: samples,
      route: buildRoute(counts, containers, options)
    };
    if (message) out.message = message;
    return out;
  }

  if (!folder || typeof folder !== 'string') {
    return finish(false, 'Nenhuma pasta foi escolhida para detectar o formato.');
  }
  let rootStat;
  try {
    rootStat = fs.statSync(folder);
  } catch (e) {
    return finish(false, 'Não achei a pasta "' + folder + '". Confira o caminho e tente de novo.');
  }
  if (!rootStat.isDirectory()) {
    return finish(false, '"' + folder + '" não é uma pasta. Escolha a pasta do jogo ou a pasta extraída dele.');
  }

  /* Pilha explícita em vez de recursão: pasta de jogo pode ser funda
     e a recursão estouraria a pilha; a ordem alfabética mantém as
     amostras estáveis entre execuções. */
  const stack = [folder];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      continue; /* pasta sem permissão: pula, não derruba a varredura */
    }
    entries.sort(function (a, b) { return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0); });
    /* Empilha subpastas ao contrário para visitar em ordem alfabética. */
    for (let i = entries.length - 1; i >= 0; i--) {
      if (entries[i].isDirectory()) stack.push(path.join(dir, entries[i].name));
    }
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      /* N6: contêiner conta na mesma passagem (recursiva). W6/W7: o
         do CrashReportClient / Engine/Programs, os .pak de locale do
         CEF e o _CommonRedist/ não são o jogo — fora da contagem,
         declarados em excludedContainers. */
      const relEntry = path.relative(folder, path.join(dir, entry.name))
        .split(path.sep).join('/');
      const contExt = /\.(utoc|ucas|pak|pac)$/i.exec(entry.name);
      if (contExt) {
        if (isExcludedContainerPath(relEntry)) {
          excludedContainers++;
        } else {
          containers[contExt[1].toLowerCase()]++;
          containers.total++;
          /* SF2: magia KPKA no início distingue .pak RE Engine de
             .pak Unreal (que guarda a magia no rodapé). */
          if (contExt[1].toLowerCase() === 'pac') {
            /* FF2: magia PACK no início distingue .pac Faith Engine. */
            try {
              const fd5 = fs.openSync(path.join(dir, entry.name), 'r');
              const h5 = Buffer.alloc(4);
              if (fs.readSync(fd5, h5, 0, 4, 0) === 4 &&
                  h5.toString('latin1') === 'PACK') containers.faithPac++;
              fs.closeSync(fd5);
            } catch (e) { /* ilegível: conta só como .pac */ }
          }
          if (contExt[1].toLowerCase() === 'pak') {
            try {
              const fd3 = fs.openSync(path.join(dir, entry.name), 'r');
              const h3 = Buffer.alloc(4);
              if (fs.readSync(fd3, h3, 0, 4, 0) === 4 &&
                  h3.toString('latin1') === 'KPKA') containers.reEnginePak++;
              fs.closeSync(fd3);
            } catch (e) { /* ilegível: conta só como .pak */ }
          }
          if (samples.containers.length < sampleLimit) {
            samples.containers.push(relEntry);
          }
        }
        continue;
      }
      if (!/\.uasset$/i.test(entry.name)) continue;
      if (isExcludedContainerPath(relEntry)) continue;
      if (total >= maxFiles) { truncated = true; continue; }
      const full = path.join(dir, entry.name);
      const c = classifyUassetFile(full);
      total++;
      counts[c.format]++;
      if (samples[c.format].length < sampleLimit) {
        samples[c.format].push(path.relative(folder, full).split(path.sep).join('/'));
      }
    }
    if (truncated && total >= maxFiles) {
      /* Já cortou: não precisa continuar andando pela pasta inteira,
         mas o aviso de corte precisa ser verdade — e é, porque sobrou
         arquivo .uasset sem examinar. */
      break;
    }
  }
  return finish(true);
}

module.exports = {
  LEGACY_TAG: LEGACY_TAG,
  DEFAULT_MAX_FILES: DEFAULT_MAX_FILES,
  classifyUassetFile: classifyUassetFile,
  detectFolder: detectFolder,
  buildRoute: buildRoute,
  isExcludedContainerPath: isExcludedContainerPath
};

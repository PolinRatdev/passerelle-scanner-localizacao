'use strict';
/* Gerenciador de ferramentas externas — Passerelle v2.0.0
   (o motor da nova aba ⚙️ Configuração).
   O scanner usa programas de terceiros para ler e desempacotar os
   arquivos dos jogos (retoc, repak, UE4TextExtractor, UEExtractor…).
   Este módulo é o registro e o instalador dessas ferramentas, em Node
   puro, sem Electron:
     - TOOLS: o registro — cada ferramenta com repo oficial, licença,
       padrão do asset Windows na release e onde ela mora no app;
     - toolStatus/listToolsStatus/findToolExe: o que está instalado;
     - resolveReleaseAsset/downloadTool: baixar da release oficial no
       GitHub (com conferência de SHA-256 quando publicado);
     - installToolFromZip: instalar a partir de um ZIP que o usuário
       já baixou; removeTool: desinstalar.
   REGRAS DE LICENÇA (valem para o registro inteiro):
     - Ferramentas GPL-3.0 (FModel, unrpa) são SÓ chamada externa:
       o campo `embeddable` é false, `autoDownload` é false — o app
       NUNCA copia código delas para dentro, NUNCA embute o binário
       GPL no ZIP do scanner e NUNCA baixa o binário sozinho. O
       usuário baixa manualmente na página oficial e o gerenciador
       só LOCALIZA o executável (tools/<subdir>/<exe>).
     - O caminho Mod Loader (Reloaded-II / UnrealEssentials / UTOC
       Extractor) foi ABANDONADO e NÃO entra neste registro — o UTOC
       Extractor não é gerenciado aqui.
     - Ferramentas sem licença permissiva confirmada (licença
       desconhecida ou não declarada) também levam `embeddable:
       false` até alguém confirmar a licença no repo oficial.
   VERIFICAÇÃO (API pública do GitHub, sem token, em 2026-11-17):
   retoc MIT v0.1.5 (2026-01-02); repak v0.2.3 (2026-01-02, licença
   dupla MIT + Apache-2.0); UE4TextExtractor 0.25 (2025-06-18 — todas
   as releases são pré-releases, por isso /releases/latest devolve
   404 e o gerenciador cai para a lista de releases; o asset é o
   .exe solto, sem ZIP nem .sha256 publicado; licença MIT NON-AI,
   confirmada no arquivo LICENSE que acompanha o .exe embutido);
   UEExtractor MIT v.1.0.8.8 (2026-10-30); FModel GPL-3.0, tag
   nov-2026 (2026-10-31); AssetStudio MIT v0.16.47 (2022-06-16);
   UnityPy MIT, sem releases no GitHub (distribuído via PyPI);
   GDRE Tools MIT, estável v2.7.4 (2026-10-11 — a mais nova,
   v2.8.0-beta.2, é pré-release); UnRen MIT v0.5 (2019-09-30, script,
   sem binário Windows); unrpyc v2.0.4 (2026-02-24, licença NÃO
   declarada no repo — por isso `verified: false`); unrpa GPL-3.0
   v2.3.0 (2019-12-24); IoStorePackager (Narknon) sem releases e sem
   licença declarada — externa, Windows-only, sem download
   automático (é só uma interface gráfica do UnrealPak e exige o
   Unreal Engine instalado).
   `verified: false` + `lastKnownVersion: null` significa "não
   consegui confirmar" — o gerenciador NUNCA inventa versão.
   Registro de 19/12/2026 (lições do jogo comercial completo): UnrealReZen
   GPL-3.0, experimental — empacota IoStore a partir dos arquivos Zen
   originais extraídos com o FModel. Só chamada externa: nunca
   embutido, nunca baixado sozinho (mesma regra do FModel).
   Atualização de 20/12/2026 (dogfooding da rota jogo comercial): o registro
   do UnrealReZen aponta para o fork atual Nuked88/UnrealReZen (o
   repositório original rm-NoobInCoding, v1.0 de 2024, é só a origem
   histórica — nenhum link de download aponta para ele). A versão da
   release atual do fork NÃO foi verificada aqui, por isso
   `verified: false` + `lastKnownVersion: null`. Pré-requisitos .NET
   declarados no campo `prerequisites` (UnrealReZen: .NET 8 Runtime
   x64; FModel: .NET 10 Windows Desktop Runtime x64 provável;
   UEExtractor: .NET 10 Runtime x64) — só registro e link oficial da
   Microsoft, o app não baixa nem instala runtime nenhum.
   Os testes usam fetch/download/spawn mockados; a rede real só é
   usada aqui (API pública do GitHub) e nunca nos testes.
   DOIS DIRETÓRIOS (v4.0.0, pesquisa do instalador 20/12/2026 §6):
   ferramentas EMUTIDAS moram dentro do app (somente leitura — em
   Program Files nem daria para escrever) e ferramentas BAIXADAS ou
   colocadas manualmente pelo usuário (incl. as GPL) moram em
   userData/tools (gravável, sobrevive a upgrade). Busca: primeiro a
   do usuário (a versão que ele baixou/atualizou), depois a embutida.
   Download, instalação por ZIP e remoção mexem SÓ na pasta do
   usuário — a embutida nunca é apagada nem sobrescrita. Quem liga
   os dois diretórios é o main.js, via init({ appDir, userDataDir })
   na abertura; sem init, o comportamento é o antigo (tudo em
   <appDir>/tools), para testes e uso fora do Electron. */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const childProcess = require('child_process');

/* ---------- Dois diretórios de ferramentas (v4.0.0) ----------
   configured.bundledToolsDir: embutidas, somente leitura (dentro do
   app). configured.userToolsDir: do usuário, gravável (userData/tools).
   API para o main.js:
     init({ appDir, userDataDir })  — na abertura do app; deriva
       bundled=<appDir>/tools e user=<userDataDir>/tools. Aceita
       também { bundledToolsDir, userToolsDir } explícitos, e null
       num campo para limpar a configuração daquele campo.
     setUserToolsDir(dir)           — troca só a pasta do usuário.
     getToolsDirs(appDir)           — { bundledToolsDir, userToolsDir,
       userToolsConfigured } resolvidos.
     ensureUserToolsDir(appDir)     — cria a pasta do usuário se não
       existir e devolve o caminho (é ela que o botão "abrir pasta
       das ferramentas" deve abrir). Lança se não conseguir criar.
   Sem configuração, userToolsDir cai para <appDir>/tools (o
   comportamento antigo) e userToolsConfigured=false. */
const configured = { bundledToolsDir: null, userToolsDir: null };

function init(opts) {
  opts = opts || {};
  if (opts.bundledToolsDir !== undefined) {
    configured.bundledToolsDir = opts.bundledToolsDir ? path.resolve(opts.bundledToolsDir) : null;
  } else if (opts.appDir) {
    configured.bundledToolsDir = path.join(path.resolve(opts.appDir), 'tools');
  }
  if (opts.userToolsDir !== undefined) {
    configured.userToolsDir = opts.userToolsDir ? path.resolve(opts.userToolsDir) : null;
  } else if (opts.userDataDir) {
    configured.userToolsDir = path.join(path.resolve(opts.userDataDir), 'tools');
  }
  return getToolsDirs(opts.appDir);
}

function setUserToolsDir(dir) {
  configured.userToolsDir = dir ? path.resolve(dir) : null;
  return configured.userToolsDir;
}

function getToolsDirs(appDir) {
  const bundledToolsDir = configured.bundledToolsDir ||
    (appDir ? path.join(path.resolve(appDir), 'tools') : null);
  const userToolsDir = configured.userToolsDir || bundledToolsDir;
  return {
    bundledToolsDir: bundledToolsDir,
    userToolsDir: userToolsDir,
    userToolsConfigured: !!configured.userToolsDir
  };
}

function ensureUserToolsDir(appDir) {
  const dir = getToolsDirs(appDir).userToolsDir;
  if (!dir) throw toolError('no-user-tools-dir',
    'Pasta de ferramentas do usuário não configurada (main.js precisa chamar toolmanager.init).');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/* ---------- Registro das ferramentas ----------
   Campos: id, name, family, license, licenseUrl, repo, releasesUrl,
   assetPattern (regex do asset Windows na release — null quando a
   release não publica pacote Windows), exeName (null quando não há
   executável — biblioteca Python, por exemplo), installSubdir,
   purpose (pt-BR, 1 linha), homepage, embeddable (pode ir no ZIP do
   app?), autoDownload (o app pode baixar sozinho da release
   oficial?), verified (release + licença confirmadas na API pública),
   lastKnownVersion / lastKnownPublishedAt (última versão confirmada;
   null quando não confirmada), sha256 (SHA-256 conhecido do asset
   oficial, quando publicado ou conferido — null quando não há),
   prerequisites (opcional: lista de { name, url, note } com o que a
   ferramenta pode pedir para abrir — ex.: runtime .NET — e a página
   oficial de onde baixar; só declaração, o app nunca baixa/instala
   pré-requisito), notes (ressalva em pt-BR, quando houver; quando há
   pré-requisito, ele também aparece resumido aqui, porque é a notes
   que a aba Configuração mostra hoje). */
const TOOLS = [
  {
    id: 'retoc', name: 'retoc', family: 'unreal', license: 'MIT',
    licenseUrl: 'https://github.com/trumank/retoc/blob/HEAD/LICENSE',
    repo: 'trumank/retoc', releasesUrl: 'https://github.com/trumank/retoc/releases',
    assetPattern: /^retoc_cli-x86_64-pc-windows-msvc\.zip$/,
    exeName: 'retoc.exe', installSubdir: 'retoc',
    purpose: 'Converter contêineres IoStore (.utoc/.ucas) para .pak legado.',
    homepage: 'https://github.com/trumank/retoc',
    embeddable: true, autoDownload: true, verified: true,
    lastKnownVersion: '0.1.5', lastKnownPublishedAt: '2026-01-02T19:01:52Z',
    sha256: 'cc036b06ad3bdcf7003690b00d82719980c374e48a95bf0654f9959148d263aa',
    notes: ''
  },
  {
    id: 'repak', name: 'repak', family: 'unreal', license: 'MIT/Apache-2.0',
    licenseUrl: 'https://github.com/trumank/repak/blob/HEAD/LICENSE-MIT',
    repo: 'trumank/repak', releasesUrl: 'https://github.com/trumank/repak/releases',
    assetPattern: /^repak_cli-x86_64-pc-windows-msvc\.zip$/,
    exeName: 'repak.exe', installSubdir: 'repak',
    purpose: 'Desempacotar arquivos .pak legados do Unreal Engine.',
    homepage: 'https://github.com/trumank/repak',
    embeddable: true, autoDownload: true, verified: true,
    lastKnownVersion: '0.2.3', lastKnownPublishedAt: '2026-01-02T03:14:46Z',
    sha256: '6720d602144d75df477a99d5bedb6ea780997546afc335901d4937cafeaa73fa',
    notes: ''
  },
  {
    id: 'textextractor', name: 'UE4TextExtractor', family: 'unreal', license: 'MIT NON-AI',
    licenseUrl: 'https://github.com/VD42/UE4TextExtractor/blob/HEAD/LICENSE',
    repo: 'VD42/UE4TextExtractor', releasesUrl: 'https://github.com/VD42/UE4TextExtractor/releases',
    assetPattern: /^UE4TextExtractor\.exe$/,
    exeName: 'UE4TextExtractor.exe', installSubdir: 'UE4TextExtractor',
    purpose: 'Ler os textos localizáveis dos arquivos .uasset/.uexp/.umap.',
    homepage: 'https://github.com/VD42/UE4TextExtractor',
    embeddable: true, autoDownload: true, verified: true,
    lastKnownVersion: '0.25', lastKnownPublishedAt: '2025-06-18T10:46:19Z',
    sha256: '2797b731997bf4284d32d1dc7d07579c32fc51acfe2c2fef1092e24363f6b073',
    notes: 'A release é pré-release e o asset é o .exe solto (sem ZIP). A licença proíbe usar a ferramenta para treinar modelos de IA.'
  },
  {
    id: 'ueextractor', name: 'UEExtractor', family: 'unreal', license: 'MIT',
    licenseUrl: 'https://github.com/SolicenTEAM/UEExtractor/blob/HEAD/LICENSE',
    repo: 'SolicenTEAM/UEExtractor', releasesUrl: 'https://github.com/SolicenTEAM/UEExtractor/releases',
    assetPattern: /^UEExtractor\.zip$/,
    exeName: 'UEExtractor.exe', installSubdir: 'UEExtractor',
    purpose: 'Extrair os textos dos .locres, DataTables e StringTables do jogo.',
    homepage: 'https://solicenteam.github.io/UEExtractor/',
    embeddable: true, autoDownload: true, verified: true,
    lastKnownVersion: '1.0.8.8', lastKnownPublishedAt: '2026-10-30T01:42:09Z',
    sha256: '8f76b455553e9a75c4070eae68eb95f24f461934f0769ed36b8505b5e4dbce93',
    prerequisites: [
      { name: '.NET 10 Runtime x64', url: 'https://dotnet.microsoft.com/pt-br/download/dotnet/10.0', note: 'só se pedir ao abrir — não instalar por precaução' }
    ],
    notes: 'Precisa do .NET 10 instalado no Windows (framework-dependent). Pré-requisito: .NET 10 Runtime x64 — só se pedir ao abrir, não instalar por precaução.'
  },
  {
    id: 'fmodel', name: 'FModel', family: 'unreal', license: 'GPL-3.0',
    licenseUrl: 'https://github.com/4sval/FModel/blob/HEAD/LICENSE',
    repo: '4sval/FModel', releasesUrl: 'https://github.com/4sval/FModel/releases',
    assetPattern: /^FModel\.zip$/,
    exeName: 'FModel.exe', installSubdir: 'FModel',
    purpose: 'Explorar os arquivos do jogo (assets, textos e referências) com interface gráfica.',
    homepage: 'https://fmodel.app',
    embeddable: false, autoDownload: false, verified: true,
    lastKnownVersion: 'nov-2026', lastKnownPublishedAt: '2026-10-31T16:43:11Z',
    sha256: null,
    prerequisites: [
      { name: '.NET 10 Windows Desktop Runtime x64', url: 'https://dotnet.microsoft.com/pt-br/download/dotnet/10.0', note: 'só se pedir ao abrir — não instalar por precaução' }
    ],
    notes: 'GPL-3.0: só como chamada externa — baixe manualmente na página oficial e coloque o executável na pasta de ferramentas do usuário, em FModel/ (botão “abrir pasta das ferramentas”). Pré-requisito provável: .NET 10 Windows Desktop Runtime x64 — só se pedir ao abrir, não instalar por precaução.'
  },
  {
    id: 'unrealrezen', name: 'UnrealReZen', family: 'unreal', license: 'GPL-3.0',
    licenseUrl: 'https://github.com/Nuked88/UnrealReZen',
    repo: 'Nuked88/UnrealReZen', releasesUrl: 'https://github.com/Nuked88/UnrealReZen/releases',
    assetPattern: /^UnrealReZen-win-x64-.*\.zip$/,
    exeName: 'UnrealReZen.exe', installSubdir: 'UnrealReZen',
    purpose: 'Empacotar contêineres IoStore (.utoc/.ucas) a partir dos arquivos Zen originais extraídos com o FModel, já com a tradução aplicada.',
    homepage: 'https://github.com/Nuked88/UnrealReZen/releases',
    embeddable: false, autoDownload: false, verified: false,
    lastKnownVersion: null, lastKnownPublishedAt: null,
    sha256: null,
    prerequisites: [
      { name: '.NET 8 Runtime x64', url: 'https://learn.microsoft.com/pt-br/dotnet/core/install/windows', note: 'só se pedir ao abrir — não instalar por precaução' }
    ],
    notes: 'GPL-3.0 e experimental (fork atual Nuked88/UnrealReZen, versão não verificada; origem histórica: rm-NoobInCoding v1.0, de 2024): só como chamada externa, nunca embutido nem baixado sozinho — baixe manualmente o UnrealReZen-win-x64-*.zip da release latest em https://github.com/Nuked88/UnrealReZen/releases e coloque o executável na pasta de ferramentas do usuário, em UnrealReZen/ (botão “abrir pasta das ferramentas”), ou use “Instalar de um ZIP local”. Pré-requisito: .NET 8 Runtime x64 — só se pedir ao abrir, não instalar por precaução. É a rota de escrita de volta de um jogo comercial: Zen original do FModel + UnrealReZen, sem o retoc to-zen (que quebra StringTables em UE 5.0).'
  },
  {
    id: 'assetstudio', name: 'AssetStudio', family: 'unity', license: 'MIT',
    licenseUrl: 'https://github.com/Perfare/AssetStudio/blob/HEAD/LICENSE',
    repo: 'Perfare/AssetStudio', releasesUrl: 'https://github.com/Perfare/AssetStudio/releases',
    assetPattern: /^AssetStudio\.net6\.v[\d.]+\.zip$/,
    exeName: 'AssetStudioGUI.exe', installSubdir: 'AssetStudio',
    purpose: 'Extrair e inspecionar assets de jogos Unity.',
    homepage: 'https://github.com/Perfare/AssetStudio',
    embeddable: true, autoDownload: true, verified: true,
    lastKnownVersion: '0.16.47', lastKnownPublishedAt: '2022-06-16T10:48:04Z',
    sha256: null,
    notes: 'Projeto sem releases novas desde 2022 — a v0.16.47 continua sendo a mais nova.'
  },
  {
    id: 'unitypy', name: 'UnityPy', family: 'unity', license: 'MIT',
    licenseUrl: 'https://github.com/K0lb3/UnityPy/blob/HEAD/LICENSE',
    repo: 'K0lb3/UnityPy', releasesUrl: 'https://github.com/K0lb3/UnityPy/releases',
    assetPattern: null,
    exeName: null, installSubdir: 'UnityPy',
    purpose: 'Ler e editar arquivos de assets Unity via Python (biblioteca, sem executável).',
    homepage: 'https://github.com/K0lb3/UnityPy',
    embeddable: true, autoDownload: false, verified: true,
    lastKnownVersion: null, lastKnownPublishedAt: null,
    sha256: null,
    notes: 'Sem releases no GitHub — instala-se via pip (pip install UnityPy).'
  },
  {
    id: 'assetripper', name: 'AssetRipper', family: 'unity', license: 'GPL-3.0',
    licenseUrl: 'https://github.com/AssetRipper/AssetRipper',
    repo: 'AssetRipper/AssetRipper', releasesUrl: 'https://github.com/AssetRipper/AssetRipper/releases',
    assetPattern: null,
    exeName: 'AssetRipper.GUI.Free.exe', installSubdir: 'AssetRipper',
    purpose: 'Extrair assets e textos de jogos Unity (Mono e IL2CPP).',
    homepage: 'https://github.com/AssetRipper/AssetRipper',
    embeddable: false, autoDownload: false, verified: false,
    lastKnownVersion: null, lastKnownPublishedAt: null,
    sha256: null,
    notes: 'GPL-3.0: só chamada externa/manual, nunca embutido nem baixado sozinho (S8/v4.0.2 — id alinhado ao detector Unity). Versão não verificada aqui.'
  },
  {
    id: 'uabea', name: 'UABEA', family: 'unity', license: 'MIT',
    licenseUrl: 'https://github.com/nesrak1/UABEA',
    repo: 'nesrak1/UABEA', releasesUrl: 'https://github.com/nesrak1/UABEA/releases',
    assetPattern: null,
    exeName: 'UABEAvalonia.exe', installSubdir: 'UABEA',
    purpose: 'Editar AssetBundles Unity in-place (reinstalar textos traduzidos).',
    homepage: 'https://github.com/nesrak1/UABEA',
    embeddable: false, autoDownload: false, verified: false,
    lastKnownVersion: null, lastKnownPublishedAt: null,
    sha256: null,
    notes: 'Registro manual (S8/v4.0.2 — id alinhado ao detector Unity); versão/asset não verificados aqui, nada inventado.'
  },
  {
    id: 'gdre', name: 'GDRE Tools', family: 'godot', license: 'MIT',
    licenseUrl: 'https://github.com/GDRETools/gdsdecomp/blob/HEAD/LICENSE',
    repo: 'GDRETools/gdsdecomp', releasesUrl: 'https://github.com/GDRETools/gdsdecomp/releases',
    assetPattern: /^GDRE_tools-v[\d.]+-windows\.zip$/,
    exeName: 'GDRE_tools.exe', installSubdir: 'GDRETools',
    purpose: 'Extrair scripts e cenas de jogos Godot (arquivos .pck).',
    homepage: 'https://github.com/GDRETools/gdsdecomp',
    embeddable: true, autoDownload: true, verified: true,
    lastKnownVersion: '2.7.4', lastKnownPublishedAt: '2026-10-11T04:55:51Z',
    sha256: null,
    notes: 'A release mais nova (v2.8.0-beta.2) é pré-release; o gerenciador usa a última estável.'
  },
  {
    id: 'unren', name: 'UnRen', family: 'renpy', license: 'MIT',
    licenseUrl: 'https://github.com/mrunkel/unren/blob/HEAD/LICENSE',
    repo: 'mrunkel/unren', releasesUrl: 'https://github.com/mrunkel/unren/releases',
    assetPattern: null,
    exeName: 'unren.sh', installSubdir: 'UnRen',
    purpose: 'Extrair arquivos .rpa e decompilar scripts .rpyc de jogos Ren\'Py (script, sem binário Windows).',
    homepage: 'https://github.com/mrunkel/unren',
    embeddable: true, autoDownload: false, verified: true,
    lastKnownVersion: '0.5', lastKnownPublishedAt: '2019-09-30T09:20:10Z',
    sha256: null,
    notes: 'Script para Linux/macOS — no Windows precisa do Git Bash ou do WSL.'
  },
  {
    id: 'unrpyc', name: 'unrpyc', family: 'renpy', license: 'desconhecida',
    licenseUrl: 'https://github.com/CensoredUsername/unrpyc',
    repo: 'CensoredUsername/unrpyc', releasesUrl: 'https://github.com/CensoredUsername/unrpyc/releases',
    assetPattern: null,
    exeName: 'unrpyc.py', installSubdir: 'unrpyc',
    purpose: 'Decompilar scripts .rpyc de jogos Ren\'Py de volta para .rpy legível.',
    homepage: 'https://github.com/CensoredUsername/unrpyc',
    embeddable: false, autoDownload: false, verified: false,
    lastKnownVersion: '2.0.4', lastKnownPublishedAt: '2026-02-24T14:48:19Z',
    sha256: null,
    notes: 'Licença não declarada no repositório — tratada como não embutível até alguém confirmar a licença oficial.'
  },
  {
    id: 'unrpa', name: 'unrpa', family: 'renpy', license: 'GPL-3.0',
    licenseUrl: 'https://github.com/Lattyware/unrpa/blob/HEAD/LICENSE',
    repo: 'Lattyware/unrpa', releasesUrl: 'https://github.com/Lattyware/unrpa/releases',
    assetPattern: null,
    exeName: 'unrpa', installSubdir: 'unrpa',
    purpose: 'Extrair arquivos de arquivos .rpa de jogos Ren\'Py (script Python).',
    homepage: 'https://github.com/Lattyware/unrpa',
    embeddable: false, autoDownload: false, verified: true,
    lastKnownVersion: '2.3.0', lastKnownPublishedAt: '2019-12-24T23:59:41Z',
    sha256: null,
    notes: 'GPL-3.0: só como chamada externa — instale via pip (pip install unrpa) ou baixe o script na página oficial.'
  },
  {
    id: 'iostorepackager', name: 'IoStorePackager', family: 'unreal', license: 'desconhecida',
    licenseUrl: 'https://github.com/Narknon/IOStorePackager',
    repo: 'Narknon/IOStorePackager', releasesUrl: 'https://github.com/Narknon/IOStorePackager/releases',
    assetPattern: null,
    exeName: 'IOStorePackager.exe', installSubdir: 'IoStorePackager',
    purpose: 'Interface gráfica simples para reempacotar assets em contêineres IoStore (.utoc/.ucas) usando o UnrealPak instalado.',
    homepage: 'https://github.com/Narknon/IOStorePackager',
    embeddable: false, autoDownload: false, verified: false,
    lastKnownVersion: null, lastKnownPublishedAt: null,
    sha256: null,
    notes: 'Sem release publicada no GitHub e sem licença declarada — só como chamada externa, Windows-only; exige o Unreal Engine instalado (é só uma interface do UnrealPak).'
  }
];

/* Famílias de ferramentas (rótulo em pt-BR para a aba Configuração). */
const TOOL_FAMILIES = [
  { id: 'unreal', label: 'Unreal Engine' },
  { id: 'unity', label: 'Unity' },
  { id: 'godot', label: 'Godot' },
  { id: 'renpy', label: "Ren'Py" },
  { id: 'rpgmaker', label: 'RPG Maker' },
  { id: 'generic', label: 'Outras / genéricas' }
];

function getTool(id) {
  if (!id) return null;
  if (typeof id === 'object') return id;
  return TOOLS.find(function (t) { return t.id === id; }) || null;
}

/* Erro com `kind` em linguagem simples (mesmo padrão do dialogues.js). */
function toolError(kind, message) {
  const e = new Error(message);
  e.kind = kind;
  return e;
}

/* ---------- Caminhos e status ---------- */

/* Pasta da ferramenta NO DIRETÓRIO DO USUÁRIO — é onde download,
   instalação por ZIP e colocação manual (GPL) acontecem, e a única
   que removeTool apaga. Sem init(), é <appDir>/tools/<subdir>
   (comportamento antigo). */
function toolDir(appDir, tool) {
  const t = getTool(tool);
  if (!t) throw toolError('unknown-tool', 'Ferramenta desconhecida: ' + tool);
  const dirs = getToolsDirs(appDir);
  return path.join(dirs.userToolsDir || '', t.installSubdir);
}
function userToolDir(appDir, tool) { return toolDir(appDir, tool); }

/* Pasta da ferramenta EMUTIDA no app (somente leitura). */
function bundledToolDir(appDir, tool) {
  const t = getTool(tool);
  if (!t) throw toolError('unknown-tool', 'Ferramenta desconhecida: ' + tool);
  const dirs = getToolsDirs(appDir);
  return path.join(dirs.bundledToolsDir || '', t.installSubdir);
}

/* Procura o executável da ferramenta, nesta ordem:
     1. do usuário: <userToolsDir>/<subdir>/<exe> (a que ele baixou
        ou colocou manualmente — vence a embutida);
     2. solta na pasta do usuário: <userToolsDir>/<exe>;
     3. embutida: <bundledToolsDir>/<subdir>/<exe> (somente leitura);
     4. solta ao lado do app: <appDir>/<exe> (legado);
     5. solta em <appDir>/tools/<exe> (legado).
   Devolve também `source`: 'user' | 'bundled' | 'loose' | null.
   `bundled` continua existindo (true só na embutida de verdade).
   Ferramentas sem executável (exeName null — biblioteca Python) nunca
   são "achadas" por aqui. */
function findToolExe(appDir, id) {
  const tool = getTool(id);
  if (!tool || !tool.exeName) {
    return { found: false, exePath: null, bundled: false, source: null };
  }
  const dirs = getToolsDirs(appDir);
  const candidates = [];
  const seen = new Set();
  function add(p, bundled, source) {
    if (!p || seen.has(p)) return;
    seen.add(p);
    candidates.push({ p: p, bundled: bundled, source: source });
  }
  if (dirs.userToolsDir) {
    // Sem init(), a pasta única antiga é embutida e do usuário ao
    // mesmo tempo: mantém o contrato antigo (bundled=true).
    add(path.join(dirs.userToolsDir, tool.installSubdir, tool.exeName),
      !dirs.userToolsConfigured, dirs.userToolsConfigured ? 'user' : 'bundled');
    add(path.join(dirs.userToolsDir, tool.exeName), false,
      dirs.userToolsConfigured ? 'user' : 'loose');
  }
  if (dirs.bundledToolsDir) {
    // Sem init(), user==bundled==<appDir>/tools: o caminho já entrou
    // como 'user' acima e o dedupe evita repetir — mas aí ele é, na
    // prática, a pasta antiga única; bundled fica false e a remoção
    // continua funcionando como antes. Com init(), a embutida entra
    // aqui com bundled=true e nunca é removida/sobrescrita.
    add(path.join(dirs.bundledToolsDir, tool.installSubdir, tool.exeName), true, 'bundled');
  }
  if (appDir) {
    add(path.join(appDir, tool.exeName), false, 'loose');
    add(path.join(appDir, 'tools', tool.exeName), false, 'loose');
  }
  for (const c of candidates) {
    try {
      if (fs.existsSync(c.p) && fs.statSync(c.p).isFile()) {
        return { found: true, exePath: c.p, bundled: c.bundled, source: c.source };
      }
    } catch (e) { /* ignora */ }
  }
  return { found: false, exePath: null, bundled: false, source: null };
}

/* Pré-requisitos declarados no registro (cópia, para quem recebe não
   mutar o registro): lista de { name, url, note }; [] quando a
   ferramenta não declara nenhum. */
function toolPrerequisites(tool) {
  const t = getTool(tool);
  if (!t || !Array.isArray(t.prerequisites)) return [];
  return t.prerequisites.map(function (p) {
    return { name: p.name, url: p.url, note: p.note };
  });
}

/* Status de uma ferramenta: instalada? onde está o .exe? qual versão
   (lida de tools/<subdir>/tool.json, se existir)? Inclui os
   `prerequisites` do registro (ex.: runtime .NET), para a UI poder
   mostrá-los sem reler o registro. */
function toolStatus(appDir, tool) {
  const t = getTool(tool);
  if (!t) return { id: String(tool), installed: false, exePath: null, exeExists: false, version: null, license: null, source: null, removable: false, prerequisites: [] };
  const found = findToolExe(appDir, t.id);
  // Versão: tool.json da pasta de onde o exe veio; senão, do usuário;
  // senão, da embutida. Nunca inventa.
  let version = null;
  const metaDirs = [];
  if (found.exePath) metaDirs.push(path.dirname(found.exePath));
  metaDirs.push(toolDir(appDir, t));
  metaDirs.push(bundledToolDir(appDir, t));
  for (const dir of metaDirs) {
    try {
      const metaPath = path.join(dir, 'tool.json');
      if (fs.existsSync(metaPath)) {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (meta.version) { version = meta.version; break; }
      }
    } catch (e) { /* tool.json ausente ou inválido: tenta o próximo */ }
  }
  const userDir = toolDir(appDir, t);
  return { id: t.id, installed: found.found, exePath: found.exePath,
    exeExists: found.found, version: version, license: t.license,
    prerequisites: toolPrerequisites(t),
    source: found.source, bundled: found.bundled,
    // Removível só o que está na pasta do usuário; embutida, nunca.
    removable: fs.existsSync(userDir),
    userDir: userDir, bundledDir: bundledToolDir(appDir, t) };
}

function listToolsStatus(appDir) {
  return TOOLS.map(function (t) { return toolStatus(appDir, t); });
}

/* ---------- SHA-256 ---------- */

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

/* Confere o SHA-256 de um arquivo. Devolve { ok, actual }. */
function verifySha256(filePath, expected) {
  const actual = sha256File(filePath);
  return { ok: actual.toLowerCase() === String(expected || '').trim().toLowerCase(), actual: actual };
}

/* ---------- Rede (API pública do GitHub, sem token) ----------
   `fetch` injetável nos testes: fetch(url) devolve o JSON já
   interpretado (a release) ou rejeita com um erro com `kind`
   ('no-release' para 404, 'network' para o resto). */

function githubApiGet(url, asText) {
  return new Promise(function (resolve, reject) {
    let req;
    try {
      req = https.get(url, {
        headers: { 'User-Agent': 'Scanner-Localizacao', 'Accept': 'application/vnd.github+json' }
      }, function (res) {
        let body = '';
        res.on('data', function (c) { body += c; });
        res.on('end', function () {
          if (res.statusCode === 404) {
            return reject(toolError('no-release', 'A página não existe no GitHub (' + url + ').'));
          }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(toolError('network', 'O GitHub devolveu o código ' + res.statusCode + ' para ' + url + '.'));
          }
          if (asText) return resolve(body);
          try { resolve(JSON.parse(body)); }
          catch (e) { reject(toolError('network', 'O GitHub devolveu uma resposta que não consegui ler.')); }
        });
      });
    } catch (e) {
      return reject(toolError('network', 'Não consegui falar com o GitHub: ' + (e.message || String(e))));
    }
    req.on('error', function (e) {
      reject(toolError('network', 'Não consegui falar com o GitHub: ' + (e.message || String(e))));
    });
    req.setTimeout(15000, function () {
      try { req.destroy(); } catch (e) { /* ignora */ }
      reject(toolError('network', 'O GitHub demorou demais para responder (15 s). Confira a internet e tente de novo.'));
    });
  });
}

function githubApiGetJson(url) { return githubApiGet(url, false); }
function githubApiGetText(url) { return githubApiGet(url, true); }

/* ---------- Resolver o asset da última release ----------
   opts: { tool (objeto ou id), fetch? }
   Devolve { tag, publishedAt, assetName, downloadUrl, size, sha256Url }.
   Erros (throw, com kind): 'unknown-tool' | 'no-asset' | 'no-release' |
   'network'. Quando a última release é pré-release, /releases/latest
   devolve 404 — aí cai para a lista de releases e pega a mais nova
   que não seja rascunho (é o caso do UE4TextExtractor 0.25). */
async function resolveReleaseAsset(opts) {
  opts = opts || {};
  const tool = getTool(opts.tool || opts.id);
  if (!tool) throw toolError('unknown-tool', 'Ferramenta desconhecida: ' + (opts.tool || opts.id || '(nenhuma)'));
  if (!tool.assetPattern) {
    throw toolError('no-asset', 'A ferramenta ' + tool.name + ' não tem pacote para Windows publicado na release oficial — baixe-a manualmente na página de releases (' + tool.releasesUrl + ').');
  }
  const fetchJson = opts.fetch || githubApiGetJson;
  const apiBase = 'https://api.github.com/repos/' + tool.repo;
  let rel = null;
  try {
    rel = await fetchJson(apiBase + '/releases/latest');
  } catch (e) {
    if (e && e.kind === 'no-release') {
      // Sem release estável (só pré-releases): pega a mais nova da lista.
      let list = null;
      try { list = await fetchJson(apiBase + '/releases?per_page=5'); }
      catch (e2) { throw toolError('network', 'Não consegui falar com o GitHub para ver as releases de ' + tool.name + '. Confira a internet e tente de novo.'); }
      rel = Array.isArray(list) ? list.find(function (r) { return r && !r.draft; }) : null;
    } else if (e && e.kind === 'network') {
      throw e;
    } else {
      throw toolError('network', 'Não consegui falar com o GitHub para ver as releases de ' + tool.name + '. Confira a internet e tente de novo.');
    }
  }
  if (!rel || !rel.tag_name) {
    throw toolError('no-release', 'Não achei nenhuma release publicada de ' + tool.name + ' no GitHub.');
  }
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  const asset = assets.find(function (a) { return tool.assetPattern.test(a.name); });
  if (!asset) {
    throw toolError('no-asset', 'A última release de ' + tool.name + ' (' + rel.tag_name + ') não tem o pacote Windows esperado. Veja a página de releases no GitHub (' + tool.releasesUrl + ').');
  }
  const shaAsset = assets.find(function (a) { return a.name === asset.name + '.sha256'; });
  return {
    tag: String(rel.tag_name),
    publishedAt: rel.published_at || null,
    assetName: asset.name,
    downloadUrl: asset.browser_download_url,
    size: asset.size != null ? asset.size : null,
    sha256Url: shaAsset ? shaAsset.browser_download_url : null
  };
}

/* ---------- Download (https nativo, segue redirect) ----------
   `download` injetável nos testes: download(url, destPath). */
function defaultDownload(url, destPath) {
  return new Promise(function (resolve, reject) {
    function get(u, redirectsLeft) {
      let req;
      try {
        req = https.get(u, { headers: { 'User-Agent': 'Scanner-Localizacao' } }, function (res) {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            if (redirectsLeft <= 0) return reject(toolError('download-failed', 'O download mudou de endereço muitas vezes e não consegui acompanhar.'));
            res.resume();
            return get(res.headers.location, redirectsLeft - 1);
          }
          if (res.statusCode !== 200) {
            res.resume();
            return reject(toolError('download-failed', 'O download falhou (código ' + res.statusCode + ').'));
          }
          const out = fs.createWriteStream(destPath);
          res.pipe(out);
          out.on('finish', function () { out.close(function () { resolve(); }); });
          out.on('error', function (e) { reject(toolError('download-failed', 'Não consegui gravar o arquivo baixado: ' + (e.message || String(e)))); });
        });
      } catch (e) {
        return reject(toolError('download-failed', 'Não consegui baixar o arquivo: ' + (e.message || String(e))));
      }
      req.on('error', function (e) {
        reject(toolError('network', 'Não consegui baixar o arquivo: ' + (e.message || String(e))));
      });
      req.setTimeout(120000, function () {
        try { req.destroy(); } catch (e) { /* ignora */ }
        reject(toolError('network', 'O download demorou demais (2 min). Confira a internet e tente de novo.'));
      });
    }
    get(url, 5);
  });
}

/* ---------- Executar um comando (spawn com Promise) ---------- */
function runCommand(spawnFn, cmd, args) {
  return new Promise(function (resolve) {
    let child;
    try {
      child = spawnFn(cmd, args, { windowsHide: true });
    } catch (e) {
      return resolve({ spawnError: e });
    }
    if (!child || typeof child.on !== 'function') {
      return resolve({ spawnError: new Error('O processo não devolveu um objeto válido (mock incompleto).') });
    }
    let stderr = '';
    if (child.stderr && typeof child.stderr.on === 'function') {
      child.stderr.on('data', function (d) { stderr += d.toString(); });
    }
    child.on('error', function (e) { resolve({ spawnError: e }); });
    child.on('close', function (code) { resolve({ code: code, stderr: stderr }); });
  });
}

/* ---------- Extrair um ZIP ----------
   No Windows via PowerShell Expand-Archive; nas outras plataformas
   via `unzip` (que existe no Linux e no macOS). `spawn` injetável
   nos testes; `platform` também (para simular o Windows no Linux).
   Devolve { ok } ou { ok:false, kind:'extract-failed', message }. */
async function extractZip(zipPath, destDir, spawnFn, platform) {
  spawnFn = spawnFn || childProcess.spawn;
  const plat = platform || process.platform;
  let cmd;
  let args;
  if (plat === 'win32') {
    cmd = 'powershell';
    args = ['-NoProfile', '-Command',
      'Expand-Archive -LiteralPath \'' + String(zipPath).replace(/'/g, "''") + '\' -DestinationPath \'' + String(destDir).replace(/'/g, "''") + '\' -Force'];
  } else {
    cmd = 'unzip';
    args = ['-o', zipPath, '-d', destDir];
  }
  try { fs.mkdirSync(destDir, { recursive: true }); } catch (e) { /* ignora */ }
  const r = await runCommand(spawnFn, cmd, args);
  if (r.spawnError) {
    return { ok: false, kind: 'extract-failed',
      message: 'Não consegui abrir o arquivo ZIP (' + path.basename(zipPath) + '): ' + (r.spawnError.message || String(r.spawnError)) +
        (plat === 'win32' ? '' : ' Confira se o programa "unzip" está instalado no sistema.') };
  }
  if (r.code !== 0) {
    const tail = String(r.stderr || '').trim().slice(-300);
    return { ok: false, kind: 'extract-failed',
      message: 'Não consegui extrair o arquivo ZIP (' + path.basename(zipPath) + ', código ' + r.code + ').' +
        (tail ? ' Última mensagem: ' + tail : '') };
  }
  return { ok: true };
}

function writeToolJson(dir, meta) {
  fs.writeFileSync(path.join(dir, 'tool.json'), JSON.stringify(meta, null, 2), 'utf8');
}

/* A tag da release é a versão conhecida do registro? Compara sem o
   "v" inicial (tag "v0.1.5" = versão conhecida "0.1.5"). Sem versão
   conhecida no registro, nenhuma tag é "a conhecida". */
function normalizeVersion(v) {
  return String(v == null ? '' : v).trim().replace(/^v/i, '');
}
function isKnownVersionTag(tool, tag) {
  if (!tool || !tool.lastKnownVersion || !tag) return false;
  return normalizeVersion(tag) === normalizeVersion(tool.lastKnownVersion);
}

/* ---------- Baixar e instalar da release oficial ----------
   opts: { fetch?, fetchText?, download?, spawn?, platform? }
   Passos: resolve o asset → baixa em tools/<subdir>/<asset> → confere
   o SHA-256 (do .sha256 publicado, ou do SHA conhecido do registro) →
   extrai o ZIP (asset que não é ZIP — ex.: o .exe solto do
   UE4TextExtractor — já é o executável, não precisa extrair) →
   grava tools/<subdir>/tool.json → apaga o ZIP após extrair.
   Devolve { ok, version, exePath } ou { ok:false, kind, message }.
   kinds: unknown-tool | manual-only | no-release | no-asset | network |
   download-failed | sha-mismatch | extract-failed | unknown. */
async function downloadTool(appDir, id, opts) {
  opts = opts || {};
  const tool = getTool(id);
  if (!tool) return { ok: false, kind: 'unknown-tool', message: 'Ferramenta desconhecida: ' + id };
  if (!tool.autoDownload) {
    return { ok: false, kind: 'manual-only',
      message: 'A ferramenta ' + tool.name + ' (' + tool.license + ') só pode ser instalada manualmente: baixe-a na página oficial (' + tool.releasesUrl + ') e coloque o executável na pasta de ferramentas do usuário, em ' + tool.installSubdir + '/ (' + toolDir(appDir, tool) + ').' };
  }
  let rel;
  try {
    rel = await resolveReleaseAsset({ tool: tool, fetch: opts.fetch });
  } catch (e) {
    return { ok: false, kind: e.kind || 'network', message: e.message || String(e) };
  }
  const dir = toolDir(appDir, tool);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {
    return { ok: false, kind: 'unknown', message: 'Não consegui criar a pasta da ferramenta (' + dir + '): ' + (e.message || String(e)) };
  }
  const assetPath = path.join(dir, rel.assetName);
  const downloadFn = opts.download || defaultDownload;
  try {
    await downloadFn(rel.downloadUrl, assetPath);
  } catch (e) {
    return { ok: false, kind: e.kind || 'download-failed', message: 'Não consegui baixar ' + rel.assetName + ' da release oficial: ' + (e.message || String(e)) };
  }
  /* SHA-256: do .sha256 publicado na release, ou do SHA conhecido do
     registro — mas o SHA do registro só vale para a versão conhecida.
     Se a release baixada é mais nova (tag diferente da conhecida),
     comparar com o SHA velho apagaria o arquivo certo como
     "sha-mismatch" para sempre (auditoria 19/12/2026, A.11): nesse
     caso só confere se houver .sha256 publicado; sem ele, instala
     gravando a versão real (tag) e o SHA real do arquivo no
     tool.json, e avisa a troca de versão no retorno. */
  const versionChanged = !!tool.lastKnownVersion && !isKnownVersionTag(tool, rel.tag);
  let expected = null;
  let expectedSource = null;
  if (rel.sha256Url) {
    try {
      const text = opts.fetchText ? await opts.fetchText(rel.sha256Url) : await githubApiGetText(rel.sha256Url);
      expected = String(text || '').trim().split(/\s+/)[0] || null;
      expectedSource = 'publicado';
    } catch (e) {
      try { fs.unlinkSync(assetPath); } catch (e2) { /* ignora */ }
      return { ok: false, kind: 'network', message: 'Baixei o arquivo, mas não consegui conferir o SHA-256 publicado. Apaguei o download — tente de novo.' };
    }
  } else if (tool.sha256 && !versionChanged) {
    expected = tool.sha256;
    expectedSource = 'registro';
  }
  let actualSha = null;
  try { actualSha = sha256File(assetPath); } catch (e) {
    return { ok: false, kind: 'download-failed', message: 'Baixei o arquivo, mas não consegui lê-lo para conferir: ' + (e.message || String(e)) };
  }
  if (expected) {
    const v = verifySha256(assetPath, expected);
    if (!v.ok) {
      try { fs.unlinkSync(assetPath); } catch (e) { /* ignora */ }
      return { ok: false, kind: 'sha-mismatch',
        message: 'O arquivo baixado não confere com o SHA-256 ' + (expectedSource === 'registro' ? 'conhecido desta versão' : 'publicado') + ' (' + rel.assetName + '). Apaguei o download — pode ter vindo corrompido. Baixe de novo da página oficial.' };
    }
    actualSha = v.actual;
  }
  // Extração (só para ZIP; .exe solto já é o executável).
  if (/\.zip$/i.test(rel.assetName)) {
    const ext = await extractZip(assetPath, dir, opts.spawn, opts.platform);
    if (!ext.ok) return { ok: false, kind: ext.kind, message: ext.message };
    try { fs.unlinkSync(assetPath); } catch (e) { /* ignora */ }
  }
  try {
    writeToolJson(dir, { id: tool.id, version: rel.tag, installedAt: new Date().toISOString(), sha256: actualSha, shaVerified: !!expected, sourceUrl: rel.downloadUrl });
  } catch (e) {
    return { ok: false, kind: 'unknown', message: 'Instalei, mas não consegui gravar o tool.json: ' + (e.message || String(e)) };
  }
  const found = findToolExe(appDir, tool.id);
  if (!found.found) {
    return { ok: false, kind: 'extract-failed',
      message: 'Baixei e extraí ' + tool.name + ', mas não achei o executável ' + (tool.exeName || '') + ' dentro da pasta ' + dir + '. Confira o conteúdo da pasta.' };
  }
  return { ok: true, version: rel.tag, exePath: found.exePath, versionChanged: versionChanged, shaVerified: !!expected };
}

/* ---------- Instalar a partir de um ZIP local ----------
   Mesma extração + tool.json do downloadTool, sem baixar nada.
   A versão fica como a última conhecida do registro (o ZIP local não
   diz qual versão ele traz). Aceita também um arquivo solto (.exe):
   nesse caso só copia para a pasta da ferramenta.
   Devolve { ok, version, exePath } ou { ok:false, kind, message }.
   kinds: unknown-tool | missing-zip | extract-failed | unknown. */
async function installToolFromZip(appDir, id, zipPath, opts) {
  opts = opts || {};
  const tool = getTool(id);
  if (!tool) return { ok: false, kind: 'unknown-tool', message: 'Ferramenta desconhecida: ' + id };
  if (!zipPath || !fs.existsSync(zipPath)) {
    return { ok: false, kind: 'missing-zip', message: 'Não achei o arquivo: ' + (zipPath || '(nenhum)') };
  }
  const dir = toolDir(appDir, tool);
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) {
    return { ok: false, kind: 'unknown', message: 'Não consegui criar a pasta da ferramenta (' + dir + '): ' + (e.message || String(e)) };
  }
  let sha = null;
  try { sha = sha256File(zipPath); } catch (e) { /* ignora */ }
  if (/\.zip$/i.test(zipPath)) {
    const ext = await extractZip(zipPath, dir, opts.spawn, opts.platform);
    if (!ext.ok) return { ok: false, kind: ext.kind, message: ext.message };
  } else {
    try { fs.copyFileSync(zipPath, path.join(dir, path.basename(zipPath))); }
    catch (e) { return { ok: false, kind: 'extract-failed', message: 'Não consegui copiar o arquivo para ' + dir + ': ' + (e.message || String(e)) }; }
  }
  const version = tool.lastKnownVersion || null;
  try {
    writeToolJson(dir, { id: tool.id, version: version, installedAt: new Date().toISOString(), sha256: sha, sourceUrl: null, fromZip: path.basename(zipPath) });
  } catch (e) {
    return { ok: false, kind: 'unknown', message: 'Instalei, mas não consegui gravar o tool.json: ' + (e.message || String(e)) };
  }
  const found = findToolExe(appDir, tool.id);
  if (!found.found) {
    return { ok: false, kind: 'extract-failed',
      message: 'Extraí o arquivo, mas não achei o executável ' + (tool.exeName || '') + ' dentro da pasta ' + dir + '. Confira o conteúdo da pasta.' };
  }
  return { ok: true, version: version, exePath: found.exePath };
}

/* ---------- Desinstalar ----------
   Apaga SÓ a pasta da ferramenta NO DIRETÓRIO DO USUÁRIO — e só se
   o id estiver no registro. A cópia embutida no app (somente
   leitura) nunca é apagada: se só ela existir, o retorno é
   kind 'bundled-only' e nada é removido.
   Devolve { ok, removed } ou { ok:false, kind, message }.
   kinds: unknown-tool | not-installed | bundled-only | unknown. */
function removeTool(appDir, id) {
  const tool = getTool(id);
  if (!tool) return { ok: false, kind: 'unknown-tool', message: 'Ferramenta desconhecida: ' + id + ' — nada foi apagado.' };
  const dirs = getToolsDirs(appDir);
  const dir = path.resolve(toolDir(appDir, tool));
  const base = path.resolve(dirs.userToolsDir || '') + path.sep;
  if (!dirs.userToolsDir || dir.indexOf(base) !== 0) {
    return { ok: false, kind: 'unknown', message: 'Caminho fora da pasta de ferramentas do usuário — nada foi apagado, por segurança.' };
  }
  if (!fs.existsSync(dir)) {
    const bundledDir = bundledToolDir(appDir, tool);
    if (dirs.userToolsConfigured && bundledDir !== dir && fs.existsSync(bundledDir)) {
      return { ok: false, kind: 'bundled-only',
        message: 'A ferramenta ' + tool.name + ' só existe embutida no app (' + bundledDir + ') — a cópia embutida não é removida. Nada foi apagado.' };
    }
    return { ok: false, kind: 'not-installed', message: 'A ferramenta ' + tool.name + ' não está instalada na pasta do usuário (' + dir + ' não existe).' };
  }
  try { fs.rmSync(dir, { recursive: true, force: true }); }
  catch (e) { return { ok: false, kind: 'unknown', message: 'Não consegui apagar a pasta ' + dir + ': ' + (e.message || String(e)) }; }
  return { ok: true, removed: dir };
}

module.exports = {
  TOOLS: TOOLS,
  TOOL_FAMILIES: TOOL_FAMILIES,
  init: init,
  setUserToolsDir: setUserToolsDir,
  getToolsDirs: getToolsDirs,
  ensureUserToolsDir: ensureUserToolsDir,
  getTool: getTool,
  toolDir: toolDir,
  userToolDir: userToolDir,
  bundledToolDir: bundledToolDir,
  toolStatus: toolStatus,
  listToolsStatus: listToolsStatus,
  toolPrerequisites: toolPrerequisites,
  findToolExe: findToolExe,
  resolveReleaseAsset: resolveReleaseAsset,
  downloadTool: downloadTool,
  installToolFromZip: installToolFromZip,
  removeTool: removeTool,
  verifySha256: verifySha256,
  normalizeVersion: normalizeVersion,
  isKnownVersionTag: isKnownVersionTag,
  sha256File: sha256File,
  extractZip: extractZip
};

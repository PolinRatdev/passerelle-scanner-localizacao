# Passerelle — Scanner de Localização para Tradutores de Jogos

> **Status: projeto em evolução.** Ainda não é uma versão final e pode receber atualizações que mudem telas, formatos e comportamentos. Confira o resultado no jogo antes de distribuir qualquer tradução.

> Aplicativo de desktop para Windows que escaneia a pasta de um jogo que **você já tem instalado** e diz **onde estão os textos traduzíveis** — e, onde o formato permite, extrai esses textos para CSV, ajuda a conferir a tradução e prepara o caminho de volta. Feito para localizar jogos sem português brasileiro, com adaptação cultural, não tradução palavra por palavra.

[![Plataforma](https://img.shields.io/badge/plataforma-Windows%2010%2F11%20(64%20bits)-lightgrey)](#requisitos)
[![Versão](https://img.shields.io/badge/vers%C3%A3o-v4.1.0-blue)](#status-e-provas-reais)
[![Licença](https://img.shields.io/badge/licen%C3%A7a-MIT-green)](#licença)

[English version](README.en.md)

> [!IMPORTANT]
> **Ferramenta de localização para as suas próprias cópias dos jogos.** Este projeto não distribui nenhum jogo, nenhum texto de jogo e nenhuma chave de criptografia. Ele lê a pasta do jogo instalado no seu computador e trabalha sobre ela. Use apenas em jogos que você possui legalmente, e respeite os termos de uso de cada jogo e de cada loja.
>
> *Projeto de fã, gratuito e sem fins lucrativos, sem nenhuma ligação com as empresas dos jogos ou dos motores citados. Veja o [aviso legal](#aviso-legal).*



---

## O que é

Você comprou um jogo que **não tem PT-BR** e quer localizá-lo. O primeiro problema quase nunca é traduzir — é **achar onde o texto mora**: dentro de pacotes `.pak`, contêineres IoStore (`.utoc`/`.ucas`), tabelas de strings, grafos de diálogo, arquivos `.locres`, bundles do Unity, índice de `.pck` do Godot… Cada motor — e cada jogo — guarda o texto num lugar diferente, e metade do trabalho é descobrir qual é, se já existe pipeline de idiomas, quais línguas já estão lá (e quais estão vazias ou mortas) e quanto esforço a tradução vai custar.

O Passerelle faz esse reconhecimento e acompanha o projeto de tradução de ida e volta:

1. **Escaneia** a pasta do jogo: detecta o motor (com evidências e confiança declarada), inventaria os arquivos, classifica onde há texto traduzível (ALTA / MÉDIA / BAIXA), lista os idiomas já presentes, aponta riscos/bloqueios (texto em imagem, fonte sem acentos, contêiner cifrado…) e estima o esforço — sem inventar número quando não dá para medir.
2. **Extrai** os textos para CSV nos formatos em que isso é possível dentro do app (Unreal `.locres` e diálogos `.uasset`; texto aberto de Unity/Godot/Ren'Py/RPG Maker e genérico), no formato de tradução do projeto: `key, source, Translation, falante, cena, origem, idioma`.
3. **Confere e devolve**: compara CSV antigo × novo quando o jogo atualiza, checa a tradução contra um glossário (placeholders, linhas vazias, termos travados), devolve texto aberto aos arquivos originais **com backup antes** e gera um instalador de um clique (`INSTALAR.bat` / `DESINSTALAR.bat`) para a tradução pronta.

Tudo acontece no seu computador: **sem telemetria, sem servidor, sem coleta de dados**. A única rede que o app usa é baixar ferramentas externas da release oficial no GitHub — e só quando você clica, e só as de licença permissiva (veja [Ferramentas de terceiros](#ferramentas-de-terceiros-e-licenças)).

## O que ele faz — e o que ele não faz

### Faz

- Detectar o motor do jogo por um registro de detectores que **votam com evidências**: o relatório mostra o porquê da detecção e a confiança (certeza / provavelmente / não tenho certeza). Versão do motor só é afirmada quando lida do próprio jogo, com a fonte citada; quando não dá para ler, ele declara "provável" ou "desconhecido" — nunca chuta como se fosse certeza.
- Inventariar candidatos a texto (caminho, tamanho, formato por magic bytes, nº estimado de strings quando mensurável, amostras), idiomas presentes (separando pt-BR de pt-PT, slot vazio de língua traduzida, língua registrada de língua morta), fontes, texto em imagem e status de proteção do contêiner.
- Gravar um **manifesto SHA-256** a cada scan e, no scan seguinte, avisar o que o jogo atualizou.
- Extrair textos Unreal: `.locres`/tabelas para CSV; diálogos `.uasset` em 3 passos automáticos; varredura profunda de falas como texto simples; CSV de tradução deduplicado com falante/cena/idioma.
- Extrair e devolver **texto aberto** (`.json`, `.csv`, `.xml`, `.po`, `.rpy`, `.tscn`, `.tres`, `.txt`, `.ini`, `.int`) nas abas Unity, Godot, Ren'Py, RPG Maker e Texto — devolução sempre com backup `.bak` antes de escrever, e linha cujo texto mudou desde a extração é pulada e reportada, nunca aplicada na linha errada.
- Detectar o formato dos `.uasset` (legado × Zen/IoStore) e **recomendar a rota de volta** conhecida, com os avisos aprendidos na prática.
- Aba **Projeto**: comparar versões de CSV, checar tradução contra glossário e gerar instalador/desinstalador da tradução com backup datado, log e verificação do que foi copiado.
- Gerenciar ferramentas externas (aba Configuração): o que cada uma faz, licença, versão instalada verificada ou "não verificada", download da release oficial quando a licença permite, instalação de ZIP local e remoção.

### Não faz

- **Não distribui nem baixa jogos, textos de jogos ou chaves.** Sem a sua cópia instalada, ele não tem o que escanear.
- **Não contorna proteção de cópia nem DRM**, e não ensina a contornar. Se um contêiner está cifrado, o relatório diz isso e para por aí; campos de chave que existam nas ferramentas embutidas são para a chave que você já possua legitimamente (por exemplo, publicada pela comunidade de modding do jogo) — o app não fornece nem procura chaves.
- **Não traduz sozinho.** Ele prepara o CSV e confere o resultado; a tradução é trabalho humano (com ou sem ajuda de IA, decisão de quem traduz — veja [Como este projeto foi feito](#como-este-projeto-foi-feito)).
- **Não empacota IoStore sozinho** nem automatiza a escrita de volta em `.locres`/`.uasset` Zen: ele detecta, recomenda a rota e guia; o empacotamento usa ferramentas externas que você instala (veja limitações).
- **Não promete que todo jogo é localizável.** Alguns formatos são detectados e documentados ("onde o texto mora e qual é a rota conhecida") sem pipeline dentro do app. Isso é declarado na tela, não escondido.
- Não roda em macOS/Linux como produto (o código é Electron e os núcleos são testados fora do Windows, mas o aplicativo entregue é Windows 64 bits).

## Motores e formatos suportados

Conferido no registro de detectores do código (`src/detectors.js`). "Detecta" = reconhece o motor, inventaria e diz onde o texto mora. "Extrai/devolve no app" = pipeline funcionando dentro do Scanner. O resto é rota externa guiada.

| Motor / formato | Detecta e inventaria | Extrai no app | Devolve no app | Observações honestas |
|---|---|---|---|---|
| **Unreal Engine** (`.pak` legado e IoStore `.utoc`/`.ucas`) | ✅ | ✅ `.locres`, diálogos `.uasset`, varredura profunda, CSV de tradução | ⚠️ rota guiada | Escrita de volta em `.locres` não automatizada; empacotamento IoStore é externo (FModel + UnrealReZen, GPL, só linkados). Jogos UE5/IoStore podem pedir um `.usmap` que você obtém na comunidade do jogo. |
| **Unity** (Mono / IL2CPP, Addressables) | ✅ | ⚠️ texto aberto e evidências de línguas (bundles, catálogo, CSV) | ⚠️ só texto aberto | Texto dentro de `.assets`/bundles precisa de ferramenta externa (AssetStudio/UnityPy/UABEA — guiadas na aba Configuração). |
| **Godot** (`.pck` GDPC, gettext `.po`, `.translation`) | ✅ lê o índice do `.pck` sem extrair | ⚠️ texto aberto; línguas/esforço/auditoria a partir do índice e dos `.po` | ⚠️ só texto aberto | Conteúdo binário `.translation` e extração do `.pck` precisam do GDRE Tools (externo). |
| **Ren'Py** | ✅ | ✅ `.rpy` e texto aberto | ✅ texto aberto, com backup | `.rpyc` precisa de unrpyc; `.rpa` precisa de unrpa/UnRen (externos). |
| **RPG Maker** (MV/MZ e gerações RGSS) | ✅ | ✅ JSON de MV/MZ e texto aberto | ✅ JSON/texto aberto, com backup | Arquivos `.rgssad`/`.rgss2a`/`.rgss3a` são detectados e classificados; abrir o arquivo é rota externa. |
| **GameMaker** | ✅ | — | — | Detectado, ainda sem pipeline no app: o relatório diz onde o texto mora e a rota conhecida. |
| **Construct** | ✅ | — | — | Idem. |
| **TyranoScript / TyranoBuilder** | ✅ | — | — | Idem. |
| **KiriKiri (KAG)** | ✅ | — | — | Idem. |
| **Wolf RPG Editor** | ✅ | — | — | Idem. |
| **Source / Source 2** | ✅ | — | — | Idem. |
| **MonoGame / FNA / XNA** | ✅ | — | — | Idem. |
| **LÖVE** | ✅ | — | — | Idem. |
| **NScripter / ONScripter** | ✅ | — | — | Idem. |
| **neoSphere** | ✅ | ⚠️ texto aberto | ⚠️ texto aberto | — |
| **RE Engine (Capcom)** e **Faith Engine (Square Enix)** | ✅ detecta | — | — | Detectores (`.pak` KPKA / `.pac` PACK) desde a v4.1.0. Sem pipeline de extração no app. |
| **Texto genérico** (sem motor identificado) | ✅ | ✅ `.json/.csv/.xml/.po/.rpy/.tscn/.tres/.txt/.ini/.int` | ✅ com backup | Tetos declarados: 500 arquivos e 10 MB por arquivo; o que fica de fora aparece na tela com o motivo. |

O caso de prova do projeto é **Harmony: The Fall of Reverie** (Unreal Engine 5.0.3, DON'T NOD): foi escaneando a demo e depois o jogo real dele que a maioria das correções das versões 4.0.x nasceu. Ele é caso de prova, não limite — a direção do Scanner é ser facilitador para todos os jogos e formatos possíveis.

## Requisitos

- **Windows 10 ou 11, 64 bits.**
- **Sua própria cópia do jogo, comprada e instalada** (Steam ou outra loja). O Scanner lê a pasta do jogo; ele não baixa nem distribui arquivos de jogo.
- **Espaço livre em disco**: a extração de diálogos Unreal cria intermediários de ~2× o tamanho do jogo. O app avisa antes e tem botão de limpeza (que nunca apaga os CSVs).
- **.NET 10** — só para a extração `.locres` (UEExtractor embutido). Se faltar, o app avisa e indica o download oficial da Microsoft. Outras ferramentas externas podem pedir runtimes .NET próprios; a aba Configuração declara cada pré-requisito — instale só se a ferramenta pedir ao abrir, não por precaução.
- Internet **não** é necessária para escanear/extrair/conferir. Só para baixar ferramentas externas opcionais, quando você clicar.

## Instalação

> [!NOTE]
> O download mora nas **Releases** deste repositório. **Code → Download ZIP não é o instalador** — é o código-fonte.

Duas formas, mesmo aplicativo, mesmos dados:

### Instalador (recomendado)

1. Baixe `Scanner-de-Localizacao-Tradutor-de-Jogos-Setup-<versão>.exe` da release mais recente.
2. Execute e siga o assistente em português. A opção recomendada é **"somente para mim"** (sem senha de administrador). Ele cria atalhos na área de trabalho e no menu Iniciar e registra o desinstalador no Windows.
3. **Atualizar é instalar por cima**: configurações, manifestos, extrações e ferramentas baixadas ficam na pasta de dados do usuário e são preservados.
4. **Desinstalar** em Configurações → Aplicativos remove o programa e os atalhos, e mantém os seus dados.

### ZIP portátil (sem instalar)

1. Baixe `Scanner-Localizacao-Tradutor-de-Jogos-v<versão>-portatil-win32-x64.zip` da mesma release.
2. Extraia a pasta onde quiser e execute `Scanner de Localização — Tradutor de Jogos.exe`.

### Aviso do Windows (SmartScreen)

O instalador ainda **não tem assinatura de código paga**, então na primeira execução o Windows pode mostrar *"O Windows protegeu o seu PC"* / editor desconhecido. Isso não significa vírus detectado: é o Windows dizendo que ainda não conhece o arquivo. Para continuar: **"Mais informações" → "Executar assim mesmo"**. Nunca desative o Defender/SmartScreen por causa disso.

Para conferir se o arquivo baixado é o original, compare o SHA-256 publicado nas notas da release (no PowerShell: `Get-FileHash .\arquivo.exe`). Baixe **só** pelas Releases deste repositório — cópias em outros lugares podem conter qualquer coisa.

## Como usar

O fluxo é o das etapas no topo do app: **1 Jogo → 2 Scan → 3 Textos → 4 Traduzir → 5 Instalador**. As abas: Escanear · Relatório · Unreal · Unity · Godot · Ren'Py · RPG Maker · Texto · Projeto · Configuração · Guia · Manifesto. O motor detectado sobe em destaque; os outros continuam visíveis, recolhidos.

### 1. Escanear o jogo

1. Abra o Scanner.
2. Clique em **"Escolher pasta do jogo…"** e selecione a pasta do jogo instalado — ou arraste a pasta para a janela — ou use **"Detectar jogos da Steam"** e escolha na lista (cada jogo aparece com o motor detectado). O app lembra dos jogos recentes ("continuar de onde parou").
3. Clique em **"Escanear pasta"**. O scan é **só leitura**: nada no jogo é modificado.
4. Na aba **Relatório**, veja (e salve em HTML, JSON ou Markdown, se quiser):
   - motor detectado e versão (quando identificável) **com as evidências** e a confiança declarada;
   - idiomas oficiais já presentes — incluindo slot vazio, língua morta e pt-BR × pt-PT separados;
   - tabela de arquivos candidatos (caminho, tamanho, formato por magic bytes, nº estimado de strings quando mensurável, amostras de texto);
   - status de proteção do contêiner (cifrado / parcial / aberto / desconhecido — falha de leitura nunca vira "aberto");
   - textos em imagem e fontes (bloqueios clássicos de PT-BR: acento que não existe na fonte, texto desenhado na textura);
   - ferramentas recomendadas para aquele jogo, a lista exata do que enviar para quem vai traduzir, riscos/bloqueios e estimativa de esforço (ou "desconhecido até extrair", quando medir seria inventar).
5. A cada scan o app grava um **manifesto SHA-256** (aba Manifesto), declarando o que excluiu. No próximo scan ele compara e avisa o que o jogo atualizou.

### 2. Extrair os textos

**Unreal (aba Unreal):**

- **"Extrair textos"** — CSV dos `.locres` (interface, tabelas de dados e de strings), via UEExtractor embutido. Pode pedir um `.usmap` em jogos UE5 com IoStore (arquivo que a comunidade do jogo costuma publicar; coloque-o na pasta principal do jogo).
- **"Extrair diálogos"** — CSV dos diálogos `.uasset`, em 3 passos automáticos (retoc → repak → UE4TextExtractor, todos embutidos), uma pasta de conteúdo por vez, pulando áudio (WwiseAudio). Se uma pasta falhar, continua nas outras e avisa quais foram puladas.
- **"Varrer os arquivos do jogo"** — se o CSV de diálogos vier quase vazio, procura falas como texto simples dentro dos `.uasset`/`.uexp`/`.umap` e gera CSV de strings + resumo JSON. Só leitura, sem .NET.
- **"Extrair os diálogos para traduzir"** — o CSV de tradução completo (`<jogo>_traducao.csv`, colunas `key, source, Translation, falante, cena, origem, idioma`), deduplicado entre fontes, com a coluna `Translation` vazia e pronta. A detecção de idioma de cada fala é heurística e declarada como tal.
- **Cartão legado × Zen** — antes de escrever a tradução de volta, detecte o formato dos `.uasset` e siga a rota recomendada com os avisos. O app detecta e recomenda; ele **não** empacota IoStore sozinho.

**Unity / Godot / Ren'Py / RPG Maker / Texto:** cada aba tem os mesmos 4 botões — "Detectar arquivos de texto", "Extrair textos para CSV" (`<jogo>_texto.csv`, mesmo formato), "Devolver tradução ao jogo" e "Abrir pasta do CSV". Os limites de cada motor estão escritos na própria aba (e na tabela acima).

> Reextrair **nunca apaga um CSV já traduzido em silêncio**: antes de sobrescrever, uma cópia de segurança datada é guardada e o app avisa onde ela ficou. Sucesso só é anunciado com arquivo novo de verdade — ferramenta que sai com código 0 sem gerar arquivo é erro claro, com o CSV antigo intacto.

### 3. Traduzir e conferir (aba Projeto)

1. **Comparar versões** — o jogo atualizou? CSV antigo já traduzido × CSV novo recém-extraído → CSV de trabalho com o que é novo/mudado para traduzir, preservando a tradução do que não mudou, com contagens e amostras do removido.
2. **Checar tradução** — placeholders divergentes, linhas vazias, chaves duplicadas, resto provável em inglês, mojibake e, com um glossário opcional (markdown com tabelas `Original | PT-BR` ou CSV), termo travado ausente e termo "não traduzir" alterado. Corrija no CSV e rode de novo até limpar.
3. **Gerar instalador** — valide a pasta do patch (arquivos traduzidos já na estrutura do jogo; o CSV pode ser validado junto) e gere a pasta pronta: `INSTALAR.bat` (mescla sem apagar, backup datado antes, log em arquivo, verificação relendo o que foi copiado — "pronto" só com prova), `DESINSTALAR.bat` (restaura o backup) e `LEIA-ME.txt` com os créditos de tradução/revisão. **Teste o INSTALAR numa cópia do jogo antes de enviar para alguém.** Atualização do jogo pela Steam pode sobrescrever a tradução: basta rodar o INSTALAR de novo.

### 4. Ferramentas externas (aba Configuração)

A tabela lista as ferramentas que o Scanner sabe usar, com para que serve cada uma, família, licença, versão instalada **verificada** (ou "não verificada"/"faltando" — o app nunca mostra a versão do registro como se fosse a instalada) e caminho. Por ferramenta: baixar da release oficial (só licença permissiva confirmada), instalar de um ZIP local, remover. Ferramentas **GPL-3.0** e as sem licença confirmada **não têm download automático nem são embutidas** — só o link oficial para você baixar manualmente. O download confere o SHA-256 quando publicado.

## Limitações honestas

- **Windows real é a prova final.** Os núcleos são testados fora do Windows com jogos simulados (fixtures sintéticas) e smoke test do Electron, e o app já rodou em jogo real no PC do mantenedor (demo e jogo completo do Harmony, demos de outros motores nos estudos de localização). Mesmo assim: instalador gerado sem assinatura, `.bat` gerados, ferramentas externas e cada jogo novo só se provam abrindo no seu Windows. Se algo falhar aí, é bug para reportar — não falha sua.
- **Sem assinatura de código** (custa dinheiro): SmartScreen pode avisar na primeira execução, como explicado na instalação. O `.exe` portátil sai sem ícone gravado (limitação do build); o ícone aparece na janela, na barra de tarefas e nos atalhos do instalador.
- **Escrita de volta Unreal não é automatizada**: `.locres` de volta e empacotamento IoStore (FModel + UnrealReZen) são rota guiada com ferramentas externas, não botão do app. A conversão do retoc de volta para Zen já quebrou tabelas de strings em UE < 5.3 na prática — por isso a recomendação de sempre testar primeiro um **patch de controle** com os arquivos originais.
- **Motores detectados sem pipeline** (GameMaker, Construct, Tyrano, KiriKiri, Wolf RPG, Source, MonoGame/FNA/XNA, LÖVE, NScripter e os novos RE/Faith) dizem onde o texto mora e a rota conhecida, mas não extraem dentro do app. Prometer mais que isso seria mentira.
- **Detecção é evidência, não oráculo**: confiança é declarada, versão sem leitura é "provável/desconhecida", esforço em contêiner é "desconhecido até extrair", idioma de fala é heurística. Onde o app não sabe, ele diz que não sabe.
- **Tetos declarados** na extração de texto aberto (500 arquivos, 10 MB/arquivo) e na leitura de índices — o que fica de fora aparece na tela com o motivo.
- Atualização oficial do jogo pode sobrescrever a tradução instalada e invalidar CSVs antigos: o manifesto avisa o que mudou e o comparador da aba Projeto é o caminho de volta.

## Status e provas reais

- **Versão atual: v4.1.0** (27/12/2026) — instalador + ZIP portátil para Windows, com SHA-256 na página da versão. Inclui detectores RE Engine e Faith Engine e correções RPG Maker RGSSAD. Projeto em evolução, ainda não final.
- **Testes**: suíte automatizada em Node com jogos simulados (fixtures 100% sintéticas — nenhum arquivo ou texto de jogo real nos testes). Na v4.0.4: `npm test` exit 0, 658 linhas PASS (635 casos), 0 FAIL, mais smoke test do Electron. Os números de cada versão estão no [CHANGELOG](CHANGELOG.md).
- **Jogo real**: o Scanner nasceu e é corrigido em ciclo estudo → conserto → prova sobre demos e jogos reais instalados (Harmony como caso principal; estudos em Unity, Godot e outros motores geraram as correções das v4.0.2–v4.0.4). Correção provada em fixture sintética **não** é anunciada como provada em jogo real — as notas de cada versão dizem exatamente o que foi provado onde.
- O projeto é mantido por uma pessoa (com ajuda de IA, abaixo), no ritmo que der. Sem prazo prometido para motor novo.

## Como este projeto foi feito

Transparência, porque é o padrão honesto atual: **este projeto foi desenvolvido com assistência de inteligência artificial**, sob direção, revisão e testes do mantenedor. O código, os testes e a documentação foram escritos nesse processo; as decisões de produto, as provas em jogo real e a palavra final são humanas. Ferramentas de terceiros embutidas mantêm suas licenças e autores (abaixo) — em especial, a restrição **NON-AI** do UE4TextExtractor é respeitada: ele é usado para extrair textos para localização, nunca para treinar modelos, e nenhum dado extraído com ele alimenta dataset de treino.

## Ferramentas de terceiros e licenças

Detalhes completos em [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md). Resumo:

**Embutidas no aplicativo** (redistribuídas sem modificação, com o texto da licença junto em `src/tools/<ferramenta>/`):

| Ferramenta | Para quê | Licença |
|---|---|---|
| [retoc](https://github.com/trumank/retoc) v0.1.5 | Converte contêineres IoStore (`.utoc`/`.ucas`) para `.pak` legado | MIT |
| [repak](https://github.com/trumank/repak) v0.2.3 | Empacota/desempacota `.pak` Unreal | MIT + Apache-2.0 |
| [UEExtractor](https://github.com/SolicenTEAM/UEExtractor) v1.0.8.8 | Extrai textos de `.locres`, DataTables e StringTables | MIT |
| [UE4TextExtractor](https://github.com/VD42/UE4TextExtractor) 0.25 | Extrai textos localizáveis (FText) de `.uasset`/`.uexp`/`.umap` | **MIT NON-AI** — proibido usar para treinar/melhorar modelos de IA ou incluir em dataset de treino; extrair texto para localizar não é treino de modelo |

**Externas, só linkadas/guiadas — nunca embutidas, nunca baixadas automaticamente pelo app:**

| Ferramenta | Família | Licença |
|---|---|---|
| [FModel](https://github.com/4sval/FModel) | Unreal | GPL-3.0 |
| [UnrealReZen](https://github.com/Nuked88/UnrealReZen) | Unreal | GPL-3.0 |
| [AssetRipper](https://github.com/AssetRipper/AssetRipper) | Unity | GPL-3.0 |
| [unrpa](https://github.com/Lattyware/unrpa) | Ren'Py | GPL-3.0 |
| [unrpyc](https://github.com/CensoredUsername/unrpyc) | Ren'Py | não declarada no repositório |
| [IoStorePackager](https://github.com/Narknon/IOStorePackager) | Unreal | não declarada no repositório |

**Externas de licença permissiva** (o app pode baixar da release oficial, só quando você clica): [AssetStudio](https://github.com/Perfare/AssetStudio) (MIT), [UnityPy](https://github.com/K0lb3/UnityPy) (MIT), [UABEA](https://github.com/nesrak1/UABEA) (MIT), [GDRE Tools](https://github.com/GDRETools/gdsdecomp) (MIT), [UnRen](https://github.com/mrunkel/unren) (MIT).

Dependências de build: Electron (MIT), electron-packager/electron-builder e NSIS para o instalador; fonte Pixelify Sans (OFL) na interface. Nenhum código GPL faz parte deste aplicativo.

## Não funcionou?

| Sintoma | Causa provável / o que fazer |
|---|---|
| O Windows bloqueou o instalador ("protegeu o seu PC") | SmartScreen sem assinatura paga. Confira o SHA-256 com o da release e use "Mais informações → Executar assim mesmo". Não desative o Defender. |
| O motor detectado está errado ou "não tenho certeza" | A detecção é por evidências e declara a confiança. Confira as evidências no relatório, use o botão "Não é isso" se houver, e abra uma issue com o relatório (sem arquivos do jogo) — motor novo entra pelo formulário de pedido. |
| Relatório diz "línguas: nenhuma" num jogo que tem idiomas | Pode ser língua embutida em contêiner sem índice legível — o relatório declara isso quando é o caso. Extraia os textos e confira o CSV; se continuar errado, issue com o relatório. |
| Extração `.locres` pede .NET ou `.usmap` | Instale o .NET 10 do link oficial que o app indica. O `.usmap` é específico do jogo e vem da comunidade dele (Nexus Mods/fóruns de modding) — o app não fornece. |
| CSV de diálogos veio quase vazio | Os diálogos podem estar como texto simples nos `.uasset`: rode "Varrer os arquivos do jogo" e depois "Extrair os diálogos para traduzir". |
| Contêiner cifrado / pede chave AES | O Scanner não fornece nem procura chaves. Se a comunidade do jogo publica a chave para modding e você a possui legitimamente, os campos das ferramentas aceitam; sem ela, esse jogo para aqui — declarado no relatório. |
| A tradução sumiu depois de atualizar o jogo | A Steam sobrescreveu os arquivos. Rode o `INSTALAR.bat` de novo; para CSVs, use Comparar versões na aba Projeto. |
| Devolução aplicou 0 linhas | É aviso, não sucesso: o texto atual divergiu do CSV (jogo atualizou) ou as origens não batem. Reextraia e compare antes de devolver. |
| Ferramenta externa "não verificada" ou "faltando" | O app não inventa versão instalada. Baixe da release oficial (permissivas) ou pelo link manual (GPL/sem licença) e instale pela aba Configuração. |

Achou um erro ou quer um motor/formato novo? Abra uma issue com o formulário próprio (bug ou pedido de formato/engine). **Nunca anexe arquivos de jogo, CSVs com textos de jogo, chaves ou dados pessoais** — o relatório do scan (HTML/JSON/Markdown) já diz o necessário sem expor nada disso.

## Desenvolvimento

```bash
npm install
npm test          # suíte em Node, jogos simulados, sem Electron
npm start         # roda o app direto (para teste)
npm run pack:win  # empacota win32-x64 em dist/
```

O instalador é gerado por script próprio (`build/build-win.sh`: electron-builder + NSIS em pt-BR). Contribuições: fork, branch, `npm test` verde antes do PR, e descreva em qual jogo/versão você testou — o projeto valida primeiro em jogos simulados, depois em jogo real. Não envie arquivos de jogos comerciais, textos extraídos, chaves nem dados pessoais, em commit ou em issue.

## Créditos

- **Projeto Tradutor de Jogos** — localização brasileira de jogos sem PT-BR, com adaptação cultural. Primeira tradução completa do projeto: *Harmony: The Fall of Reverie*.
- Autores das ferramentas embutidas e externas, nomeados em [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md) — este app só existe porque essas ferramentas existem.
- Desenvolvimento com assistência de IA sob direção e revisão do mantenedor (veja [Como este projeto foi feito](#como-este-projeto-foi-feito)).

## Aviso legal

1. Projeto de fã, **gratuito e sem fins lucrativos**. Se alguém cobrou por este aplicativo, você foi enganado.
2. **Sem nenhuma ligação, aprovação ou endosso** das empresas dos jogos, motores ou lojas citados (DON'T NOD, Epic Games, Unity Technologies, Valve, Capcom, Square Enix e demais). Nomes e marcas pertencem aos seus donos.
3. Este repositório e o aplicativo **não contêm nenhum arquivo, texto, imagem ou chave de nenhum jogo comercial**. Tudo o que o Scanner lê ou extrai vem da cópia instalada no seu computador, para o seu uso.
4. Use apenas em **jogos que você possui legalmente** e respeite os termos de uso de cada jogo/loja. O que você faz com a sua cópia — e o que você distribui a partir dela — é responsabilidade sua.
5. Traduções feitas com esta ferramenta são obras derivadas dos textos originais dos jogos; a licença deste projeto (abaixo) cobre só o código do Scanner, nunca o texto de jogo nenhum.
6. Se você é detentor de direitos e quer que algo seja retirado ou corrigido, abra uma issue — o compromisso é responder e remover o que for devido.
7. Apoie os jogos que você ama comprando as cópias oficiais.

## Licença

O código próprio do Passerelle é distribuído sob a licença **MIT** (titular: PolinRatdev) — veja [LICENSE](LICENSE). Forks são bem-vindos nos termos da MIT. As ferramentas de terceiros mantêm as licenças delas, listadas em [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md), independentemente da licença escolhida para o código próprio.

# Changelog — Passerelle — Tradutor de Jogos

Histórico resumido a partir das notas de versão do projeto. As notas completas de cada versão (com hashes dos arquivos entregues) acompanham as releases. Datas no formato AAAA-MM-DD.

## v4.1.0 — 2026-12-27

Primeira versão pública. Projeto em evolução, ainda não final. Nome do produto: **Passerelle**.

- **Detector RE Engine (Capcom)**: `.pak` com magia KPKA no início (não confundir com o `.pak` Unreal, cuja magia fica no rodapé) + layout `re_chunk_*.pak`; declara onde o texto mora (`.msg` GMSG, todas as línguas num arquivo) e que ainda não há pipeline no app.
- **Detector Faith Engine (Square Enix)**: `.pac` com magia PACK + pacotes por língua em `data/NNNN.<código>.pac` (texto × voz separados); pacote de língua presente não é anunciado como língua traduzida nem alcançável. Sem pipeline no app.
- **Regressões RPG Maker RGSSAD**: `Game.rgssad` (XP/VX/VX Ace) classificado como candidato ALTA e contêiner protegido, nunca "aberto/0 strings"; `Game.ini` não é mais confundido com JSON.

## v4.0.4 — 2026-12-20

Correções do estudo de localização nº 5 (Godot gettext `.po`, itens H1–H12). O erro central: o segundo pipeline do Godot era invisível — 19 `.po` no pacote e o Scanner respondia "sem línguas".

- Godot gettext: `.po` no índice do `.pck` e no registro do projeto, com línguas separadas (pt-BR × pt-PT; `cz` e `es_XL` sem inventar locale), arquivo `.po` morto nomeado, esforço exato pelas chaves do conjunto atual e auditoria a partir do `.po` sem extrair o pacote. Scripts `.gdc` e fonte principal em `.res` exportado no inventário.
- Nota de compatibilidade (build customizada/GDExtension) não é mais citada como evidência de língua.
- Auditoria de línguas: pseudo-localização mascarada como quarto estado, fonte dupla gettext (msgid × inglês editado, base declarada), camada semântica datada por discriminantes, printf alterado por dentro (`%0,2f`) como classe própria, crédito × regime e registro português por paradigma (você × tu na flexão).
- Testes: `npm test` exit 0, 658 linhas PASS (635 casos), 0 FAIL (+84 casos novos). Fixtures 100% sintéticas.
- Honesto: instalador sem prova em Windows real nesta versão; prova em jogo real é etapa seguinte do ciclo, não afirmada aqui.

## v4.0.3 — 2026-12-20

Correções do estudo nº 4 (Godot, itens D1–D11): o mesmo erro central — "sem línguas/sem pipeline" num jogo com 36 línguas no índice em claro do `.pck`.

- Godot: leitura somente-leitura do índice do `.pck` sem extrair (formatos GDPC 0–4, tetos, degradação honesta): línguas dos `.translation` (pt-BR separado de pt-PT), língua registrada × morta, CSV de localização, fontes `.fontdata`, cifragem por entrada, `.pck` embutido em executável. Ferramenta recomendada: GDRE Tools oficial.
- Contêiner binário não mostra mais amostra de cabeça como texto; `.pck` válido é prioridade ALTA; build customizada (GodotSteam) e GDExtension viram nota de compatibilidade, não risco.
- Completion declarado pelo jogo confrontado com o medido quando há texto acessível; sem confronto possível, declarado não-confrontável, nunca aceito.
- Auditoria de línguas: resíduo por sistema e sobreposição entre línguas (Jaccard), placeholder classificado (apagado/renomeado/trocado/digitado/pipe), diff de variantes irmãs só onde ambas traduziram, mojibake por língua/chave, ausente separado de idêntica. A checagem de tradução também flagra mojibake e placeholder divergente.
- Testes: `npm test` exit 0, 570 linhas PASS, 0 FAIL (82 casos novos).

## v4.0.2 — 2026-12-20

Correções de três estudos de localização em demos reais (Unity e Unreal): o erro recorrente era língua presente não detectada.

- Línguas por evidência interna em Unity/Unreal: bundles Addressables de localização, catálogo, CSV solto (colunas preenchidas × slots vazios; slot PT-BR vazio = pipeline pronto), índice do `.pak`, campos na DLL do jogo. Havendo evidência, nunca mais "sem línguas" — no pior caso, "línguas embutidas não detectáveis sem extrair".
- Proteção honesta do `.pak` legado (parser próprio somente-leitura do índice): cifrado / parcial / desconhecido — falha de parser nunca vira "aberto".
- Esforço sem inventar: tabela de ferramenta, catálogo e resíduo fora da contagem; bundle comprimido = "não contável sem extrair"; CSV com chave conta exato sem somar duplicata.
- Versão do Unreal lida do executável (recurso PE); rota legado × Zen por geração, sem narrativa Zen onde não há IoStore.

## v4.0.1 — 2026-12-20

Correções do dogfooding na demo real do Harmony (itens N1–N9).

- Instalação padrão Unreal não é mais "vários jogos": a pasta `Engine/` (CrashReportClient) não conta como segundo jogo, e caminho rápido e scan completo dão o mesmo veredito.
- Versão do Unreal: aceita X.Y.Z lida do executável; sem leitura, geração provável declarada como provável a partir do contêiner, ou instrução de declarar a versão na ferramenta externa.
- Esforço em jogo de contêiner: "desconhecido até extrair", sem número inventado de amostra.
- "O que enviar" em IoStore manda o trio `.pak+.utoc+.ucas` (e o par `global.*` nomeado); ferramentas recomendadas alinhadas à rota Zen.
- Línguas, riscos, contagem e manifesto só do jogo (resíduo fora, exclusões declaradas); detector legado × Zen reconhece o contêiner na pasta; jogo aberto não ganha aviso de proteção; confiança exibida é a real.
- UnrealReZen aponta para o fork atual e os pré-requisitos .NET estão declarados na Configuração.
- Testes: `npm test` exit 0, 422 PASS, 0 FAIL, mais rodada somente-leitura sobre a demo real.

## v4.0.0 — 2026-12-20

Interface nova, detector automático de verdade e instalador de verdade. Direção declarada: facilitador para todos os jogos, em todos os formatos possíveis.

- Interface: trilho lateral agrupado por fluxo, faixa de contexto com jogo/motor e etapas 1 Jogo → 2 Scan → 3 Textos → 4 Traduzir → 5 Instalador; motor detectado em destaque, outros visíveis e recolhidos; arrastar a pasta do jogo para a janela; jogos recentes ("continuar de onde parou"); acessibilidade (teclado, contraste, reduced-motion).
- Detector por registro: 16 motores/formatos reconhecidos (Unreal, Unity, Godot, Ren'Py, RPG Maker de todas as gerações, GameMaker, Construct, Tyrano, KiriKiri, Wolf RPG, Source/Source 2, MonoGame/FNA/XNA, LÖVE, NScripter, neoSphere e texto genérico), votando com evidências e confiança declarada. Versão só afirmada quando lida do jogo, com fonte. Motor sem pipeline diz onde o texto mora e a rota conhecida.
- Instalador NSIS em pt-BR ("somente para mim" recomendado, sem administrador; atalhos; desinstalador registrado; instalar por cima preserva dados) + ZIP portátil da mesma base. Ferramentas baixadas guardadas na pasta de dados do usuário, sobrevivendo a atualização.
- Testes: `npm test` exit 0, 361 PASS, 0 FAIL; smoke test do Electron.
- Honesto: instalador gerado fora do Windows e sem assinatura — SmartScreen pode avisar; Windows real é a prova final.

## v3.0.0 — 2026-12-19

O aplicativo deixa de ser só extrator e vira projeto de tradução de ida e volta com prova.

- **Aba Projeto**: comparar versões de CSV (novo/mudado/igual/removido, preservando tradução do que não mudou), checar tradução contra glossário (placeholder, vazia, duplicada, resto em inglês, termo travado, "não traduzir") e gerar instalador de um clique (`INSTALAR.bat` com backup datado, log e verificação; `DESINSTALAR.bat` restaura; `LEIA-ME.txt` com créditos).
- Detector legado × Zen na aba Unreal, com a rota de volta recomendada e os avisos aprendidos no Harmony. Detecta e recomenda; não promete empacotamento automatizado.
- Correções de confiança: reextrair nunca apaga CSV traduzido em silêncio (cópia datada antes); sucesso só com arquivo novo de verdade; devolução de 0 linhas é aviso; linha divergente é pulada e reportada; caminho escapando da pasta do jogo é recusado; versão de ferramenta desconhecida é "não verificada", nunca a do registro.
- UnrealReZen entra no registro de ferramentas (GPL-3.0, só manual/externo).
- Declarado como ainda não feito: write-back `.locres` automatizado, empacotamento IoStore automatizado, generalização do cartão de diálogos para além do formato do Harmony.

## v2.0.0 — 2026-11-17

- **Removido o Mod Loader** (Reloaded-II + UnrealEssentials + UTOC Extractor) por decisão do mantenedor: caminho abandonado, aba e código removidos. O caminho de volta definitivo passa a ser externo ao aplicativo.
- **Abas por engine** (Unity, Godot, Ren'Py, RPG Maker, Texto): detectar onde o texto mora, extrair texto aberto para CSV e devolver a tradução com backup `.bak` antes de escrever. Cada aba declara seu limite (Unity `.assets`, Godot `.pck`, Ren'Py `.rpyc` dependem de ferramenta externa).
- **Aba Configuração**: registro de ferramentas externas com licença, versão instalada ou "faltando" e caminho; download da release oficial só para licença permissiva (GPL e sem licença confirmada só têm link manual); instalar de ZIP local; remover.
- Detectar jogos da Steam lê os manifestos e mostra o motor de cada jogo; 1 clique seleciona.
- Mantido: scan somente-leitura, relatório, as 4 extrações Unreal, as 4 ferramentas embutidas nas mesmas versões, sem rede no scan e sem telemetria.

## v1.6.0 — 2026-11

- Fase Mod Loader (Reloaded-II + UnrealEssentials): aplicar a tradução nos arquivos Zen originais e montar o mod sem reempacotar. **Removida na v2.0.0** — registrada aqui por honestidade histórica. As ferramentas GPL eram externas, nunca embutidas.
- Testes à época: 165/165 PASS com jogos simulados. Limitação declarada à época: Mod Loader ainda não validado em jogo real.

## v1.5.1 — 2026-11

- Correções de qualidade do CSV de tradução: francês sem fragmentar nos acentos, idioma certo por fala, narração com cena e falante.

## v1.5.0 — 2026-11

- Extração dos diálogos **para traduzir**: CSV com `key, source, Translation, falante, cena, origem, idioma`, deduplicado entre fontes, com detecção de idioma (en/fr) declarada como heurística.

## v1.4.0 — 2026-11

- Varredura profunda: procura falas como texto simples dentro dos `.uasset`/`.uexp`/`.umap` quando os diálogos não são FText. Foi ela que, no jogo real, revelou onde os diálogos do Harmony moram.

## v1.3.2 — 2026-11

- Resiliência por pasta na extração de diálogos: uma pasta que quebra (ex.: áudio Wwise) não impede as outras; pastas puladas são avisadas.

## v1.3.1 — 2026-11

- Cartão de erro persistente com log e "Copiar detalhes"; botões de abrir pasta sempre funcionais; limpeza de intermediários nunca apaga `.csv`.

## v1.3.0 — 2026-11

- Extração de diálogos `.uasset` em 3 passos automáticos (retoc → repak → UE4TextExtractor, embutidos com licenças), por pasta de conteúdo, pulando áudio Wwise. Aviso de intermediários ~2× o tamanho do jogo, com botão de limpeza.

## v1.2.0 — 2026-11

- Extração de textos `.locres` para CSV (UEExtractor embutido, MIT; precisa do .NET 10). Primeiro CSV real gerado do jogo de prova.

## v1.1.0 — 2026-11-16

- Correções do primeiro scan real (demo do Harmony no PC do mantenedor): manifesto completo sem limite de tamanho e exclusão do CrashReportClient dos resultados.

## v1.0.0 — 2026-11

- Scan de jogos (Unity, Unreal, Godot, Ren'Py, RPG Maker, neoSphere), relatório HTML/JSON/Markdown, manifesto SHA-256 com diff de atualizações, detecção de contêiner cifrado e de fontes/texto em imagem. Aplicativo portátil para Windows (Electron), somente leitura, sem rede e sem telemetria.

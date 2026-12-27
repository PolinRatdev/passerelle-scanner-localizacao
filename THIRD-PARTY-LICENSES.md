# Licenças de terceiros — Passerelle — Tradutor de Jogos

Este projeto usa ferramentas de terceiros. **Nada aqui é código alheio sendo apresentado como nosso**: cada ferramenta abaixo mantém sua própria licença e seus próprios autores. Os textos completos das licenças das ferramentas **embutidas** viajam junto com o aplicativo, em `src/tools/<ferramenta>/`, e também dentro do instalador/ZIP.

> Nota sobre a licença deste projeto: o código próprio do Scanner é **proposto** sob MIT (ver `LICENSE`) — decisão final do mantenedor ainda pendente, incluindo o titular do copyright. As licenças abaixo **não mudam** por causa disso: cada ferramenta continua sob a licença dela, qualquer que seja a escolha final.

Atualizado em 2026-12-27 a partir do registro de ferramentas do código (`src/toolmanager.js`) e do conteúdo de `src/tools/`.

---

## 1. Ferramentas embutidas (vêm dentro do aplicativo)

São obtidas só das releases oficiais no GitHub e redistribuídas sem modificação, com o aviso de licença, como cada licença permite. São os únicos binários de terceiros dentro do instalador/ZIP — nenhum deles é GPL.

### retoc — v0.1.5

- **O que faz:** converte contêineres IoStore (`.utoc`/`.ucas`) para `.pak` legado.
- **Origem oficial:** https://github.com/trumank/retoc
- **Licença: MIT** — Copyright (c) 2025 Truman Kilen and Archengius.
- **Texto completo:** `src/tools/retoc/LICENSE-retoc.txt`

### repak — v0.2.3

- **O que faz:** empacota e desempacota arquivos `.pak` (Unreal Engine).
- **Origem oficial:** https://github.com/trumank/repak
- **Licença: dupla MIT + Apache-2.0** — Copyright 2024 Truman Kilen, spuds.
- **Textos completos:** `src/tools/repak/LICENSE-repak-MIT.txt` e `src/tools/repak/LICENSE-repak-APACHE.txt`

### UEExtractor — v1.0.8.8

- **O que faz:** extrai textos de `.locres`, DataTables e StringTables de jogos Unreal.
- **Origem oficial:** https://github.com/SolicenTEAM/UEExtractor
- **Licença: MIT** — Copyright (c) 2024 Denis Solicen, Copyright (c) 2024 Ambi.
- **Texto completo:** `src/tools/UEExtractor/LICENSE-UEExtractor.txt`
- **Observação:** é um programa .NET — precisa do .NET 10 instalado no Windows.

### UE4TextExtractor — 0.25

- **O que faz:** extrai textos localizáveis (FText) de arquivos `.uasset`/`.uexp`/`.umap` já desempacotados.
- **Origem oficial:** https://github.com/VD42/UE4TextExtractor
- **Licença: MIT NON-AI** — Copyright (c) 2021-2023, VD42.
- **Texto completo:** `src/tools/UE4TextExtractor/LICENSE-UE4TextExtractor.txt`
- **⚠️ Restrição NON-AI (vale para este projeto e para quem usar o app):** o software — e qualquer modificação dele — **não pode ser usado para treinar ou melhorar algoritmos de aprendizado de máquina**, incluindo inteligência artificial, processamento de linguagem natural ou mineração de dados, e **não pode ser incluído em nenhum dataset de treino** de tais algoritmos. O uso deste projeto — extrair os textos de um jogo que você possui para localizá-lo — **não é treino de modelo**; é o uso normal da ferramenta. Nenhum texto extraído com ele alimenta dataset algum. A restrição está declarada aqui, no README e no `LEIA-ME.txt` do aplicativo.

---

## 2. Ferramentas externas (NÃO embutidas)

O Scanner conhece estas ferramentas, explica para que servem e localiza o executável já instalado no computador do usuário. O que ele faz com cada uma depende da licença:

- **Licença permissiva confirmada (MIT e afins):** o aplicativo pode baixar da **release oficial** no GitHub, só quando o usuário clica, conferindo o SHA-256 quando publicado. A ferramenta baixada mora na pasta de dados do usuário, fora do aplicativo.
- **GPL-3.0 ou licença não confirmada:** o aplicativo **nunca baixa sozinho e nunca embute**. Ele só mostra o link oficial para download manual e, depois, chama o programa já instalado como ferramenta externa. Usar um programa GPL como ferramenta externa, sem copiar o código dele, não torna este projeto GPL — e é exatamente por isso que nenhum binário ou código GPL faz parte deste repositório, do instalador ou do ZIP.

### GPL-3.0 — somente linkadas/externas

| Ferramenta | Família | Origem oficial | Licença |
|---|---|---|---|
| FModel | Unreal | https://github.com/4sval/FModel | GPL-3.0 |
| UnrealReZen (fork atual) | Unreal | https://github.com/Nuked88/UnrealReZen | GPL-3.0 |
| AssetRipper | Unity | https://github.com/AssetRipper/AssetRipper | GPL-3.0 |
| unrpa | Ren'Py | https://github.com/Lattyware/unrpa | GPL-3.0 |

Pré-requisitos declarados no app (instalar só se a ferramenta pedir ao abrir): FModel tende a pedir o .NET 10 Windows Desktop Runtime x64; UnrealReZen, o .NET 8 Runtime x64 — sempre pelos links oficiais da Microsoft mostrados na aba Configuração.

### Licença não declarada — tratadas como não embutíveis

| Ferramenta | Família | Origem oficial | Situação |
|---|---|---|---|
| unrpyc | Ren'Py | https://github.com/CensoredUsername/unrpyc | Licença não declarada no repositório — só link manual até alguém confirmar a licença oficial |
| IoStorePackager | Unreal | https://github.com/Narknon/IOStorePackager | Licença não declarada no repositório — só link manual até alguém confirmar a licença oficial |

### Permissivas — download opcional da release oficial pelo app

| Ferramenta | Família | Origem oficial | Licença |
|---|---|---|---|
| AssetStudio | Unity | https://github.com/Perfare/AssetStudio | MIT |
| UnityPy | Unity | https://github.com/K0lb3/UnityPy | MIT |
| UABEA | Unity | https://github.com/nesrak1/UABEA | MIT |
| GDRE Tools (gdsdecomp) | Godot | https://github.com/GDRETools/gdsdecomp | MIT |
| UnRen | Ren'Py | https://github.com/mrunkel/unren | MIT |

---

## 3. Dependências de build e interface

- **Electron** (MIT) — runtime do aplicativo de desktop; viaja no instalador/ZIP como runtime.
- **electron-packager** (BSD-2-Clause) e **electron-builder** (MIT) + **NSIS** (licença zlib/libpng) — usados só para empacotar e gerar o instalador; não são código deste projeto.
- **Fonte Pixelify Sans** (SIL Open Font License 1.1 — OFL), em `src/page/*.woff2`, usada nos títulos da interface retrô do app.

---

## 4. O que NÃO está neste projeto

- **Nenhum arquivo de jogo comercial** (`.pak`, `.ucas`, `.uasset`, `.locres` de jogos) — o Scanner lê a pasta do jogo no computador do usuário; nada disso é distribuído aqui.
- **Nenhum texto de jogo, original ou traduzido** — os CSVs são gerados no computador do usuário a partir dos jogos dele. Os testes usam apenas jogos simulados com conteúdo sintético.
- **Nenhuma chave de criptografia de jogo** (AES ou outra), e nenhuma instrução de contorno de proteção ou DRM.
- **Nenhum código ou binário GPL** — as ferramentas GPL da seção 2 são apenas linkadas e chamadas como programas externos já instalados pelo usuário.

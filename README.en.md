# Localization Scanner — Game Translator (Passerelle — Tradutor de Jogos)

> A Windows desktop app that scans the folder of a game **you already have installed** and tells you **where the translatable text lives** — and, where the format allows, extracts that text to CSV, helps you check the translation, and prepares the way back. Built to localize games that ship without Brazilian Portuguese, with cultural adaptation rather than word-for-word translation. The app's interface is in Portuguese (pt-BR).

[![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20(64--bit)-lightgrey)](#requirements)
[![Version](https://img.shields.io/badge/version-v4.1.0-blue)](#status-and-real-world-testing)
[![License](https://img.shields.io/badge/license-MIT%20(proposed)-yellow)](#license)

[Versão em português](README.md)

> [!IMPORTANT]
> **A localization tool for your own copies of your games.** This project distributes no game, no game text, and no encryption keys. It reads the installed game folder on your computer and works on that. Use it only on games you legally own, and respect each game's and store's terms of use.
>
> *A free, non-profit fan project, with no affiliation with the companies behind the games or engines mentioned. See the [legal notice](#legal-notice).*



---

## What it is

You bought a game with **no PT-BR** and want to localize it. The first problem is almost never translating — it is **finding where the text lives**: inside `.pak` archives, IoStore containers (`.utoc`/`.ucas`), string tables, dialogue graphs, `.locres` files, Unity bundles, a Godot `.pck` index… Every engine — and every game — stores text somewhere different, and half the work is figuring out where, whether a language pipeline already exists, which languages are already there (and which are empty or dead), and how much effort the translation will take.

The Scanner does that reconnaissance and follows the translation project round-trip:

1. **Scans** the game folder: detects the engine (with evidence and declared confidence), inventories the files, classifies where translatable text is (HIGH / MEDIUM / LOW), lists the languages already present, flags risks/blockers (text baked into images, fonts without accents, encrypted containers…) and estimates effort — without inventing a number when it cannot measure.
2. **Extracts** text to CSV where the app can do it itself (Unreal `.locres` and `.uasset` dialogue; open text from Unity/Godot/Ren'Py/RPG Maker and generic files), in the project's translation format: `key, source, Translation, falante, cena, origem, idioma` (speaker, scene, origin, language).
3. **Checks and writes back**: compares old vs. new CSV when the game updates, checks the translation against a glossary (placeholders, empty lines, locked terms), writes open text back to the original files **with a backup first**, and generates a one-click installer (`INSTALAR.bat` / `DESINSTALAR.bat`) for the finished translation.

Everything happens on your computer: **no telemetry, no server, no data collection**. The only network use is downloading external tools from their official GitHub releases — only when you click, and only permissively licensed ones (see [Third-party tools](#third-party-tools-and-licenses)).

## What it does — and what it does not do

### Does

- Detect the game's engine through a registry of detectors that **vote with evidence**: the report shows why, and the confidence (certain / probably / not sure). Engine version is only asserted when read from the game itself, with the source cited; when it cannot be read, the app says "probable" or "unknown" — it never guesses as if it were certain.
- Inventory text candidates (path, size, format by magic bytes, estimated string count when measurable, text samples), languages present (separating pt-BR from pt-PT, empty slot from translated language, registered language from dead one), fonts, text-in-image, and container protection status.
- Write a **SHA-256 manifest** on every scan and, on the next scan, report what the game updated.
- Extract Unreal text: `.locres`/tables to CSV; `.uasset` dialogue in 3 automatic steps; deep scan for lines stored as plain text; deduplicated translation CSV with speaker/scene/language.
- Extract and write back **open text** (`.json`, `.csv`, `.xml`, `.po`, `.rpy`, `.tscn`, `.tres`, `.txt`, `.ini`, `.int`) in the Unity, Godot, Ren'Py, RPG Maker and Text tabs — write-back always with a `.bak` backup first, and a line whose text changed since extraction is skipped and reported, never applied to the wrong line.
- Detect the `.uasset` format (legacy vs. Zen/IoStore) and **recommend the known route back**, with the warnings learned in practice.
- **Project tab**: compare CSV versions, check translation against a glossary, and generate a translation installer/uninstaller with dated backup, log, and verification of what was copied.
- Manage external tools (Settings tab): what each one does, license, verified installed version or "not verified", download from the official release when the license allows, install from a local ZIP, and removal.

### Does not

- **Distribute or download games, game text, or keys.** Without your installed copy, there is nothing to scan.
- **Bypass copy protection or DRM**, or teach how to. If a container is encrypted, the report says so and stops there; key fields that exist in the bundled tools are for a key you already legitimately hold (for example, one published by the game's modding community) — the app neither provides nor hunts for keys.
- **Translate by itself.** It prepares the CSV and checks the result; translation is human work (with or without AI assistance — the translator's call; see [How this project was made](#how-this-project-was-made)).
- **Pack IoStore by itself** or automate write-back into `.locres`/Zen `.uasset`: it detects, recommends the route, and guides; packing uses external tools you install (see limitations).
- **Promise every game is localizable.** Some formats are detected and documented ("where the text lives and the known route") without an in-app pipeline. That is stated on screen, not hidden.
- Run on macOS/Linux as a product (the code is Electron and the cores are tested outside Windows, but the shipped app is Windows 64-bit).

## Supported engines and formats

Checked against the detector registry in the code (`src/detectors.js`). "Detects" = recognizes the engine, inventories, and says where the text lives. "Extracts/writes back in-app" = a pipeline that runs inside the Scanner. The rest is a guided external route.

| Engine / format | Detects & inventories | Extracts in-app | Writes back in-app | Honest notes |
|---|---|---|---|---|
| **Unreal Engine** (legacy `.pak` and IoStore `.utoc`/`.ucas`) | ✅ | ✅ `.locres`, `.uasset` dialogue, deep scan, translation CSV | ⚠️ guided route | `.locres` write-back is not automated; IoStore packing is external (FModel + UnrealReZen, GPL, link-only). UE5/IoStore games may need a `.usmap` you obtain from the game's community. |
| **Unity** (Mono / IL2CPP, Addressables) | ✅ | ⚠️ open text and language evidence (bundles, catalog, CSV) | ⚠️ open text only | Text inside `.assets`/bundles needs an external tool (AssetStudio/UnityPy/UABEA — guided in the Settings tab). |
| **Godot** (`.pck` GDPC, gettext `.po`, `.translation`) | ✅ reads the `.pck` index without extracting | ⚠️ open text; languages/effort/audit from the index and `.po` files | ⚠️ open text only | Binary `.translation` contents and `.pck` extraction need GDRE Tools (external). |
| **Ren'Py** | ✅ | ✅ `.rpy` and open text | ✅ open text, with backup | `.rpyc` needs unrpyc; `.rpa` needs unrpa/UnRen (external). |
| **RPG Maker** (MV/MZ and RGSS generations) | ✅ | ✅ MV/MZ JSON and open text | ✅ JSON/open text, with backup | `.rgssad`/`.rgss2a`/`.rgss3a` archives are detected and classified; opening them is an external route. |
| **GameMaker** | ✅ | — | — | Detected, no in-app pipeline yet: the report says where the text lives and the known route. |
| **Construct** | ✅ | — | — | Same. |
| **TyranoScript / TyranoBuilder** | ✅ | — | — | Same. |
| **KiriKiri (KAG)** | ✅ | — | — | Same. |
| **Wolf RPG Editor** | ✅ | — | — | Same. |
| **Source / Source 2** | ✅ | — | — | Same. |
| **MonoGame / FNA / XNA** | ✅ | — | — | Same. |
| **LÖVE** | ✅ | — | — | Same. |
| **NScripter / ONScripter** | ✅ | — | — | Same. |
| **neoSphere** | ✅ | ⚠️ open text | ⚠️ open text | — |
| **RE Engine (Capcom)** and **Faith Engine (Square Enix)** | ✅ in current code, **not yet released** | — | — | New detectors (KPKA `.pak` / PACK `.pac`) written after v4.1.0; they land in the next release (working hypothesis: v4.1.0 — final number not yet decided). No in-app pipeline. |
| **Generic text** (no engine identified) | ✅ | ✅ `.json/.csv/.xml/.po/.rpy/.tscn/.tres/.txt/.ini/.int` | ✅ with backup | Declared caps: 500 files and 10 MB per file; whatever is left out is shown on screen with the reason. |

The project's proving case is **Harmony: The Fall of Reverie** (Unreal Engine 5.0.3, DON'T NOD): scanning its demo and then the full game is where most of the 4.0.x fixes came from. It is a proving case, not a limit — Passerelle's direction is to be a facilitator for all games and formats possible.

## Requirements

- **Windows 10 or 11, 64-bit.**
- **Your own copy of the game, bought and installed** (Steam or another store). The Scanner reads the game folder; it does not download or distribute game files.
- **Free disk space**: Unreal dialogue extraction creates intermediates of ~2× the game's size. The app warns first and has a cleanup button (which never deletes CSVs).
- **.NET 10** — only for `.locres` extraction (bundled UEExtractor). If missing, the app warns and points to Microsoft's official download. Other external tools may need their own .NET runtimes; the Settings tab declares each prerequisite — install only if the tool asks on launch, not as a precaution.
- Internet is **not** needed to scan/extract/check. Only to download optional external tools, when you click.

## Installation

> [!NOTE]
> Downloads live in this repository's **Releases**. **Code → Download ZIP is not the installer** — it is the source code.

Two ways, same app, same data:

### Installer (recommended)

1. Download `Scanner-de-Localizacao-Tradutor-de-Jogos-Setup-<version>.exe` from the latest release.
2. Run it and follow the Portuguese wizard. The recommended option is **"somente para mim"** (only for me — no administrator password). It creates desktop and Start-menu shortcuts and registers the uninstaller with Windows.
3. **Updating is installing over the top**: settings, manifests, extractions and downloaded tools live in your user data folder and are preserved.
4. **Uninstalling** via Settings → Apps removes the program and shortcuts, and keeps your data.

### Portable ZIP (no install)

1. Download `Scanner-Localizacao-Tradutor-de-Jogos-v<version>-portatil-win32-x64.zip` from the same release.
2. Extract the folder anywhere and run `Passerelle — Tradutor de Jogos.exe`.

### Windows warning (SmartScreen)

The installer has **no paid code-signing certificate** yet, so on first run Windows may show *"Windows protected your PC"* / unknown publisher. That does not mean a virus was detected: it is Windows saying it does not know the file yet. To continue: **"More info" → "Run anyway"**. Never disable Defender/SmartScreen because of this.

To verify the download is the original, compare the SHA-256 published in the release notes (PowerShell: `Get-FileHash .\file.exe`). Download **only** from this repository's Releases — copies elsewhere could contain anything.

## How to use

The flow is the step bar at the top of the app: **1 Game → 2 Scan → 3 Text → 4 Translate → 5 Installer**. Tabs: Scan · Report · Unreal · Unity · Godot · Ren'Py · RPG Maker · Text · Project · Settings · Guide · Manifest. The detected engine is highlighted; the others stay visible, collapsed.

### 1. Scan the game

1. Open the Scanner.
2. Click **"Escolher pasta do jogo…"** (choose game folder) and select the installed game's folder — or drag the folder onto the window — or use **"Detectar jogos da Steam"** (detect Steam games) and pick from the list (each game shows its detected engine). The app remembers recent games ("continue where you left off").
3. Click **"Escanear pasta"** (scan folder). Scanning is **read-only**: nothing in the game is modified.
4. In the **Report** tab, review (and save as HTML, JSON or Markdown if you like):
   - detected engine and version (when identifiable) **with the evidence** and declared confidence;
   - official languages already present — including empty slots, dead languages, and pt-BR vs. pt-PT kept separate;
   - candidate file table (path, size, format by magic bytes, estimated string count when measurable, text samples);
   - container protection status (encrypted / partial / open / unknown — a failed read never becomes "open");
   - text-in-image and fonts (classic PT-BR blockers: accents missing from the font, text drawn into textures);
   - recommended tools for that game, the exact list of what to send whoever will translate, risks/blockers, and an effort estimate (or "unknown until extracted", when measuring would mean inventing).
5. Every scan writes a **SHA-256 manifest** (Manifest tab), declaring what it excluded. The next scan compares and reports what the game updated.

### 2. Extract the text

**Unreal (Unreal tab):**

- **"Extrair textos"** (extract text) — CSV from `.locres` (UI, data tables, string tables), via the bundled UEExtractor. UE5/IoStore games may ask for a `.usmap` (a file the game's community usually publishes; put it in the game's main folder).
- **"Extrair diálogos"** (extract dialogue) — dialogue CSV from `.uasset`, in 3 automatic steps (retoc → repak → UE4TextExtractor, all bundled), one content folder at a time, skipping audio (WwiseAudio). If a folder fails, it continues with the others and reports which were skipped.
- **"Varrer os arquivos do jogo"** (deep-scan the game files) — if the dialogue CSV comes back nearly empty, this looks for lines stored as plain text inside `.uasset`/`.uexp`/`.umap` and produces a strings CSV + JSON summary. Read-only, no .NET.
- **"Extrair os diálogos para traduzir"** (extract dialogue for translation) — the full translation CSV (`<game>_traducao.csv`, columns `key, source, Translation, falante, cena, origem, idioma`), deduplicated across sources, with the `Translation` column empty and ready. Per-line language detection is heuristic and declared as such.
- **Legacy vs. Zen card** — before writing the translation back, detect the `.uasset` format and follow the recommended route with its warnings. The app detects and recommends; it does **not** pack IoStore by itself.

**Unity / Godot / Ren'Py / RPG Maker / Text:** each tab has the same 4 buttons — detect text files, extract text to CSV (`<game>_texto.csv`, same format), write translation back to the game, and open the CSV folder. Each engine's limits are written in its own tab (and in the table above).

> Re-extracting **never silently deletes an already-translated CSV**: before overwriting, a dated safety copy is kept and the app says where it is. Success is only announced with a genuinely new file — a tool that exits 0 without producing output is a clear error, with the old CSV intact.

### 3. Translate and check (Project tab)

1. **Compare versions** — game updated? Old translated CSV × newly extracted CSV → a work CSV with what is new/changed to translate, preserving translations of unchanged lines, with counts and samples of removals.
2. **Check translation** — divergent placeholders, empty lines, duplicate keys, likely leftover English, mojibake and, with an optional glossary (markdown `Original | PT-BR` tables or CSV), missing locked terms and altered "do not translate" terms. Fix in the CSV and run again until clean.
3. **Generate installer** — validate the patch folder (translated files already in the game's structure; the CSV can be validated too) and generate the ready folder: `INSTALAR.bat` (merges without deleting, dated backup first, log file, verification by re-reading what was copied — "done" only with proof), `DESINSTALAR.bat` (restores the backup) and `LEIA-ME.txt` with translator/reviewer credits. **Test INSTALAR on a copy of the game before sending it to anyone.** A Steam game update may overwrite the translation: just run INSTALAR again.

### 4. External tools (Settings tab)

The table lists the tools the Scanner knows how to use, with what each does, family, license, **verified** installed version (or "not verified"/"missing" — the app never shows the registry version as if it were installed) and path. Per tool: download from the official release (confirmed permissive license only), install from a local ZIP, remove. **GPL-3.0** tools and those without a confirmed license have **no automatic download and are never bundled** — only the official link for you to download manually. Downloads verify SHA-256 when published.

## Honest limitations

- **Real Windows is the final proof.** The cores are tested outside Windows with simulated games (100% synthetic fixtures) and an Electron smoke test, and the app has run on real games on the maintainer's PC (Harmony's demo and full game, other engines' demos in the localization studies). Still: the unsigned installer, generated `.bat` files, external tools, and each new game are only proven by opening them on your Windows. If something fails there, it is a bug to report — not your fault.
- **No code signing** (it costs money): SmartScreen may warn on first run, as explained under Installation. The portable `.exe` ships without an embedded icon (build limitation); the icon shows in the window, taskbar, and installer shortcuts.
- **Unreal write-back is not automated**: `.locres` write-back and IoStore packing (FModel + UnrealReZen) are a guided route with external tools, not an app button. retoc's conversion back to Zen has broken string tables on UE < 5.3 in practice — hence the standing advice to always test a **control patch** with the original files first.
- **Engines detected without a pipeline** (GameMaker, Construct, Tyrano, KiriKiri, Wolf RPG, Source, MonoGame/FNA/XNA, LÖVE, NScripter, and the new RE/Faith) say where the text lives and the known route, but do not extract inside the app. Promising more would be a lie.
- **Detection is evidence, not an oracle**: confidence is declared, unread version is "probable/unknown", container effort is "unknown until extracted", line language is heuristic. Where the app does not know, it says so.
- **Declared caps** on open-text extraction (500 files, 10 MB/file) and index reading — whatever is left out is shown on screen with the reason.
- An official game update can overwrite an installed translation and stale old CSVs: the manifest reports what changed, and the Project tab's comparator is the way back.

## Status and real-world testing

- **Current released version: v4.1.0** (2026-12-20) — installer + portable ZIP, with published SHA-256. Later source-only fixes (RE Engine and Faith Engine detectors, RPG Maker RGSSAD regressions) are in the code and tests, **not yet released**; the next version's working hypothesis is **v4.1.0**, final number not yet decided.
- **Tests**: automated Node suite with simulated games (100% synthetic fixtures — no real game files or text in tests). At v4.1.0: `npm test` exit 0, 658 PASS lines (635 cases), 0 FAIL, plus an Electron smoke test. Per-version numbers are in the [CHANGELOG](CHANGELOG.md).
- **Real games**: Passerelle is born and fixed in a study → fix → proof cycle over installed demos and real games (Harmony as the main case; studies on Unity, Godot and other engines produced the v4.0.2–v4.1.0 fixes). A fix proven on a synthetic fixture is **not** announced as proven on a real game — each version's notes say exactly what was proven where.
- Maintained by one person (with AI assistance, below), at whatever pace life allows. No promised dates for new engines.

## How this project was made

Transparency, because it is the honest current standard: **this project was developed with AI assistance**, under the maintainer's direction, review, and testing. Code, tests, and documentation were written in that process; product decisions, real-game proofs, and the final word are human. Bundled third-party tools keep their licenses and authors (below) — in particular, UE4TextExtractor's **NON-AI** restriction is respected: it is used to extract text for localization, never to train models, and nothing extracted with it feeds a training dataset.

## Third-party tools and licenses

Full details in [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md). Summary:

**Bundled with the app** (redistributed unmodified, license text included in `src/tools/<tool>/`):

| Tool | Purpose | License |
|---|---|---|
| [retoc](https://github.com/trumank/retoc) v0.1.5 | Converts IoStore containers (`.utoc`/`.ucas`) to legacy `.pak` | MIT |
| [repak](https://github.com/trumank/repak) v0.2.3 | Packs/unpacks Unreal `.pak` | MIT + Apache-2.0 |
| [UEExtractor](https://github.com/SolicenTEAM/UEExtractor) v1.0.8.8 | Extracts text from `.locres`, DataTables, StringTables | MIT |
| [UE4TextExtractor](https://github.com/VD42/UE4TextExtractor) 0.25 | Extracts localizable text (FText) from `.uasset`/`.uexp`/`.umap` | **MIT NON-AI** — must not be used to train/improve AI models or included in a training dataset; extracting text to localize is not model training |

**External, link-only/guided — never bundled, never auto-downloaded by the app:**

| Tool | Family | License |
|---|---|---|
| [FModel](https://github.com/4sval/FModel) | Unreal | GPL-3.0 |
| [UnrealReZen](https://github.com/Nuked88/UnrealReZen) | Unreal | GPL-3.0 |
| [AssetRipper](https://github.com/AssetRipper/AssetRipper) | Unity | GPL-3.0 |
| [unrpa](https://github.com/Lattyware/unrpa) | Ren'Py | GPL-3.0 |
| [unrpyc](https://github.com/CensoredUsername/unrpyc) | Ren'Py | not declared in its repository |
| [IoStorePackager](https://github.com/Narknon/IOStorePackager) | Unreal | not declared in its repository |

**External, permissively licensed** (the app may download from the official release, only when you click): [AssetStudio](https://github.com/Perfare/AssetStudio) (MIT), [UnityPy](https://github.com/K0lb3/UnityPy) (MIT), [UABEA](https://github.com/nesrak1/UABEA) (MIT), [GDRE Tools](https://github.com/GDRETools/gdsdecomp) (MIT), [UnRen](https://github.com/mrunkel/unren) (MIT).

Build dependencies: Electron (MIT), electron-packager/electron-builder and NSIS for the installer; Pixelify Sans font (OFL) in the UI. No GPL code is part of this app.

## Something didn't work?

| Symptom | Likely cause / what to do |
|---|---|
| Windows blocked the installer ("protected your PC") | Unsigned SmartScreen warning. Verify the SHA-256 against the release and use "More info → Run anyway". Do not disable Defender. |
| Detected engine is wrong, or "not sure" | Detection is evidence-based and declares confidence. Check the evidence in the report, use "Não é isso" (that's not it) if offered, and open an issue with the report (no game files) — new engines come through the request form. |
| Report says "languages: none" in a game that has languages | Languages may be embedded in a container with no readable index — the report declares that when it is the case. Extract the text and check the CSV; if still wrong, issue with the report. |
| `.locres` extraction asks for .NET or a `.usmap` | Install .NET 10 from the official link the app shows. The `.usmap` is game-specific and comes from the game's community (Nexus Mods/modding forums) — the app does not provide it. |
| Dialogue CSV came back nearly empty | Dialogue may be stored as plain text in the `.uasset`: run the deep scan, then "extract dialogue for translation". |
| Encrypted container / asks for an AES key | The Scanner neither provides nor hunts for keys. If the game's community publishes the key for modding and you legitimately hold it, the tools' fields accept it; without it, that game stops here — declared in the report. |
| The translation vanished after a game update | Steam overwrote the files. Run `INSTALAR.bat` again; for CSVs, use Compare versions in the Project tab. |
| Write-back applied 0 lines | That is a warning, not success: current text diverged from the CSV (game updated) or origins don't match. Re-extract and compare before writing back. |
| External tool "not verified" or "missing" | The app does not invent an installed version. Download from the official release (permissive) or the manual link (GPL/unlicensed) and install via the Settings tab. |

Found a bug, or want a new engine/format? Open an issue with the dedicated form (bug or format/engine request). **Never attach game files, CSVs containing game text, keys, or personal data** — the scan report (HTML/JSON/Markdown) already says what is needed without exposing any of that.

## Development

```bash
npm install
npm test          # Node suite, simulated games, no Electron
npm start         # run the app directly (for testing)
npm run pack:win  # package win32-x64 into dist/
```

The installer is built by a dedicated script (`build/build-win.sh`: electron-builder + pt-BR NSIS). Contributions: fork, branch, green `npm test` before the PR, and state which game/version you tested on — the project validates on simulated games first, then on a real game. Do not submit commercial game files, extracted text, keys, or personal data, in commits or issues.

## Credits

- **Tradutor de Jogos project** — Brazilian localization of games without PT-BR, with cultural adaptation. The project's first complete translation: *Harmony: The Fall of Reverie*.
- The authors of the bundled and external tools, named in [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md) — this app only exists because those tools exist.
- Developed with AI assistance under the maintainer's direction and review (see [How this project was made](#how-this-project-was-made)).

## Legal notice

1. A fan project, **free and non-profit**. If anyone charged you for this app, you were scammed.
2. **No affiliation, approval, or endorsement** from the companies behind the games, engines, or stores mentioned (DON'T NOD, Epic Games, Unity Technologies, Valve, Capcom, Square Enix, and others). Names and trademarks belong to their owners.
3. This repository and app **contain no file, text, image, or key from any commercial game**. Everything the Scanner reads or extracts comes from the copy installed on your computer, for your use.
4. Use it only on **games you legally own**, and respect each game's/store's terms of use. What you do with your copy — and what you distribute from it — is your responsibility.
5. Translations made with this tool are derivative works of the games' original text; this project's license (below) covers only the Scanner's code, never any game's text.
6. If you are a rights holder and want something removed or corrected, open an issue — the commitment is to respond and remove whatever is due.
7. Support the games you love by buying official copies.

## License

The Scanner's own code is proposed under **MIT** — *the maintainer's final decision is still pending, including who is named as copyright holder*. Until that is confirmed, treat the `LICENSE` file as a proposal, not a settled grant. Third-party tools keep their own licenses, listed in [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md), regardless of the license chosen for the project's own code.

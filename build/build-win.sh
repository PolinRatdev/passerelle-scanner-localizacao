#!/usr/bin/env bash
# Build Windows v4.1.0 em um comando: electron-builder empacota (dir),
# makensis nativo compila o Setup pt-BR, ZIP portátil da mesma base,
# SHA-256 dos dois, checagens que falham alto (sem GPL, ferramentas
# permissivas presentes, /tmp proibido). Ver pesquisa-instalador §5/§11.10.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="4.1.0"
APPNAME="Passerelle — Scanner de Localização para Tradutores de Jogos"
SETUP="Passerelle-Setup-${VERSION}.exe"
ZIP="Passerelle-v${VERSION}-portatil-win32-x64.zip"
BUILDER="${ELECTRON_BUILDER:-$PWD/node_modules/.bin/electron-builder}"
[ -x "$BUILDER" ] || { echo "ERRO: electron-builder não encontrado em $BUILDER (rode npm install ou defina ELECTRON_BUILDER)"; exit 1; }
command -v makensis >/dev/null || { echo "ERRO: makensis ausente"; exit 1; }
case "$PWD" in /tmp/*) echo "ERRO: build nunca em /tmp (512 MB nesta máquina)"; exit 1;; esac
export TMPDIR="$PWD/dist-tmp"; mkdir -p "$TMPDIR" dist
echo "== testes =="
npm test >/dev/null && echo "npm test verde"
echo "== empacotando (electron-builder, dir) =="
"$BUILDER" --config build/electron-builder.yml --win dir --x64
UNPACKED="dist/win-unpacked"
[ -f "$UNPACKED/$APPNAME.exe" ] || { echo "ERRO: exe principal ausente em $UNPACKED"; exit 1; }
# Checagem anti-GPL + ferramentas permissivas
for t in retoc repak UE4TextExtractor UEExtractor; do
  ls "$UNPACKED/resources/app/tools/$t"/*.exe >/dev/null || { echo "ERRO: ferramenta embutida ausente: $t"; exit 1; }
done
if find "$UNPACKED" -iname '*fmodel*' -o -iname '*unrealrezen*' -o -iname '*unrpa*' | grep -q .; then
  echo "ERRO: binário GPL no payload"; exit 1
fi
echo "payload ok: 4 ferramentas permissivas, nenhum GPL"
echo "== staging ASCII p/ makensis (segfault com nome não-ASCII) =="
# makensis dá segfault varrendo staging dentro do workspace; em ~/.cache funciona.
STAGE="$HOME/.cache/scanner-build/staging"; rm -rf "$HOME/.cache/scanner-build"; mkdir -p "$STAGE"
cp -r "$UNPACKED/." "$STAGE/"
mv "$STAGE/$APPNAME.exe" "$HOME/.cache/scanner-build/Passerelle.exe"
echo "== compilando Setup (NSIS direto, pt-BR) =="
( cd build && makensis -V2 \
  -DPAYLOAD="$STAGE" \
  -DEXEFILE="$HOME/.cache/scanner-build/Passerelle.exe" \
  -DOUTFILE="$OLDPWD/$SETUP" \
  instalador.nsi )
echo "== ZIP portátil da mesma base =="
rm -f "$ZIP"; rm -rf "dist/$APPNAME"
cp -r "$UNPACKED" "dist/$APPNAME"
( cd dist && zip -qr "../$ZIP" "$APPNAME" )
rm -rf "dist/$APPNAME"
echo "== integridade + SHA-256 =="
7z l "$SETUP" >/dev/null && echo "Setup: 7z l ok"
unzip -t "$ZIP" >/dev/null && echo "ZIP: unzip -t ok"
sha256sum "$SETUP" "$ZIP" | tee "$SETUP.sha256" >/dev/null
sha256sum "$ZIP" > "$ZIP.sha256"
ls -l "$SETUP" "$ZIP"
cat "$SETUP.sha256" "$ZIP.sha256"
echo "PRONTO (instalador gerado no Linux NÃO foi executado — teste no Windows é a prova final)"

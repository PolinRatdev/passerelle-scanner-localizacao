; Instalador NSIS direto — Passerelle v4.1.0 (20/12/2026)
; Compilado com makensis nativo no Linux, sem Wine (o NSIS do electron-builder
; exige Wine32; esta VM bloqueia i386 — pesquisa-instalador-2026-12-20.md §5).
; PAYLOAD e OUTFILE vêm por -D do script build-win.sh. Payload em staging ASCII
; (makensis Linux dá segfault varrendo nome não-ASCII); o .exe instalado mantém
; o nome bonito via /oname.
Unicode True
!define APPNAME "Passerelle — Scanner de Localização para Tradutores de Jogos"
!define APPVERSION "4.1.0"
!define PUBLISHER "PolinRatdev"
!ifndef PAYLOAD
  !error "Defina PAYLOAD (staging ASCII do win-unpacked sem o .exe principal)"
!endif
!ifndef EXEFILE
  !error "Defina EXEFILE (caminho ASCII do .exe principal)"
!endif
!ifndef OUTFILE
  !error "Defina OUTFILE"
!endif
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ScannerLocalizacaoTradutorDeJogos"

Name "${APPNAME}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\Passerelle"
InstallDirRegKey HKCU "${UNINSTKEY}" "InstallLocation"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
BrandingText "Passerelle — Scanner de Localização para Tradutores de Jogos v${APPVERSION} (em evolução, ainda não final)"

VIProductVersion "4.1.0.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "FileDescription" "Instalador do ${APPNAME}"
VIAddVersionKey "FileVersion" "${APPVERSION}"
VIAddVersionKey "ProductVersion" "${APPVERSION}"
VIAddVersionKey "CompanyName" "${PUBLISHER}"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 PolinRatdev"
VIAddVersionKey "OriginalFilename" "Passerelle-Setup-${APPVERSION}.exe"

!define MULTIUSER_EXECUTIONLEVEL Highest
!define MULTIUSER_MUI
!define MULTIUSER_INSTALLMODE_COMMANDLINE
!define MULTIUSER_INSTALLMODE_DEFAULT_CURRENTUSER
!define MULTIUSER_INSTALLMODE_INSTDIR "Passerelle"
!define MULTIUSER_INSTALLMODE_INSTDIR_REGISTRY_KEY "${UNINSTKEY}"
!define MULTIUSER_INSTALLMODE_INSTDIR_REGISTRY_VALUENAME "InstallLocation"
!include "MultiUser.nsh"
!include "MUI2.nsh"
!include "LogicLib.nsh"

!define MUI_ICON "icon.ico"
!define MUI_UNICON "icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Bem-vindo ao Passerelle"
!define MUI_WELCOMEPAGE_TEXT "Este assistente instala o Passerelle — Scanner de Localização para Tradutores de Jogos no seu computador. Projeto em evolução: ainda não é uma versão final e pode receber atualizações.$\r$\n$\r$\nVocê vai poder escolher a pasta de instalação. Se não quiser mudar nada, é só clicar em Avançar até o fim (a opção recomendada é instalar só para você, sem senha de administrador).$\r$\n$\r$\nSe o aplicativo estiver aberto, feche-o antes de continuar. Suas configurações e ferramentas baixadas ficam guardadas e não são apagadas ao atualizar."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APPNAME}.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Abrir o Passerelle agora"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MULTIUSER_PAGE_INSTALLMODE
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "PortugueseBR"

Function .onInit
  !insertmacro MULTIUSER_INIT
  ; Upgrade: reaproveita pasta da instalação anterior, se houver.
  ReadRegStr $0 HKCU "${UNINSTKEY}" "InstallLocation"
  ${If} $0 != ""
    StrCpy $INSTDIR $0
  ${EndIf}
FunctionEnd
Function un.onInit
  !insertmacro MULTIUSER_UNINIT
FunctionEnd

Section "Instalar" SecMain
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}/*"
  File "/oname=${APPNAME}.exe" "${EXEFILE}"
  WriteUninstaller "$INSTDIR\Desinstalar.exe"
  CreateShortCut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${APPNAME}.exe" "" "$INSTDIR\icon.ico" 0
  CreateDirectory "$SMPROGRAMS\${APPNAME}"
  CreateShortCut "$SMPROGRAMS\${APPNAME}\${APPNAME}.lnk" "$INSTDIR\${APPNAME}.exe" "" "$INSTDIR\icon.ico" 0
  CreateShortCut "$SMPROGRAMS\${APPNAME}\Desinstalar.lnk" "$INSTDIR\Desinstalar.exe" "" "$INSTDIR\icon.ico" 0
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayVersion" "${APPVERSION}"
  WriteRegStr SHCTX "${UNINSTKEY}" "Publisher" "${PUBLISHER}"
  WriteRegStr SHCTX "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr SHCTX "${UNINSTKEY}" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr SHCTX "${UNINSTKEY}" "UninstallString" '"$INSTDIR\Desinstalar.exe"'
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD SHCTX "${UNINSTKEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\${APPNAME}.lnk"
  RMDir /r "$SMPROGRAMS\${APPNAME}"
  RMDir /r "$INSTDIR"
  DeleteRegKey SHCTX "${UNINSTKEY}"
  ; Dados do usuário em %APPDATA% NÃO são apagados (configurações, manifestos,
  ; extrações e ferramentas baixadas sobrevivem à desinstalação).
SectionEnd

; Lumen branding for the electron-builder assisted NSIS installer.
; electron-builder includes this before Modern UI, so these defines replace its
; defaults. Artwork is rendered by desktop/scripts/render-installer-art.mjs.
!include LogicLib.nsh

!define LUMEN_ART_DIR "${__FILEDIR__}\win"

; Crisp text on scaled displays: without this Windows stretches the whole
; window bitmap at 125-200%. The artwork below is chosen to match the scale.
ManifestDPIAware true
SetFont "Segoe UI" 9

; Lumen charcoal for the header band and the welcome/finish pages.
!define MUI_BGCOLOR "111214"
!define MUI_TEXTCOLOR "F4F4F5"
; Themed checkboxes ignore text colors, which would draw black text on the
; dark finish page; classic controls honor them.
!define MUI_FORCECLASSICCONTROLS

!ifndef BUILD_UNINSTALLER
  !define MUI_WELCOMEPAGE_TITLE "Welcome to Lumen"
  !define MUI_WELCOMEPAGE_TEXT "Lumen brings your songs, scripture, media and live production together in one place.$\r$\n$\r$\nThis will install Lumen ${VERSION} on this computer. If Lumen is already installed, your notes, media and station data are kept.$\r$\n$\r$\nClick Next to continue."
  !define MUI_FINISHPAGE_TITLE "Lumen is ready"
  !define MUI_FINISHPAGE_TEXT "Lumen ${VERSION} has been installed on this computer.$\r$\n$\r$\nClick Finish to close this window."
  !define MUI_FINISHPAGE_RUN_TEXT "Open Lumen now"
  !define MUI_CUSTOMFUNCTION_GUIINIT lumenGuiInit
!else
  !define MUI_CUSTOMFUNCTION_UNGUIINIT un.lumenGuiInit
!endif

!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !insertmacro MUI_PAGE_WELCOME
!macroend

; Modern UI has already extracted the 100% artwork; replace it with the
; version drawn for this display's scale before any page is shown.
!macro LUMEN_ART SCALE
  File "/oname=$PLUGINSDIR\modern-wizard.bmp" "${LUMEN_ART_DIR}\sidebar-${SCALE}.bmp"
  File "/oname=$PLUGINSDIR\modern-header.bmp" "${LUMEN_ART_DIR}\header-${SCALE}.bmp"
  SetBrandingImage /IMGID=1046 /RESIZETOFIT "$PLUGINSDIR\modern-header.bmp"
!macroend

!macro LUMEN_GUI_INIT PREFIX
  Function ${PREFIX}lumenGuiInit
    Push $0
    Push $1
    InitPluginsDir
    System::Call 'user32::GetDC(p 0) p.r1'
    System::Call 'gdi32::GetDeviceCaps(p r1, i 88) i.r0' ; LOGPIXELSX
    System::Call 'user32::ReleaseDC(p 0, p r1)'
    ${If} $0 >= 192
      !insertmacro LUMEN_ART 200
    ${ElseIf} $0 >= 144
      !insertmacro LUMEN_ART 150
    ${ElseIf} $0 >= 120
      !insertmacro LUMEN_ART 125
    ${EndIf}
    Pop $1
    Pop $0
  FunctionEnd
!macroend

; electron-builder inserts customHeader after Modern UI has chosen its header
; dialog, which SetBrandingImage needs at compile time.
!macro customHeader
  !ifndef BUILD_UNINSTALLER
    !insertmacro LUMEN_GUI_INIT ""
  !else
    !insertmacro LUMEN_GUI_INIT "un."
  !endif
!macroend

; The production engine's Chrome runs its pages in Windows app containers, which
; may only open files that allow it. Installations inside a user's own folder do
; not by default. Read access only; without it Lumen runs Chrome unsandboxed.
!macro customInstall
  nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$INSTDIR\resources\chromium" /grant "*S-1-15-2-1:(OI)(CI)(RX)" "*S-1-15-2-2:(OI)(CI)(RX)" /Q'
  Pop $0
!macroend

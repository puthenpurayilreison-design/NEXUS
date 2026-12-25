; NEXUS Setup 1.0.0.76
; NOTE (r30): the original ad-hoc .nsi used for <=.29 lived in /var/tmp and was
; lost across sandbox cycles ("scripts in /var/tmp are lost" lesson). This file
; is the PERSISTENT, reconstructed installer script. Faithful to the .29
; deliverable: same product metadata family, same payload layout (NEXUS.exe +
; icon + README + LICENSE), same OutFile naming; now stored in-repo so future
; bumps only sed APP_VERSION/VIProductVersion/FileDescription.
; BUILD (from NEXUS/scripts, NSISDIR = toolchain root):
;   NSISDIR=/path/to/nsis makensis nexus_setup.nsi

!define APP_NAME "NEXUS"
!define APP_VERSION "1.0.0.76"
!define APP_PUBLISHER "NEXUS Engineering"
!define APP_DESC "NEXUS - Ultimate PC Toolbox Final-r37"

!if 0
; requires MUI2.nsh from NSISDIR (toolchain sysroot)
!endif

Name "${APP_NAME} ${APP_VERSION}"
OutFile "..\installers\NEXUS-Setup-${APP_VERSION}.exe"
InstallDir "$PROGRAMFILES64\NEXUS"
InstallDirRegKey HKLM "Software\NEXUS" "InstallDir"
RequestExecutionLevel admin
SetCompressor /SOLID lzma

VIProductVersion 1.0.0.76
VIAddVersionKey "ProductName" "${APP_NAME} - Ultimate PC Toolbox"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "FileDescription" "${APP_DESC}"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "1.0.0"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 NEXUS Engineering (MIT)"

!include "MUI2.nsh"

!define MUI_ICON "..\pack\NEXUS-Portable\icon.ico"
!define MUI_UNICON "..\pack\NEXUS-Portable\icon.ico"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Section "NEXUS" SecNexus
  SetOutPath "$INSTDIR"
  File "..\pack\NEXUS-Portable\NEXUS.exe"
  File "..\pack\NEXUS-Portable\icon.ico"
  File "..\pack\NEXUS-Portable\README-FIRST-RUN.txt"
  File "..\pack\NEXUS-Portable\LICENSE.txt"

  ; Start Menu shortcut
  CreateDirectory "$SMPROGRAMS\NEXUS"
  CreateShortCut "$SMPROGRAMS\NEXUS\NEXUS.lnk" "$INSTDIR\NEXUS.exe" "" "$INSTDIR\NEXUS.exe" 0
  CreateShortCut "$SMPROGRAMS\NEXUS\Uninstall NEXUS.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\Uninstall.exe" 0

  ; Desktop shortcut
  CreateShortCut "$DESKTOP\NEXUS.lnk" "$INSTDIR\NEXUS.exe" "" "$INSTDIR\NEXUS.exe" 0

  ; Registry keys
  WriteRegStr HKLM "Software\NEXUS" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "Software\NEXUS" "Version" "${APP_VERSION}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NEXUS" "DisplayName" "${APP_NAME} ${APP_VERSION}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NEXUS" "UninstallString" "$INSTDIR\Uninstall.exe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NEXUS" "DisplayIcon" "$INSTDIR\NEXUS.exe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NEXUS" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NEXUS" "DisplayVersion" "${APP_VERSION}"

  WriteUninstaller "$INSTDIR\Uninstall.exe"
SectionEnd

Section "Uninstall"
  Delete "$INSTDIR\NEXUS.exe"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\README-FIRST-RUN.txt"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  Delete "$SMPROGRAMS\NEXUS\NEXUS.lnk"
  Delete "$SMPROGRAMS\NEXUS\Uninstall NEXUS.lnk"
  RMDir "$SMPROGRAMS\NEXUS"
  Delete "$DESKTOP\NEXUS.lnk"
  ; "Send to > NEXUS", which NEXUS puts there itself (Settings > App)
  Delete "$SENDTO\NEXUS.lnk"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NEXUS"
  DeleteRegKey HKLM "Software\NEXUS"
SectionEnd

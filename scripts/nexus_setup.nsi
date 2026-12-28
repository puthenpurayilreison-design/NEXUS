; NEXUS Setup 1.0.0.81
; The Windows installer. `release.yml` makes ..\pack\NEXUS-Portable first (NEXUS.exe, icon, README, licence) and then runs
; makensis on this file; `./nexus bump` writes the version here.

!define APP_NAME "NEXUS"
!define APP_VERSION "1.0.0.81"
!define APP_PUBLISHER "NEXUS Engineering"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "..\installers\NEXUS-Setup-${APP_VERSION}.exe"
InstallDir "$PROGRAMFILES64\NEXUS"
InstallDirRegKey HKLM "Software\NEXUS" "InstallDir"
RequestExecutionLevel admin
SetCompressor /SOLID lzma

VIProductVersion 1.0.0.81
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "FileDescription" "${APP_NAME} Setup"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 NEXUS Engineering (MIT)"

!include "MUI2.nsh"
!include "LogicLib.nsh"

!define MUI_ICON "..\pack\NEXUS-Portable\icon.ico"
!define MUI_UNICON "..\pack\NEXUS-Portable\icon.ico"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

; NEXUS can be open, also as nothing but the icon beside the clock. Windows does not let go of the file of a program that runs:
; the setup stopped at "Error opening file for writing", and the uninstaller left it there. So NEXUS is asked to close, as "Quit
; NEXUS" does (WM_APP_QUIT in win32_webview.rs), and gets twenty seconds: a film it is recording is put together first.
!macro CloseNexus
  FindWindow $0 "NEXUS_NATIVE_DESKTOP_WINDOW_CLASS"
  ${If} $0 <> 0
    DetailPrint "Closing NEXUS..."
    SendMessage $0 0x800C 0 0 /TIMEOUT=5000
  ${EndIf}
  StrCpy $1 0
  ${Do}
    ${IfNot} ${FileExists} "$INSTDIR\NEXUS.exe"
      ${ExitDo}
    ${EndIf}
    ClearErrors
    FileOpen $2 "$INSTDIR\NEXUS.exe" a
    ${IfNot} ${Errors}
      FileClose $2
      ${ExitDo}
    ${EndIf}
    ${If} $1 >= 80
      ; It does not answer any more.
      nsExec::Exec `powershell -NoProfile -Command "Get-Process NEXUS -ErrorAction SilentlyContinue | Where-Object { $$_.Path -eq '$INSTDIR\NEXUS.exe' } | Stop-Process -Force"`
      Pop $2
      Sleep 500
      ${ExitDo}
    ${EndIf}
    IntOp $1 $1 + 1
    Sleep 250
  ${Loop}
  ClearErrors
!macroend

Section "NEXUS" SecNexus
  !insertmacro CloseNexus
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
  !insertmacro CloseNexus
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
  ; What NEXUS puts there itself: "Send to > NEXUS", and its start together with Windows (Settings > App)
  Delete "$SENDTO\NEXUS.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "NEXUS"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NEXUS"
  DeleteRegKey HKLM "Software\NEXUS"
SectionEnd

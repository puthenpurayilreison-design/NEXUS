; NEXUS Setup 1.0.0.82
; The Windows installer. `release.yml` makes ..\pack\NEXUS-Portable first (NEXUS.exe, icon, README, licence) and then runs
; makensis on this file; `./nexus bump` writes the version here.

!define APP_NAME "NEXUS"
!define APP_VERSION "1.0.0.82"
!define APP_PUBLISHER "NEXUS Engineering"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "..\installers\NEXUS-Setup-${APP_VERSION}.exe"
InstallDir "$PROGRAMFILES64\NEXUS"
InstallDirRegKey HKLM "Software\NEXUS" "InstallDir"
RequestExecutionLevel admin
SetCompressor /SOLID lzma

VIProductVersion 1.0.0.82
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "FileDescription" "${APP_NAME} Setup"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 NEXUS Engineering (MIT)"

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

; Sharp on a screen that Windows enlarges, as most laptops do: without this line the whole Setup is a small window, stretched.
ManifestDPIAware true
SetFont "Segoe UI" 9
BrandingText "NEXUS ${APP_VERSION}"

!define MUI_ICON "..\pack\NEXUS-Portable\icon.ico"
!define MUI_UNICON "..\pack\NEXUS-Portable\icon.ico"

; The side of the first and of the last page, drawn by scripts/setup_pictures.mjs: the picture for the scale of this screen, never
; stretched. It is larger than its room, and the room shows the middle of it.
!define MUI_WELCOMEFINISHPAGE_BITMAP "..\application\assets\setup\side-100.bmp"
!define MUI_CUSTOMFUNCTION_GUIINIT SideOfThisScreen
!macro Side image
  ${NSD_AddStyle} ${image} ${SS_CENTERIMAGE}
  ${NSD_SetImage} ${image} "$PLUGINSDIR\modern-wizard.bmp" $0
!macroend

!define MUI_WELCOMEPAGE_TITLE "NEXUS ${APP_VERSION}"
!define MUI_WELCOMEPAGE_TEXT "Your tools in one app, and your files stay on this computer.$\r$\n$\r$\nIf NEXUS is open, Setup closes it and puts this version in its place. Your settings and everything you keep in NEXUS stay as they are.$\r$\n$\r$\n$_CLICK"
!define MUI_PAGE_CUSTOMFUNCTION_SHOW FirstPage
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "NEXUS ${APP_VERSION} is ready"
!define MUI_FINISHPAGE_TEXT "It is on the desktop and in the Start menu.$\r$\n$\r$\nClick Finish to close this window."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW LastPage
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Function SideOfThisScreen
  System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i .r0'
  ${If} $0 >= 168
    File "/oname=$PLUGINSDIR\modern-wizard.bmp" "..\application\assets\setup\side-200.bmp"
  ${ElseIf} $0 >= 138
    File "/oname=$PLUGINSDIR\modern-wizard.bmp" "..\application\assets\setup\side-150.bmp"
  ${ElseIf} $0 >= 108
    File "/oname=$PLUGINSDIR\modern-wizard.bmp" "..\application\assets\setup\side-125.bmp"
  ${EndIf}
FunctionEnd
Function FirstPage
  !insertmacro Side $mui.WelcomePage.Image
FunctionEnd
Function LastPage
  !insertmacro Side $mui.FinishPage.Image
FunctionEnd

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
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NEXUS" "NoModify" 1
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NEXUS" "NoRepair" 1

  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ; How large it is, for the list of the apps in Settings.
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\NEXUS" "EstimatedSize" $0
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

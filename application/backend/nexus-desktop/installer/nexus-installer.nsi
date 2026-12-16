; ============================================================================
; NEXUS — Ultimate PC Toolbox (Windows 11 / 10 x64 NSIS Installer)
; Built with NSIS 3.11 Modern UI 2 (MUI2)
; ============================================================================

Unicode True
!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

!define APP_NAME "NEXUS"
!define APP_FULL_NAME "NEXUS — Ultimate PC Toolbox"
!define APP_VERSION "1.0.0.29"
!define APP_PUBLISHER "NEXUS Engineering"
!define APP_EXE "NEXUS.exe"
!define UNINSTALL_REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\NEXUS"
!define WEBVIEW2_CLIENT_GUID "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

Name "${APP_FULL_NAME} v${APP_VERSION}"
OutFile "${OUT_EXE}"
InstallDir "$LOCALAPPDATA\Programs\NEXUS"
InstallDirRegKey HKCU "Software\NEXUS" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma

; Version Information Resource embedded in Setup .exe
VIProductVersion "1.0.0.29"
VIAddVersionKey "ProductName" "${APP_FULL_NAME}"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "FileDescription" "${APP_FULL_NAME} Windows x64 Setup (Final-r29)"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "ProductVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 ${APP_PUBLISHER}. MIT License."

; Modern UI 2 Branding
!define MUI_ABORTWARNING
!define MUI_ICON "${ASSETS_DIR}/icon.ico"
!define MUI_UNICON "${ASSETS_DIR}/icon.ico"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "${ASSETS_DIR}/nsis-header.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${ASSETS_DIR}/nsis-sidebar.bmp"
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch NEXUS — Ultimate PC Toolbox"

; Installer Pages
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${LICENSE_FILE}"
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

; Uninstaller Pages
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Section "NEXUS Core Application (Required)" SecCore
  SectionIn RO
  SetOutPath "$INSTDIR"

  ; Check Microsoft Edge WebView2 Runtime (preinstalled on Windows 11 & modern Windows 10)
  ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_CLIENT_GUID}" "pv"
  ${If} $0 == ""
    ReadRegStr $0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_CLIENT_GUID}" "pv"
  ${EndIf}
  ${If} $0 == ""
    ReadRegStr $0 HKCU "Software\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_CLIENT_GUID}" "pv"
  ${EndIf}
  ${If} $0 == ""
    DetailPrint "Microsoft Edge WebView2 Runtime not detected. Launching official WebView2 bootstrapper check..."
    nsExec::ExecToLog 'powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $$p = Join-Path $$env:TEMP \"MicrosoftEdgeWebview2Setup.exe\"; Invoke-WebRequest -Uri \"https://go.microsoft.com/fwlink/p/?LinkId=2124703\" -OutFile $$p -UseBasicParsing; Start-Process -FilePath $$p -ArgumentList \"/silent /install\" -Wait } catch { }"'
  ${Else}
    DetailPrint "Detected Microsoft Edge WebView2 Runtime v$0"
  ${EndIf}

  ; Stop any running NEXUS instance and purge stale HTTP/JS cache (preserving SQLite Vault & Settings)
  nsExec::ExecToLog 'taskkill /F /T /IM "${APP_EXE}"'
  Sleep 500
  RMDir /r "$LOCALAPPDATA\NEXUS\AppWindowProfile"
  RMDir /r "$LOCALAPPDATA\NEXUS\WebView2Profile\EBWebView\Default\Cache"
  RMDir /r "$LOCALAPPDATA\NEXUS\WebView2Profile\EBWebView\Default\Code Cache"
  RMDir /r "$LOCALAPPDATA\NEXUS\WebView2Profile\EBWebView\Default\GPUCache"
  RMDir /r "$LOCALAPPDATA\NEXUS\WebView2Profile\EBWebView\Default\Service Worker"

  ; Install Main Native Executable & Assets
  File "/oname=${APP_EXE}" "${BIN_EXE}"
  File "${LICENSE_FILE}"
  File "${FIRST_RUN_README}"
  File "${ASSETS_DIR}/icon.ico"

  ; Create bin subfolder for optional companion CLI tools (ffmpeg.exe, ffprobe.exe, yt-dlp.exe)
  CreateDirectory "$INSTDIR\bin"
  FileOpen $4 "$INSTDIR\bin\README-TOOLS.txt" w
  FileWrite $4 "Place optional ffmpeg.exe, ffprobe.exe, and yt-dlp.exe binaries in this folder (or on system PATH) to enable hardware/codec transcoding and extended social video extraction.$\r$\n"
  FileClose $4

  ; Persist install directory & Uninstall metadata
  WriteRegStr HKCU "Software\NEXUS" "InstallDir" "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; Start Menu & Desktop Shortcuts
  CreateDirectory "$SMPROGRAMS\NEXUS"
  CreateShortcut "$SMPROGRAMS\NEXUS\NEXUS.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0
  CreateShortcut "$SMPROGRAMS\NEXUS\Uninstall NEXUS.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\icon.ico" 0
  CreateShortcut "$DESKTOP\NEXUS.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\icon.ico" 0

  ; Windows Installed Apps Registry Metadata
  ${GetSize} "$INSTDIR" "/S=0K" $1 $2 $3
  IntFmt $1 "0x%08X" $1
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayName" "${APP_FULL_NAME}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "EstimatedSize" "$1"
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  ; Stop running NEXUS process before removing binaries
  nsExec::ExecToLog 'taskkill /F /IM "${APP_EXE}"'

  ; Remove application binaries (user Vault & Downloads in %LOCALAPPDATA%\NEXUS are preserved safely by default)
  Delete "$INSTDIR\${APP_EXE}"
  Delete "$INSTDIR\LICENSE.txt"
  Delete "$INSTDIR\README-FIRST-RUN.txt"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\bin\README-TOOLS.txt"
  RMDir "$INSTDIR\bin"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"

  ; Remove Shortcuts & Registry Keys (including sign-in autostart if enabled)
  Delete "$SMPROGRAMS\NEXUS\NEXUS.lnk"
  Delete "$SMPROGRAMS\NEXUS\Uninstall NEXUS.lnk"
  RMDir "$SMPROGRAMS\NEXUS"
  Delete "$DESKTOP\NEXUS.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "NEXUS"
  DeleteRegKey HKCU "${UNINSTALL_REG_KEY}"
  DeleteRegKey HKCU "Software\NEXUS"
SectionEnd

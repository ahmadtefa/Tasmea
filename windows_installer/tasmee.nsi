Unicode true
!include "MUI2.nsh"

Name "تسميع"
OutFile "tasmee-setup.exe"
InstallDir "$LOCALAPPDATA\Tasmee"
RequestExecutionLevel user
SetCompressor lzma
Icon "tasmee.ico"
UninstallIcon "tasmee.ico"
BrandingText "تسميع - مراجعة الحفظ"

!define MUI_ICON "tasmee.ico"
!define MUI_UNICON "tasmee.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$WINDIR\System32\wscript.exe"
!define MUI_FINISHPAGE_RUN_PARAMETERS '"$INSTDIR\tasmee.vbs"'
!define MUI_FINISHPAGE_RUN_TEXT "Open Tasmee now"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Arabic"
!insertmacro MUI_LANGUAGE "English"

Section "Install"
  SetOutPath "$INSTDIR"
  File "tasmee.vbs"
  File "tasmee.ico"
  WriteUninstaller "$INSTDIR\uninstall.exe"
  CreateShortcut "$DESKTOP\تسميع.lnk" "$WINDIR\System32\wscript.exe" '"$INSTDIR\tasmee.vbs"' "$INSTDIR\tasmee.ico"
  CreateDirectory "$SMPROGRAMS\تسميع"
  CreateShortcut "$SMPROGRAMS\تسميع\تسميع.lnk" "$WINDIR\System32\wscript.exe" '"$INSTDIR\tasmee.vbs"' "$INSTDIR\tasmee.ico"
  CreateShortcut "$SMPROGRAMS\تسميع\إلغاء التثبيت.lnk" "$INSTDIR\uninstall.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tasmee" "DisplayName" "تسميع"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tasmee" "UninstallString" '"$INSTDIR\uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tasmee" "DisplayIcon" "$INSTDIR\tasmee.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tasmee" "Publisher" "Khaled"
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\تسميع.lnk"
  Delete "$SMPROGRAMS\تسميع\تسميع.lnk"
  Delete "$SMPROGRAMS\تسميع\إلغاء التثبيت.lnk"
  RMDir "$SMPROGRAMS\تسميع"
  Delete "$INSTDIR\tasmee.vbs"
  Delete "$INSTDIR\tasmee.ico"
  Delete "$INSTDIR\uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Tasmee"
SectionEnd

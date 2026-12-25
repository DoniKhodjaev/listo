; Оттиск появляется в меню «Открыть с помощью» и в настройках приложений по умолчанию.
; Сам он чужую программу для PDF не подменяет: её выбирает человек.
!macro customInstall
  ${If} $LANGUAGE == 1049
    StrCpy $R0 "Документ PDF"
    StrCpy $R1 "Работа с PDF: правка, печати и подписи, распознавание, преобразование форматов"
  ${Else}
    StrCpy $R0 "PDF document"
    StrCpy $R1 "Work with PDF: editing, stamps and signatures, text recognition, conversion"
  ${EndIf}
  WriteRegStr SHELL_CONTEXT "Software\Classes\Ottisk.Document" "" "$R0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Ottisk.Document\Application" "ApplicationName" "Ottisk"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Ottisk.Document\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Ottisk.Document\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "Ottisk.Document" ""
  WriteRegStr SHELL_CONTEXT "Software\Ottisk\Capabilities" "ApplicationName" "Ottisk"
  WriteRegStr SHELL_CONTEXT "Software\Ottisk\Capabilities" "ApplicationDescription" "$R1"
  WriteRegStr SHELL_CONTEXT "Software\Ottisk\Capabilities\FileAssociations" ".pdf" "Ottisk.Document"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "Ottisk" "Software\Ottisk\Capabilities"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Ottisk.Document"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "Ottisk.Document"
  DeleteRegKey SHELL_CONTEXT "Software\Ottisk"
  DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "Ottisk"
  ; Действия в меню Проводника, если их включали в настройках: desktop/explorer.mjs
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\Ottisk"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\image\shell\Ottisk"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.doc\shell\Ottisk"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.docx\shell\Ottisk"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.xls\shell\Ottisk"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.xlsx\shell\Ottisk"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.ppt\shell\Ottisk"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.pptx\shell\Ottisk"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.odt\shell\Ottisk"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.ods\shell\Ottisk"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.odp\shell\Ottisk"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.rtf\shell\Ottisk"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

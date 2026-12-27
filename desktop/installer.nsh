; Окно установки и удаления рисует отдельная программа: desktop/installer. Она спрашивает всё, что нужно,
; и запускает этот же установщик молча, с ключом /S. Файлы, ярлыки и реестр остаются здесь.
; Если окно не собрали или оно не открылось, человек увидит обычный мастер.
!if /FileExists "${BUILD_RESOURCES_DIR}\installer\bin\ListoSetup.exe"
  !define WINDOW "${BUILD_RESOURCES_DIR}\installer\bin\ListoSetup.exe"
!endif

; Иначе на медленном диске перед окном появлялась бы старая табличка с проверкой файла.
; Цел ли архив с программой, проверяет само окно, а без окна это видно по размеру: customInstall
CRCCheck off

; После распаковки electron-builder копирует установщик в папку своего обновления. Listo обновляется иначе, desktop/update.mjs,
; поэтому эти 200 МБ лишние. В имени файла не бывает черты, и копирование сразу прекращается
!undef APP_INSTALLER_STORE_FILE
!define APP_INSTALLER_STORE_FILE "|"

!include "getProcessInfo.nsh"
Var pid

!ifndef BUILD_UNINSTALLER
  ; Язык, выбранный в окне, и стояла ли раньше программа под именем Ottisk
  Var picked
  Var former
!endif

!macro preInit
  !ifndef BUILD_UNINSTALLER
    !ifdef WINDOW
      ${IfNot} ${Silent}
        InitPluginsDir
        File "/oname=$PLUGINSDIR\ListoSetup.exe" "${WINDOW}"
        SetOutPath $TEMP
        System::Call 'user32::AllowSetForegroundWindow(i -1)'
        ; Обновление начали в самой программе (desktop/update.mjs): окно ни о чём не спрашивает и потом открывает её снова
        StrCpy $1 ""
        ${StdUtils.TestParameter} $0 "update"
        ${If} $0 == "true"
          StrCpy $1 "--update"
        ${EndIf}
        ExecWait '"$PLUGINSDIR\ListoSetup.exe" install --setup "$EXEPATH" --guid "${APP_GUID}" --name "${PRODUCT_FILENAME}" --version "${VERSION}" --size ${APP_64_UNPACKED_SIZE} --hash "${APP_64_HASH}" --site "${UNINSTALL_URL_HELP}" --folder "$INSTDIR" $1' $0
        ${If} $0 == 0
          !insertmacro quitSuccess
        ${EndIf}
      ${EndIf}
    !endif
  !endif
!macroend

; Открытую программу закрывает окно, и только с разрешения человека. Здесь её ищут мастер и установка без окна.
; Удалению прежней версии при обновлении искать уже нечего, а поиск через PowerShell занимает несколько секунд
!macro customCheckAppRunning
  ${StdUtils.TestParameter} $R8 "asked"
  !ifdef BUILD_UNINSTALLER
    ${If} ${isUpdated}
      StrCpy $R8 "true"
    ${EndIf}
  !endif
  ${If} $R8 != "true"
    !insertmacro IS_POWERSHELL_AVAILABLE
    !insertmacro _CHECK_APP_RUNNING
  ${EndIf}
!macroend

; Прежняя версия не убралась, например, её файл держит другая программа. Она при этом остаётся целой.
; Мастер скажет об этом сам, а окно узнает по коду 4
!macro customUnInstallCheck
  ${IfNot} ${Errors}
  ${AndIf} $R0 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0" /SD IDOK
    SetErrorLevel 4
    Quit
  ${EndIf}
!macroend

!macro customUnInstallCheckCurrentUser
  !insertmacro customUnInstallCheck
!macroend

!macro customInit
  ; Папку с прежним именем не занимаем: Listo встанет рядом, а старую уберёт её же программа удаления
  ReadRegStr $R9 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" ShortcutName
  ${If} $R9 == ""
    ReadRegStr $R9 HKCU "${INSTALL_REGISTRY_KEY}" ShortcutName
  ${EndIf}
  ${If} $R9 == "Ottisk"
    StrCpy $former 1
  ${EndIf}
  ${GetFileName} $INSTDIR $R9
  ${If} $R9 == "Ottisk"
    ${GetParent} $INSTDIR $R9
    StrCpy $INSTDIR "$R9\${APP_FILENAME}"
  ${EndIf}

  ; Выбранный язык достаётся и программе: desktop/main.mjs. При обновлении без окна остаётся прежний
  ${StdUtils.GetParameter} $picked "lang" ""
  ${If} $picked == ""
    ReadRegStr $R9 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} ${FileExists} "$R9\resources\lang"
      FileOpen $R8 "$R9\resources\lang" r
      FileRead $R8 $picked
      FileClose $R8
    ${EndIf}
  ${EndIf}
!macroend

!macro customInstall
  ; Если файл установщика испорчен, распаковщик молча пропускает то, что не прочёл
  ${GetSize} "$INSTDIR" "/S=0K" $R0 $R1 $R2
  ${If} $R0 < ${APP_64_UNPACKED_SIZE}
    SetErrorLevel 3
    Quit
  ${EndIf}

  ; Listo появляется в меню «Открыть с помощью» и в настройках приложений по умолчанию.
  ; Сам он чужую программу для PDF не подменяет: её выбирает человек.
  ; Говорит он там на том языке, что выбрали в окне, а без выбора на языке Windows: мастер называет его числом
  StrCpy $R2 $picked
  ${If} $R2 == ""
    ${Select} $LANGUAGE
      ${Case} 1049
        StrCpy $R2 "ru"
      ${Case} 1031
        StrCpy $R2 "de"
      ${Case2} 1034 3082
        StrCpy $R2 "es"
      ${Case} 1036
        StrCpy $R2 "fr"
      ${Case} 1046
        StrCpy $R2 "pt"
    ${EndSelect}
  ${EndIf}
  ${Select} $R2
    ${Case} "ru"
      StrCpy $R0 "Документ PDF"
      StrCpy $R1 "Просмотр и правка PDF, печати и подписи, распознавание, преобразование форматов"
    ${Case} "de"
      StrCpy $R0 "PDF-Dokument"
      StrCpy $R1 "PDF ansehen und bearbeiten, Stempel und Unterschriften, Texterkennung, Umwandlung in andere Formate"
    ${Case} "es"
      StrCpy $R0 "Documento PDF"
      StrCpy $R1 "Ver y editar PDF, sellos y firmas, reconocimiento de texto, conversión de formatos"
    ${Case} "fr"
      StrCpy $R0 "Document PDF"
      StrCpy $R1 "Affichage et modification de PDF, tampons et signatures, reconnaissance de texte, conversion de formats"
    ${Case} "pt"
      StrCpy $R0 "Documento PDF"
      StrCpy $R1 "Ver e editar PDF, carimbos e assinaturas, reconhecimento de texto, conversão de formatos"
    ${CaseElse}
      StrCpy $R0 "PDF document"
      StrCpy $R1 "View and edit PDF, add stamps and signatures, recognise text, convert formats"
  ${EndSelect}
  WriteRegStr SHELL_CONTEXT "Software\Classes\Listo.Document" "" "$R0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Listo.Document\Application" "ApplicationName" "Listo"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Listo.Document\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\Listo.Document\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "Listo.Document" ""
  WriteRegStr SHELL_CONTEXT "Software\Listo\Capabilities" "ApplicationName" "Listo"
  WriteRegStr SHELL_CONTEXT "Software\Listo\Capabilities" "ApplicationDescription" "$R1"
  WriteRegStr SHELL_CONTEXT "Software\Listo\Capabilities\FileAssociations" ".pdf" "Listo.Document"
  WriteRegStr SHELL_CONTEXT "Software\RegisteredApplications" "Listo" "Software\Listo\Capabilities"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'

  ; Те же языки знают desktop/words.mjs и окно
  ${If} $picked == "en"
  ${OrIf} $picked == "de"
  ${OrIf} $picked == "es"
  ${OrIf} $picked == "fr"
  ${OrIf} $picked == "pt"
  ${OrIf} $picked == "ru"
    FileOpen $R8 "$INSTDIR\resources\lang" w
    FileWrite $R8 "$picked"
    FileClose $R8
  ${EndIf}

  ; От Ottisk такая копия осталась
  ${If} $former == 1
    SetShellVarContext current
    Delete "$LOCALAPPDATA\ottisk-updater\installer.exe"
    RMDir "$LOCALAPPDATA\ottisk-updater"
    ${If} $installMode == "all"
      SetShellVarContext all
    ${EndIf}
  ${EndIf}
!macroend

!macro customUnInit
  !ifdef WINDOW
    ${IfNot} ${Silent}
      InitPluginsDir
      File "/oname=$PLUGINSDIR\ListoSetup.exe" "${WINDOW}"
      ; Пока папка программы текущая, Windows не даст её удалить
      SetOutPath $TEMP
      StrCpy $R8 ""
      ${If} $installMode == "all"
        StrCpy $R8 "--all"
      ${EndIf}
      System::Call 'user32::AllowSetForegroundWindow(i -1)'
      ExecWait '"$PLUGINSDIR\ListoSetup.exe" remove --setup "$EXEPATH" --guid "${APP_GUID}" --name "${PRODUCT_FILENAME}" --version "${VERSION}" --folder "$INSTDIR" $R8' $0
      ${If} $0 == 0
        !insertmacro quitSuccess
      ${EndIf}
    ${EndIf}
  !endif
!macroend

!macro customUnInstall
  DeleteRegKey SHELL_CONTEXT "Software\Classes\Listo.Document"
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.pdf\OpenWithProgids" "Listo.Document"
  DeleteRegKey SHELL_CONTEXT "Software\Listo"
  DeleteRegValue SHELL_CONTEXT "Software\RegisteredApplications" "Listo"

  ; Обновление начинается с удаления прежней версии. Меню Проводника при этом трогать нельзя: его включает человек
  ${IfNot} ${isUpdated}
    ; Действия в меню Проводника, если их включали в настройках: desktop/explorer.mjs
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\Listo"
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\image\shell\Listo"
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.doc\shell\Listo"
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.docx\shell\Listo"
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.xls\shell\Listo"
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.xlsx\shell\Listo"
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.ppt\shell\Listo"
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.pptx\shell\Listo"
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.odt\shell\Listo"
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.ods\shell\Listo"
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.odp\shell\Listo"
    DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.rtf\shell\Listo"
    ; Папка с командой listo в PATH, если её включали там же: desktop/command.mjs
    nsExec::Exec '"$INSTDIR\bin\listo.exe" --path remove'
    Pop $R8
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'

  ; Программа переносит данные из папки прежнего имени при первом запуске. Если её так и не открыли, они ещё там
  !if "${APP_FILENAME}" == "Listo"
    ${StdUtils.TestParameter} $R8 "delete-app-data"
    ${If} $R8 == "true"
      ; Данные у каждого свои, даже если программа стояла для всех
      SetShellVarContext current
      RMDir /r "$APPDATA\Ottisk"
      ${If} $installMode == "all"
        SetShellVarContext all
      ${EndIf}
    ${EndIf}
  !endif
!macroend

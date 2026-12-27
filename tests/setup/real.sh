#!/usr/bin/env bash
# Настоящая установка в macOS и Linux от начала до конца: программу ставят из готового файла, запускают,
# открывают ею документ так, как это делает сама система, и удаляют. Для Windows то же самое делает real.ps1
#
#   real.sh release/Listo-Mac-arm64.dmg
#   real.sh release/Listo-Linux.deb release/Listo-Linux.AppImage
set -euo pipefail
cd "$(dirname "$0")/../.."
if [ -z "${CI:-}" ]; then echo 'Проверка по-настоящему ставит и удаляет программу, поэтому работает только на серверах GitHub'; exit 1; fi

step() { echo; echo "=== $*"; }
fail() { echo "::error::$*"; exit 1; }
# Подождать, пока команда не удастся: не дольше минуты
wait_for() { for _ in $(seq 120); do if "$@" >/dev/null 2>&1; then return; fi; sleep 0.5; done; fail "не дождались: $*"; }
# Что программа взяла документ, видно по её списку доступа
took() { grep -q '5 100%' "$LISTO_DATA/access.json"; }
gone() { ! pgrep -f "$1"; }

box=$(mktemp -d)
trap 'rm -rf "$box"' EXIT
paper="$box/Счёт № 5 100%.pdf"
cp tests/fixtures/request-ottisk-1.0.pdf "$paper"
packed() { LISTO_EXE=$1 LISTO_FILE=$(basename "$2") "${@:3}" npm run test:desktop -- packed; }

# Открыть документ без Playwright, со всей защитой Chromium: opens <папка для данных> <команда>
opens() {
  export LISTO_TEST=1 LISTO_DATA="$box/$1"
  shift
  # Экран исчезнет вместе с этой командой, и программа закроется
  xvfb-run -a bash -c "$(declare -f wait_for took fail)"'; "$@" & wait_for took' _ "$@"
  wait_for gone '(/opt/Listo|mount_Listo[^/]*)/[l]isto'
  unset LISTO_TEST LISTO_DATA
}

if [ "$(uname)" = Darwin ]; then
  app=/Applications/Listo.app
  step 'Образ открывается, внутри программа и папка «Программы»'
  hdiutil attach -nobrowse -readonly -mountpoint "$box/disk" "$1"
  [ "$(readlink "$box/disk/Applications")" = /Applications ] || fail 'в образе нет ссылки на «Программы»'
  ditto "$box/disk/Listo.app" "$app"
  hdiutil detach "$box/disk"

  step 'Подпись цела, программа собрана для этого процессора'
  codesign --verify --deep --strict --verbose=2 "$app"
  [ "$(lipo -archs "$app/Contents/MacOS/Listo")" = "$(uname -m)" ] || fail 'программа для другого процессора'
  plutil -lint "$app/Contents/Info.plist" "$app/Contents/Resources/ru.lproj/InfoPlist.strings"

  step 'Программа работает'
  packed "$app/Contents/MacOS/Listo" "$1" env

  step 'Finder открывает ею документ'
  LISTO_DATA="$box/data"
  open -a "$app" --env LISTO_TEST=1 --env "LISTO_DATA=$LISTO_DATA" "$paper"
  wait_for took
  # Скобки здесь и дальше нужны, чтобы поиск не нашёл сам себя
  pkill -TERM -f "$app/Contents/MacOS/[L]isto"
  wait_for gone "$app/Contents/MacOS/[L]isto"
  rm -rf "$app"
else
  sudo apt-get update -qq
  sudo apt-get install -y -qq desktop-file-utils libglib2.0-bin >/dev/null
  step 'Пакет ставится'
  sudo apt-get install -y "./$1"
  ! ldd /opt/Listo/listo | grep 'not found' || fail 'пакету не хватает библиотек'
  desktop-file-validate /usr/share/applications/listo.desktop
  [ "$(readlink -f /usr/bin/listo)" = /opt/Listo/listo ] || fail 'нет команды listo'

  step 'Программа работает'
  packed /usr/bin/listo "$1" xvfb-run -a

  step 'Файловый менеджер открывает ею документ'
  opens package gio launch /usr/share/applications/listo.desktop "$paper"

  step 'Пакет удаляется без следов'
  sudo apt-get remove -y listo
  for left in /opt/Listo /usr/bin/listo /usr/share/applications/listo.desktop /etc/apparmor.d/listo; do
    [ ! -e "$left" ] || fail "после удаления остался $left"
  done

  step 'AppImage работает без установки'
  chmod +x "$2"
  packed "$PWD/$2" "$2" xvfb-run -a
  opens image "$PWD/$2" "$paper"

  step 'AppImage обновляет себя сам'
  mkdir "$box/new" "$box/config"
  cp "$2" "$box/Listo.AppImage"
  # Лишние байты в конце образу не мешают, зато видно, что файл заменился
  { cat "$2"; echo 'новая версия'; } > "$box/new/Listo-Linux.AppImage"
  export LISTO_DATA="$box/config/Listo"
  xvfb-run -a env -u LISTO_DATA XDG_CONFIG_HOME="$box/config" bash -c "$(declare -f wait_for took fail)"'
    set -e
    node tests/setup/app.mjs update "$1" "$2"
    wait_for cmp "$1" "$2"
    wait_for pgrep -f "mount_Listo[^/]*/[l]isto"
    # Второй запуск отдаёт документ программе, которая открылась после обновления
    LISTO_DATA="$XDG_CONFIG_HOME/Listo"
    "$1" "$3" & wait_for took
  ' _ "$box/Listo.AppImage" "$box/new/Listo-Linux.AppImage" "$paper"
  wait_for gone 'mount_Listo[^/]*/[l]isto'
  [ "$(find "$box" -maxdepth 1 -name '.*Listo*' | wc -l)" = 0 ] || fail 'рядом с программой остался лишний файл'
fi
step 'Всё верно'

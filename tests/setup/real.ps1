# Настоящая установка от начала до конца. Ottisk 1.0.0 из выпуска обновляется до Listo через окно установщика,
# потом Listo ставится поверх самого себя, обновляет себя сам, ставится для всех пользователей и удаляется вместе с данными.
# Нажимает те же кнопки, что и человек, и сверяет файлы, реестр, ярлыки и данные. Снимки экрана остаются в test-results/setup.
param(
  [Parameter(Mandatory = $true)] [string] $Old,
  [Parameter(Mandatory = $true)] [string] $New
)
if (-not $env:CI) { throw 'Проверка по-настоящему ставит и удаляет программу вместе с её данными, поэтому работает только на GitHub.' }
. "$PSScriptRoot/hands.ps1"
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false

$out = Join-Path (Get-Location) 'test-results/setup'
$null = New-Item -ItemType Directory -Force $out
$guid = '3b879d99-fae6-5cfd-a2ff-5b518b91d215'
$package = Get-Content "$PSScriptRoot/../../package.json" -Raw | ConvertFrom-Json
$version = $package.version
$mine = "$env:LOCALAPPDATA\Programs"
$forAll = "$env:ProgramFiles\Listo"
$desk = [Environment]::GetFolderPath('Desktop')
$start = [Environment]::GetFolderPath('Programs')
$allDesk = [Environment]::GetFolderPath('CommonDesktopDirectory')
$allStart = [Environment]::GetFolderPath('CommonPrograms')
$menu = 'HKCU:\Software\Classes\SystemFileAssociations\.pdf\shell'
$clock = [Diagnostics.Stopwatch]::StartNew()
$script:shots = 0

function Write-Step([string] $Text) { '{0,6:0.0} с  {1}' -f $clock.Elapsed.TotalSeconds, $Text | Out-Host }
function Assert-That($Ok, [string] $What) { if (-not $Ok) { throw "не так: $What" }; Write-Step "верно: $What" }
function Assert-Gone([string] $What, [string[]] $Paths) {
  $left = @($Paths | Where-Object { Test-Path $_ })
  Assert-That (-not $left) "$What$(if ($left) { ", а осталось: $($left -join '; ')" })"
}
function Get-Entry([string] $Hive) { Get-ItemProperty "${Hive}:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$guid" -ErrorAction SilentlyContinue }
function Test-Value([string] $Key, [string] $Name) { $k = Get-Item $Key -ErrorAction SilentlyContinue; [bool] ($k -and $k.GetValueNames() -contains $Name) }

function Save-Screen([string] $Name) {
  $script:shots++
  $box = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $picture = New-Object Drawing.Bitmap $box.Width, $box.Height
  $pen = [Drawing.Graphics]::FromImage($picture)
  $pen.CopyFromScreen($box.Location, [Drawing.Point]::Empty, $box.Size)
  $pen.Dispose()
  $picture.Save((Join-Path $out ('{0:00}-{1}.png' -f $script:shots, $Name)))
  $picture.Dispose()
}

function Start-Setup {
  $p = Start-Process $New -PassThru
  $null = $p.Handle # без этого Windows PowerShell потом не скажет код выхода
  $null = Wait-Until { Find-Window ListoSetup } 60 'окно установщика'
  $p
}

function Assert-Closed($Process, [string] $What) {
  Assert-That ($Process.WaitForExit(20000) -and $Process.ExitCode -eq 0) "$What, код $($Process.ExitCode)"
}

# Ждёт страницу с такой строкой. Круг в слове Listo по дороге идёт только вперёд, а при удалении только назад
function Watch-Work([string] $Until, [string] $Shot = '', [switch] $Down, [int] $Seconds = 240) {
  $time = [Diagnostics.Stopwatch]::StartNew()
  $last = if ($Down) { 100 } else { 0 }
  $wrong = 0
  $lines = @()
  while ($lines -notcontains $Until) {
    if ($time.Elapsed.TotalSeconds -gt $Seconds) { throw "не дождались «$Until». В окне: $($lines -join ' | ')" }
    Start-Sleep -Milliseconds 80
    try {
      $w = Find-Window ListoSetup
      if (-not $w) { throw "окно закрылось, не дойдя до «$Until»" }
      $part = Get-Part ListoSetup
      if ($null -ne $part) {
        if (($Down -and $part -gt $last) -or (-not $Down -and $part -lt $last)) { $wrong++ }
        $last = $part
        if ($Shot -and $part -gt 35 -and $part -lt 95) { Save-Screen $Shot; $Shot = '' }
      }
      $lines = Get-Lines $w
    } catch [System.Windows.Automation.ElementNotAvailableException] { }
  }
  # Буквы проступают не сразу
  Start-Sleep -Milliseconds 700
  Assert-That ($wrong -eq 0) "«$Until» через $([Math]::Round($time.Elapsed.TotalSeconds, 1)) с, круг не дёргался"
}

# Listo узнаёт о новой версии, скачивает её и закрывается. Дальше всё само: окно ни о чём не спрашивает и снова открывает программу
function Update-Listo([string] $Folder, [string] $Done, [string] $Shot) {
  Set-Content "$Folder\old.txt" 'прежняя версия'
  node "$PSScriptRoot/app.mjs" update "$Folder\Listo.exe" $New | Out-Host
  if ($LASTEXITCODE) { throw 'Listo не начал обновляться' }
  $null = Wait-Until { Find-Window ListoSetup } 60 'окно обновления'
  Watch-Work $Done $Shot
  $null = Wait-Until { Find-Window Listo } 60 'Listo открылся сам'
  $null = Wait-Until { -not (Get-Process ListoSetup -ErrorAction SilentlyContinue) } 30 'окно обновления закрылось само'
  Assert-Gone 'файлы прежней версии убраны' "$Folder\old.txt"
  Start-Sleep 2; Save-Screen "$Shot-listo"
  Get-Process Listo -ErrorAction SilentlyContinue | ForEach-Object { $null = $_.CloseMainWindow() }
  $null = Wait-Until { -not (Get-Process Listo -ErrorAction SilentlyContinue) } 20 'Listo закрылся'
}

try {
  Write-Step 'Ottisk 1.0.0'
  Start-Process $Old '/S' -Wait
  Assert-That (Test-Path "$mine\Ottisk\Ottisk.exe") 'Ottisk 1.0.0 установлен'
  node "$PSScriptRoot/app.mjs" fill "$mine\Ottisk\Ottisk.exe" | Out-Host
  if ($LASTEXITCODE) { throw 'в Ottisk не вышло положить файл и настройки' }
  Assert-That (Test-Path "$menu\Ottisk") 'меню Проводника включено'

  Write-Step 'Обновление до Listo'
  $setup = Start-Setup
  $null = Wait-Text ListoSetup 'Ottisk is now called Listo.*'
  Start-Sleep 1; Save-Screen 'renamed'
  Push-Button ListoSetup 'Update'
  $null = Wait-Text ListoSetup 'Ottisk is open.*'
  Start-Sleep 1; Save-Screen 'open'
  Push-Button ListoSetup 'Close Ottisk and continue'
  Watch-Work 'Ready' 'work'
  Save-Screen 'ready'
  Assert-That (Test-Path "$mine\Listo\Listo.exe") 'Listo на месте'
  $entry = Get-Entry HKCU
  Assert-That ($entry.DisplayName -eq 'Listo' -and $entry.DisplayVersion -eq $version -and $entry.Publisher -eq $package.author) "в списке программ $($entry.DisplayName) $($entry.DisplayVersion), издатель $($entry.Publisher)"
  Assert-That ((Test-Path "$desk\Listo.lnk") -and (Test-Path "$start\Listo.lnk")) 'ярлыки Listo есть'
  Assert-That ((Test-Path 'HKCU:\Software\Classes\Listo.Document') -and (Test-Value 'HKCU:\Software\RegisteredApplications' 'Listo')) 'Listo есть в меню «Открыть с помощью»'
  Assert-Gone 'от Ottisk ничего не осталось' "$mine\Ottisk", "$desk\Ottisk.lnk", "$start\Ottisk.lnk", 'HKCU:\Software\Classes\Ottisk.Document', 'HKCU:\Software\Ottisk', "$env:LOCALAPPDATA\ottisk-updater"
  Assert-That (-not (Test-Value 'HKCU:\Software\RegisteredApplications' 'Ottisk') -and -not (Test-Value 'HKCU:\Software\Classes\.pdf\OpenWithProgids' 'Ottisk.Document')) 'Ottisk больше не предлагает открыть PDF'
  Assert-Gone 'лишней копии установщика нет' "$env:LOCALAPPDATA\listo-updater"

  Write-Step 'Первый запуск'
  Push-Button ListoSetup 'Open Listo'
  $null = Wait-Until { Find-Window Listo } 60 'окно Listo'
  Assert-Closed $setup 'установщик закрылся сам'
  $null = Wait-Until { Test-Path "$menu\Listo" } 30 'Listo вернул меню Проводника'
  Assert-Gone 'меню Ottisk убрано, данные переехали' "$menu\Ottisk", "$env:APPDATA\Ottisk"
  Start-Sleep 2; Save-Screen 'listo'

  Write-Step 'Та же версия ещё раз, а Listo открыт'
  # Язык, выбранный в настройках программы, окно находит в её папке
  $window = "$env:APPDATA\Listo\window.json"
  $kept = [IO.File]::ReadAllText($window)
  [IO.File]::WriteAllText($window, ($kept -replace '^\{', '{"lang":"ru",'))
  $setup = Start-Setup
  $null = Wait-Text ListoSetup "Listo $version уже установлен.*"
  Push-Button ListoSetup 'English'
  $null = Wait-Text ListoSetup "Listo $version is already installed.*"
  Push-Button ListoSetup 'Install again'
  $null = Wait-Text ListoSetup 'Listo is open.*'
  Push-Button ListoSetup 'Close Listo and continue'
  Watch-Work 'Ready'
  Push-Button ListoSetup 'Close'
  Assert-Closed $setup 'установщик закрыт'
  [IO.File]::WriteAllText($window, $kept)
  Assert-That (Test-Path "$menu\Listo") 'меню Проводника осталось'
  node "$PSScriptRoot/app.mjs" check "$mine\Listo\Listo.exe" en | Out-Host
  if ($LASTEXITCODE) { throw 'после обновления в Listo не всё на месте' }

  Write-Step 'Обновление одной кнопкой'
  Update-Listo "$mine\Listo" 'Listo is updated' 'update'
  Assert-That (Test-Path "$menu\Listo") 'меню Проводника осталось'
  node "$PSScriptRoot/app.mjs" check "$mine\Listo\Listo.exe" en | Out-Host
  if ($LASTEXITCODE) { throw 'после обновления одной кнопкой в Listo не всё на месте' }

  Write-Step 'Для всех пользователей, по-русски, в тёмной теме'
  $look = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'
  if (-not (Test-Path $look)) { $null = New-Item $look -Force }
  Set-ItemProperty $look AppsUseLightTheme 0 -Type DWord
  $setup = Start-Setup
  Push-Button ListoSetup 'Русский'
  Push-Button ListoSetup 'Параметры'
  Assert-That ((Push-Button ListoSetup 'Для всех пользователей компьютера') -eq 'On') 'переключатель включился'
  $null = Wait-Text ListoSetup '*Program Files\Listo'
  Start-Sleep 1; Save-Screen 'options'
  Push-Button ListoSetup 'Готово'
  Push-Button ListoSetup 'Установить заново'
  Watch-Work 'Готово' 'work-dark'
  Save-Screen 'ready-dark'
  Push-Button ListoSetup 'Закрыть'
  Assert-Closed $setup 'установщик закрыт'
  Assert-That ((Test-Path "$forAll\Listo.exe") -and (Get-Entry HKLM).DisplayVersion -eq $version) 'Listo установлен для всех'
  Assert-That ((Test-Path "$allDesk\Listo.lnk") -and (Test-Path "$allStart\Listo.lnk")) 'ярлыки есть у всех'
  Assert-That (-not (Get-Entry HKCU)) 'в списке программ он один'
  Assert-Gone 'прежняя копия убрана' "$mine\Listo", "$desk\Listo.lnk", "$start\Listo.lnk", 'HKCU:\Software\Classes\Listo.Document'
  node "$PSScriptRoot/app.mjs" check "$forAll\Listo.exe" ru | Out-Host
  if ($LASTEXITCODE) { throw 'после установки для всех в Listo не всё на месте' }
  $command = (Get-ChildItem "$menu\Listo\shell" | Select-Object -First 1 | ForEach-Object { Get-ItemProperty "$($_.PSPath)\command" }).'(default)'
  Assert-That ($command -like "*$forAll\Listo.exe*") 'меню Проводника открывает новую копию'

  Write-Step 'Обновление одной кнопкой у программы для всех'
  Update-Listo $forAll 'Listo обновлён' 'update-dark'
  Assert-That ((Get-Entry HKLM).DisplayVersion -eq $version -and -not (Get-Entry HKCU)) 'Listo по-прежнему стоит для всех, и он один'
  node "$PSScriptRoot/app.mjs" check "$forAll\Listo.exe" ru | Out-Host
  if ($LASTEXITCODE) { throw 'после обновления одной кнопкой в Listo для всех не всё на месте' }

  Write-Step 'Удаление вместе с данными'
  $exe = ((Get-Entry HKLM).UninstallString -split '"')[1]
  Start-Process $exe '/allusers'
  $null = Wait-Until { Find-Window ListoSetup } 60 'окно удаления'
  $null = Wait-Text ListoSetup 'Удалить Listo с этого компьютера?'
  Assert-That ((Push-Button ListoSetup 'Удалить и мои данные') -eq 'On') 'переключатель включился'
  Start-Sleep 1; Save-Screen 'remove'
  Push-Button ListoSetup 'Удалить вместе с данными'
  Watch-Work 'Listo удалён' -Down
  Save-Screen 'removed'
  Push-Button ListoSetup 'Закрыть'
  $null = Wait-Until { -not (Get-Process ListoSetup -ErrorAction SilentlyContinue) } 20 'окно закрылось'
  Assert-That (-not (Get-Entry HKLM)) 'в списке программ Listo нет'
  Assert-Gone 'от Listo ничего не осталось' $forAll, "$env:APPDATA\Listo", "$allDesk\Listo.lnk", "$allStart\Listo.lnk", "$menu\Listo", 'HKLM:\Software\Classes\Listo.Document', 'HKLM:\Software\Listo', "HKLM:\Software\$guid"
  Write-Step 'Всё хорошо'
} catch {
  Save-Screen 'failed'
  $lines = try { (Get-Lines (Find-Window ListoSetup)) -join ' | ' } catch { '' }
  Write-Step "$($_.Exception.Message) (строка $($_.InvocationInfo.ScriptLineNumber)). В окне: $lines"
  Get-Process | Where-Object { $_.Name -match 'listo|ottisk|^un_|^au_' } | ForEach-Object { "  $($_.Id) $($_.Name) $($_.Path)" } | Out-Host
  exit 1
}

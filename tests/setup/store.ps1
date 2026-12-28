# Пакет для Microsoft Store ставится, работает и удаляется по-настоящему, рядом с Listo, поставленным с сайта.
# Магазин подписывает пакет сам, поэтому здесь его копию подписывает сертификат на один раз.
# В конце то же, что сделает магазин: проверка пакета программой Windows App Certification Kit.
param(
  [Parameter(Mandatory = $true)] [string] $Package,
  [Parameter(Mandatory = $true)] [string] $Setup
)
if (-not $env:CI) { throw 'Проверка ставит программы и доверяет одноразовому сертификату, поэтому работает только на GitHub.' }
. "$PSScriptRoot/hands.ps1"

$manifest = ([xml] (Get-Content "$PSScriptRoot/../../desktop/store/AppxManifest.xml" -Raw -Encoding UTF8)).Package
$identity = $manifest.Identity
# Под этим именем программу видно в Windows. Сама себя в окне она называет Listo
$shown = $manifest.Applications.Application.VisualElements.DisplayName
$version = (Get-Content "$PSScriptRoot/../../package.json" -Raw | ConvertFrom-Json).version
$listo = "$env:LOCALAPPDATA\Programs\Listo\Listo.exe"
$kits = "${env:ProgramFiles(x86)}\Windows Kits\10"
$copy = Join-Path $env:TEMP 'Listo-Store.msix'

# Так открывает документ сам Проводник, когда для .pdf выбрана эта программа
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class Explorer {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct Call {
    public int Size; public uint Mask; public IntPtr Window; public string Verb, File, Args, Folder; public int Show; public IntPtr App, List;
    public string Kind; public IntPtr Key; public uint HotKey; public IntPtr Icon, Process;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool ShellExecuteEx(ref Call call);
  // 0x1: программа названа в Kind, 0x100: дождаться запуска, 0x400: без окон с ошибками
  public static void Open(string kind, string file) {
    var call = new Call { Mask = 0x501, File = file, Kind = kind, Show = 1 };
    call.Size = Marshal.SizeOf(call);
    if (!ShellExecuteEx(ref call)) throw new Win32Exception(Marshal.GetLastWin32Error());
  }
}
'@

function Close-Listo {
  Get-Process Listo -ErrorAction SilentlyContinue | ForEach-Object { $null = $_.CloseMainWindow() }
  $null = Wait-Until { -not (Get-Process Listo -ErrorAction SilentlyContinue) } 30 'Listo закрылся'
}
function Invoke-App { node "$PSScriptRoot/app.mjs" @args | Out-Host; if ($LASTEXITCODE) { throw "не вышло: app.mjs $args" } }

try {
  Write-Step 'Listo с сайта, в нём файл и настройки'
  Start-Process $Setup '/S' -Wait
  Invoke-App fill $listo
  Close-Listo

  Write-Step 'Подпись и установка'
  Copy-Item $Package $copy
  $cert = New-SelfSignedCertificate -Type Custom -Subject $identity.Publisher -KeyUsage DigitalSignature -CertStoreLocation Cert:\CurrentUser\My -TextExtension '2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}'
  $null = Export-Certificate -Cert $cert -FilePath "$env:TEMP\listo.cer"
  $null = Import-Certificate "$env:TEMP\listo.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople
  $signtool = Get-ChildItem "$kits\bin\*\x64\signtool.exe" | Sort-Object { [version] $_.Directory.Parent.Name } | Select-Object -Last 1
  & $signtool.FullName sign /q /fd SHA256 /s My /sha1 $cert.Thumbprint $copy | Out-Host
  Assert-That ($LASTEXITCODE -eq 0) 'пакет подписан'
  Add-AppxPackage $copy
  $app = Get-AppxPackage $identity.Name
  $id = "$($app.PackageFamilyName)!Listo"
  Assert-That ($app.Version -eq "$version.0" -and $app.Status -eq 'Ok') "установлен $($app.PackageFullName)"
  Assert-That (@(Get-StartApps | Where-Object AppID -eq $id).Name -eq $shown) "$shown есть в меню «Пуск»"
  $named = (Get-Item 'HKCU:\Software\Classes\.pdf\OpenWithProgids').GetValueNames() | Where-Object { $_ -like 'AppX*' -and (Get-ItemProperty "HKCU:\Software\Classes\$_\Application" -ErrorAction SilentlyContinue).AppUserModelID -eq $id }
  Assert-That $named "Listo есть в «Открыть с помощью» под именем $named"
  # Своё имя программа узнаёт по папке, в которой лежит
  $told = node --input-type=module -e "import { storeId } from './desktop/opener.mjs'; console.log(storeId(process.argv[1]))" "$($app.InstallLocation)\app\Listo.exe"
  Assert-That ($told -eq $id) "программа знает, что она $told"

  Write-Step 'Первый запуск'
  Start-Process "shell:AppsFolder\$id" -ArgumentList '--remote-debugging-port=9333'
  Invoke-App store 9333 en
  $null = Wait-Until { -not (Get-Process Listo -ErrorAction SilentlyContinue) } 30 'Listo закрылся'
  $own = "$env:LOCALAPPDATA\Packages\$($app.PackageFamilyName)\LocalCache\Roaming\Listo Store"
  Assert-That (Test-Path "$own\window.json") 'данные лежат в папке пакета'
  Assert-Gone 'в общей папке программ лишнего нет' "$env:APPDATA\Listo Store", "$env:APPDATA\Listo Store.new"

  $paper = Join-Path $env:TEMP 'Счёт № 5 100%.pdf'
  Copy-Item "$PSScriptRoot/../fixtures/request-ottisk-1.0.pdf" $paper

  Write-Step 'Команда listo в терминале'
  $command = "$env:LOCALAPPDATA\Microsoft\WindowsApps\listo.exe"
  $said = & $command version
  Assert-That ($LASTEXITCODE -eq 0 -and $said -eq "Listo $version") "listo version отвечает: $said"
  $made = Join-Path $env:TEMP 'Вместе.pdf'
  $null = & $command merge $paper $paper -o $made
  Assert-That ($LASTEXITCODE -eq 0 -and (Get-Item $made).Length -gt 1000) 'listo merge объединил файлы'
  & $command
  $null = Wait-Until { Find-Window Listo } 60 'listo без слов открывает окно'
  Close-Listo

  Write-Step 'Документ из Проводника'
  [Explorer]::Open($named, $paper)
  $null = Wait-Until { (Get-Content "$own\access.json" -Raw -Encoding UTF8 -ErrorAction SilentlyContinue) -match '5 100%' } 60 'Listo открыл документ'
  $null = Wait-Until { Find-Window Listo } 30 'окно Listo'
  Start-Sleep 3; Save-Screen 'store'
  Assert-That ((Get-Process Listo | Select-Object -First 1).Path -like "$($app.InstallLocation)\*") 'открылась программа из магазина'
  Close-Listo

  Write-Step 'Удаление'
  # Где лежал пакет, после удаления уже не спросить
  $folder = $app.InstallLocation
  # Новую программу просматривает и служба самого GitHub (provjobd). Пока её файлы открыты, Windows не может убрать папку
  $null = Wait-Until { -not (Get-Holder $folder) } 90 'файлы пакета никто не держит'
  Remove-AppxPackage $app.PackageFullName
  Assert-That (-not (Get-AppxPackage $identity.Name)) 'пакет удалён'
  # Папку Windows убирает уже после того, как команда ответила
  for ($i = 0; $i -lt 60 -and (Test-Path $folder); $i++) { Start-Sleep -Milliseconds 500 }
  if (Test-Path $folder) {
    $who = @(Get-Holder $folder) -join '; '
    Assert-That ($who -notmatch ' Listo') "папку пакета держит не Listo, Windows уберёт её сама. Держит: $who"
  }
  Assert-Gone 'от программы из магазина ничего не осталось' "$env:LOCALAPPDATA\Packages\$($app.PackageFamilyName)", "$env:LOCALAPPDATA\Microsoft\WindowsApps\listo.exe"
  Invoke-App check $listo en
  Write-Step 'Listo с сайта и всё, что в нём было, на месте'

  $judge = "$kits\App Certification Kit\appcert.exe"
  if (Test-Path $judge) {
    Write-Step 'Проверка, которую сделает и магазин'
    $report = Join-Path $script:out 'store.xml'
    & $judge reset | Out-Null
    & $judge test -appxpackagepath $copy -reportoutputpath $report | Out-Host
    $xml = [xml] (Get-Content $report -Raw -Encoding UTF8)
    foreach ($test in $xml.SelectNodes('//TEST')) {
      $result = $test.SelectSingleNode('RESULT').InnerText
      if ($result -ne 'PASS') { "  $result  $($test.NAME)$(if ($test.OPTIONAL -eq 'TRUE') { ' (необязательно)' })"; $test.SelectNodes('MESSAGES/MESSAGE') | ForEach-Object { "      $($_.TEXT)" } }
    }
    Assert-That ($xml.DocumentElement.OVERALL_RESULT -eq 'PASS') "итог $($xml.DocumentElement.OVERALL_RESULT)"
  } else { Write-Step 'Windows App Certification Kit здесь нет, его проверка пропущена' }
  Write-Step 'Всё хорошо'
} catch {
  Save-Screen 'store-failed'
  Write-Step "$($_.Exception.Message) (строка $($_.InvocationInfo.ScriptLineNumber))"
  Get-Process | Where-Object { $_.Name -match 'listo' } | ForEach-Object { "  $($_.Id) $($_.Name) $($_.Path)" } | Out-Host
  Get-AppxLog -ErrorAction SilentlyContinue | Select-Object -Last 12 | ForEach-Object { "  $($_.Message)" } | Out-Host
  exit 1
}

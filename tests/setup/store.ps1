# Пакет для Microsoft Store ставится, работает и удаляется по-настоящему, рядом с Listo, поставленным с сайта.
# Магазин подписывает пакет сам, поэтому здесь его копию подписывает сертификат на один раз.
# В конце то же, что сделает магазин: проверка пакета программой Windows App Certification Kit.
param(
  [Parameter(Mandatory = $true)] [string] $Package,
  [Parameter(Mandatory = $true)] [string] $Setup
)
if (-not $env:CI) { throw 'Проверка ставит программы и доверяет одноразовому сертификату, поэтому работает только на GitHub.' }
. "$PSScriptRoot/hands.ps1"

$identity = ([xml] (Get-Content "$PSScriptRoot/../../desktop/store/AppxManifest.xml" -Raw -Encoding UTF8)).Package.Identity
$version = (Get-Content "$PSScriptRoot/../../package.json" -Raw | ConvertFrom-Json).version
$listo = "$env:LOCALAPPDATA\Programs\Listo\Listo.exe"
$kits = "${env:ProgramFiles(x86)}\Windows Kits\10"
$copy = Join-Path $env:TEMP 'Listo-Store.msix'

# Так открывает документ сам Проводник, когда программа выбрана в «Открыть с помощью»
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class StoreApp {
  [ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IManager {
    void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string id, [MarshalAs(UnmanagedType.LPWStr)] string args, uint options, out uint pid);
    void ActivateForFile([MarshalAs(UnmanagedType.LPWStr)] string id, [MarshalAs(UnmanagedType.IUnknown)] object items, [MarshalAs(UnmanagedType.LPWStr)] string verb, out uint pid);
  }
  [ComImport, Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C")] class Manager { }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr context, [In] ref Guid kind, [MarshalAs(UnmanagedType.IUnknown)] out object item);
  [DllImport("shell32.dll", PreserveSig = false)]
  static extern void SHCreateShellItemArrayFromShellItem([MarshalAs(UnmanagedType.IUnknown)] object item, [In] ref Guid kind, [MarshalAs(UnmanagedType.IUnknown)] out object items);
  public static uint Open(string id, string file) {
    Guid one = new Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), many = new Guid("b63ea76d-1f85-456f-a19c-48159efa858b");
    object item, items; uint pid;
    SHCreateItemFromParsingName(file, IntPtr.Zero, ref one, out item);
    SHCreateShellItemArrayFromShellItem(item, ref many, out items);
    ((IManager) new Manager()).ActivateForFile(id, items, "open", out pid);
    return pid;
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
  $null = Export-Certificate $cert "$env:TEMP\listo.cer"
  $null = Import-Certificate "$env:TEMP\listo.cer" -CertStoreLocation Cert:\LocalMachine\TrustedPeople
  $signtool = Get-ChildItem "$kits\bin\*\x64\signtool.exe" | Sort-Object { [version] $_.Directory.Parent.Name } | Select-Object -Last 1
  & $signtool.FullName sign /q /fd SHA256 /s My /sha1 $cert.Thumbprint $copy | Out-Host
  Assert-That ($LASTEXITCODE -eq 0) 'пакет подписан'
  Add-AppxPackage $copy
  $app = Get-AppxPackage $identity.Name
  $id = "$($app.PackageFamilyName)!Listo"
  Assert-That ($app.Version -eq "$version.0" -and $app.Status -eq 'Ok') "установлен $($app.PackageFullName)"
  Assert-That (@(Get-StartApps | Where-Object AppID -eq $id).Name -eq 'Listo') 'Listo есть в меню «Пуск»'
  $named = (Get-Item 'HKCU:\Software\Classes\.pdf\OpenWithProgids').GetValueNames() | Where-Object { $_ -like 'AppX*' -and (Get-ItemProperty "HKCU:\Software\Classes\$_\Application" -ErrorAction SilentlyContinue).AppUserModelID -eq $id }
  Assert-That $named "Listo есть в «Открыть с помощью» под именем $named"
  # Своё имя программа узнаёт по папке, в которой лежит
  $told = node --input-type=module -e "import { storeId } from './desktop/opener.mjs'; console.log(storeId(process.argv[1]))" "$($app.InstallLocation)\app\Listo.exe"
  Assert-That ($told -eq $id) "программа знает, что она $told"

  Write-Step 'Первый запуск командой listo'
  Invoke-App store "$env:LOCALAPPDATA\Microsoft\WindowsApps\listo.exe" en
  $own = "$env:LOCALAPPDATA\Packages\$($app.PackageFamilyName)\LocalCache\Roaming\Listo Store"
  Assert-That (Test-Path "$own\window.json") 'данные лежат в папке пакета'
  Assert-Gone 'в общей папке программ лишнего нет' "$env:APPDATA\Listo Store", "$env:APPDATA\Listo Store.new"

  Write-Step 'Документ из Проводника'
  $paper = Join-Path $env:TEMP 'Счёт № 5 100%.pdf'
  Copy-Item "$PSScriptRoot/../fixtures/request-ottisk-1.0.pdf" $paper
  $null = [StoreApp]::Open($id, $paper)
  $null = Wait-Until { (Get-Content "$own\access.json" -Raw -Encoding UTF8 -ErrorAction SilentlyContinue) -match '5 100%' } 60 'Listo открыл документ'
  $null = Wait-Until { Find-Window Listo } 30 'окно Listo'
  Start-Sleep 3; Save-Screen 'store'
  Assert-That ((Get-Process Listo | Select-Object -First 1).Path -like "$($app.InstallLocation)\*") 'открылась программа из магазина'
  Close-Listo

  Write-Step 'Удаление'
  Remove-AppxPackage $app.PackageFullName
  # Папку пакета Windows убирает уже после того, как команда ответила
  $left = $app.InstallLocation, "$env:LOCALAPPDATA\Packages\$($app.PackageFamilyName)", "$env:LOCALAPPDATA\Microsoft\WindowsApps\listo.exe"
  for ($i = 0; $i -lt 60 -and ($left | Where-Object { Test-Path $_ }); $i++) { Start-Sleep -Milliseconds 500 }
  Assert-Gone 'от программы из магазина ничего не осталось' $left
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

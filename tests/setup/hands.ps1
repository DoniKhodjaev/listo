# Руки для проверки установщика: находят его окно, читают текст и нажимают кнопки через UI Automation,
# то есть так же, как программа чтения с экрана. Подключается точкой: . ./hands.ps1
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing, System.Windows.Forms
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$script:out = Join-Path (Get-Location) 'test-results/setup'
$null = New-Item -ItemType Directory -Force $script:out
$script:clock = [Diagnostics.Stopwatch]::StartNew()
$script:shots = 0
$script:Root = [System.Windows.Automation.AutomationElement]::RootElement
$script:Tree = [System.Windows.Automation.TreeScope]
$script:El = [System.Windows.Automation.AutomationElement]

function Write-Step([string] $Text) { '{0,6:0.0} с  {1}' -f $script:clock.Elapsed.TotalSeconds, $Text | Out-Host }
function Assert-That($Ok, [string] $What) { if (-not $Ok) { throw "не так: $What" }; Write-Step "верно: $What" }
function Assert-Gone([string] $What, [string[]] $Paths) {
  $left = @($Paths | Where-Object { Test-Path $_ })
  Assert-That (-not $left) "$What$(if ($left) { ", а осталось: $($left -join '; ')" })"
}
function Save-Screen([string] $Name) {
  $script:shots++
  $box = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $picture = New-Object Drawing.Bitmap $box.Width, $box.Height
  $pen = [Drawing.Graphics]::FromImage($picture)
  $pen.CopyFromScreen($box.Location, [Drawing.Point]::Empty, $box.Size)
  $pen.Dispose()
  $picture.Save((Join-Path $script:out ('{0:00}-{1}.png' -f $script:shots, $Name)))
  $picture.Dispose()
}

function Wait-Until([scriptblock] $Check, [int] $Seconds, [string] $What) {
  $end = [DateTime]::UtcNow.AddSeconds($Seconds)
  while ($true) {
    $found = $null
    # Окно может закрыться или смениться посреди вопроса к нему
    try { $found = & $Check } catch [System.Windows.Automation.ElementNotAvailableException] { }
    if ($found) { return $found }
    if ([DateTime]::UtcNow -gt $end) { throw "не дождались за $Seconds с: $What" }
    Start-Sleep -Milliseconds 60
  }
}

# Окно программы, которая лежит в файле с таким именем
function Find-Window([string] $Exe) {
  foreach ($p in Get-Process -Name $Exe -ErrorAction SilentlyContinue) {
    $same = New-Object System.Windows.Automation.PropertyCondition $script:El::ProcessIdProperty, $p.Id
    foreach ($w in $script:Root.FindAll($script:Tree::Children, $same)) { if ($w.Current.Name) { return $w } }
  }
}

function Get-Lines($Window) {
  $kind = New-Object System.Windows.Automation.PropertyCondition $script:El::ControlTypeProperty, ([System.Windows.Automation.ControlType]::Text)
  @($Window.FindAll($script:Tree::Descendants, $kind) | ForEach-Object { $_.Current.Name } | Where-Object { $_.Trim() })
}

function Find-Named($Window, [string] $Name) {
  $same = New-Object System.Windows.Automation.PropertyCondition $script:El::NameProperty, $Name
  foreach ($e in $Window.FindAll($script:Tree::Descendants, $same)) {
    if ($e.Current.IsEnabled -and $e.Current.ControlType -ne [System.Windows.Automation.ControlType]::Text) { return $e }
  }
}

function Push-Button([string] $Exe, [string] $Name, [int] $Seconds = 10) {
  $b = Wait-Until { $w = Find-Window $Exe; if ($w) { Find-Named $w $Name } } $Seconds "кнопка «$Name»"
  $pattern = $null
  if ($b.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref] $pattern)) { $pattern.Toggle(); return $pattern.Current.ToggleState.ToString() }
  $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}

# Ждёт страницу, на которой есть такой текст, и возвращает все её строки
function Wait-Text([string] $Exe, [string] $Like, [int] $Seconds = 10) {
  $script:seen = @()
  try {
    Wait-Until { $w = Find-Window $Exe; if ($w) { $script:seen = Get-Lines $w; if ($script:seen -like $Like) { , $script:seen } } } $Seconds "текст «$Like»"
  } catch { throw "$($_.Exception.Message). В окне: $($script:seen -join ' | ')" }
}

function Get-Part([string] $Exe) {
  $w = Find-Window $Exe
  if (-not $w) { return }
  $kind = New-Object System.Windows.Automation.PropertyCondition $script:El::ControlTypeProperty, ([System.Windows.Automation.ControlType]::ProgressBar)
  $bar = $w.FindFirst($script:Tree::Descendants, $kind)
  if ($bar) { $bar.GetCurrentPattern([System.Windows.Automation.RangeValuePattern]::Pattern).Current.Value }
}

# Кто держит файлы папки открытыми. Отвечает диспетчер перезапуска Windows, его же спрашивают установщики
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Holders {
  [StructLayout(LayoutKind.Sequential)] struct Id { public int Process; public uint Low, High; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Info {
    public Id Who;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string App;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string Service;
    public int Kind; public uint Status, Session; public int Restartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmStartSession(out uint session, int flags, StringBuilder key);
  [DllImport("rstrtmgr.dll")] static extern int RmEndSession(uint session);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)] static extern int RmRegisterResources(uint session, uint files, string[] names, uint apps, IntPtr app, uint services, string[] service);
  [DllImport("rstrtmgr.dll")] static extern int RmGetList(uint session, out uint needed, ref uint count, [In, Out] Info[] list, out uint reasons);
  public static string[] Of(string[] files) {
    uint session, needed, reasons, count = 0;
    int code = RmStartSession(out session, 0, new StringBuilder(33));
    if (code != 0) return new[] { "RmStartSession " + code };
    try {
      code = RmRegisterResources(session, (uint)files.Length, files, 0, IntPtr.Zero, 0, null);
      if (code != 0) return new[] { "RmRegisterResources " + code };
      code = RmGetList(session, out needed, ref count, null, out reasons);
      if (code == 0) return new string[0];
      if (code != 234) return new[] { "RmGetList " + code };
      var list = new Info[count = needed];
      code = RmGetList(session, out needed, ref count, list, out reasons);
      if (code != 0) return new[] { "RmGetList " + code };
      var names = new string[count];
      for (var i = 0; i < count; i++) names[i] = list[i].Who.Process + " " + list[i].App + (list[i].Service == "" ? "" : " (" + list[i].Service + ")");
      return names;
    } finally { RmEndSession(session); }
  }
}
'@
function Get-Holder([string] $Folder) {
  $files = @(Get-ChildItem -LiteralPath $Folder -Recurse -File -Force -ErrorAction SilentlyContinue)
  if (-not $files) { return }
  # Сначала спрашиваем про всю папку разом, потом выясняем, какой именно файл
  if (-not [Holders]::Of([string[]] $files.FullName)) { return }
  foreach ($file in $files) { foreach ($who in [Holders]::Of([string[]] @($file.FullName))) { "$($file.Name): $who" } }
}

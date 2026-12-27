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

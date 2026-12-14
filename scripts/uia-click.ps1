param(
  [IntPtr]$Hwnd,
  [string]$Name,
  [string]$OutFile = "$env:TEMP\pa-uia-click.txt"
)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$win = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
if (-not $win) { Write-Output "WINDOW_NOT_FOUND"; exit 1 }
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, $Name)
$el = $win.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
if (-not $el) { Write-Output "NOT_FOUND"; exit 2 }
$done = $false
try {
  $sel = $el.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern)
  $sel.Select()
  $done = $true
  Write-Output "SELECTED"
} catch {}
if (-not $done) {
  try {
    $pattern = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
    $pattern.Invoke()
    $done = $true
    Write-Output "INVOKED"
  } catch {}
}
if (-not $done) {
  try {
    $toggle = $el.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
    $toggle.Toggle()
    $done = $true
    Write-Output "TOGGLED"
  } catch {}
}
if (-not $done) { Write-Output "NO_PATTERN"; exit 3 }
Start-Sleep -Milliseconds 800

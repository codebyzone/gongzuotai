param(
  [IntPtr]$Hwnd,
  [string]$OutFile = "$env:TEMP\pa-uia-dump.txt"
)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$win = [System.Windows.Automation.AutomationElement]::FromHandle($Hwnd)
if (-not $win) { Write-Output "WINDOW_NOT_FOUND"; exit 1 }
$sb = New-Object System.Text.StringBuilder
function Walk($el, $depth) {
  if ($depth -gt 14) { return }
  $name = $el.Current.Name
  $type = $el.Current.ControlType.ProgrammaticName
  $auto = $el.Current.AutomationId
  $cls = $el.Current.ClassName
  if ($name -or $auto -or $cls) {
    [void]$sb.AppendLine(('  ' * $depth) + "$type | name=[$name] | autoId=[$auto] | class=[$cls]")
  }
  $children = $el.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
  foreach ($c in $children) { Walk $c ($depth + 1) }
}
Walk $win 0
[System.IO.File]::WriteAllText($OutFile, $sb.ToString(), [System.Text.Encoding]::UTF8)
Write-Output "DUMPED_TO=$OutFile"

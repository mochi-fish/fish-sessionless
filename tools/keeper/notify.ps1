# Shows one balloon in the Windows tray; the text comes from stdin. For "notify" in keeper.json.
# ASCII only: without a BOM, Windows PowerShell 5.1 reads this file in the local code page.
$reader = New-Object IO.StreamReader([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
$text = $reader.ReadToEnd().Trim()
if (-not $text) { exit 0 }
if ($text.Length -gt 240) { $text = $text.Substring(0, 240) + '...' }
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$icon = New-Object Windows.Forms.NotifyIcon
$icon.Icon = [Drawing.SystemIcons]::Warning
$icon.Visible = $true
$icon.ShowBalloonTip(20000, 'DSH keeper', $text, [Windows.Forms.ToolTipIcon]::Warning)
Start-Sleep -Seconds 20
$icon.Dispose()

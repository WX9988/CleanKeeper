!macro customUnInstall
  nsExec::ExecToLog 'schtasks.exe /Delete /TN "CleanKeeperAutoStart" /F'
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Get-NetFirewallRule -DisplayName ''CleanKeeper_*'' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue"'
!macroend

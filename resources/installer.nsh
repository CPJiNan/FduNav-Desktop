!include "WinMessages.nsh"

; PowerShell preserves the existing PATH value's type and can read values larger than an NSIS string.
!macro UpdateFduNavPath operation
  System::Call 'Kernel32::SetEnvironmentVariableW(w "FDUNAV_INSTALL_BIN", w "$INSTDIR\bin") i'
  System::Call 'Kernel32::SetEnvironmentVariableW(w "FDUNAV_INSTALL_SCOPE", w "$installMode") i'
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "& { \
    $$ErrorActionPreference = 'Stop'; \
    $$dir = $$env:FDUNAV_INSTALL_BIN; \
    if ($$dir.Contains(';')) { exit 1 }; \
    if ($$env:FDUNAV_INSTALL_SCOPE -eq 'all') { \
      $$root = [Microsoft.Win32.Registry]::LocalMachine; $$envKey = 'SYSTEM\CurrentControlSet\Control\Session Manager\Environment' \
    } else { \
      $$root = [Microsoft.Win32.Registry]::CurrentUser; $$envKey = 'Environment' \
    }; \
    $$key = $$root.OpenSubKey($$envKey, $$true); \
    if ($$null -eq $$key) { \
      if ('${operation}' -ne 'install') { exit 0 }; \
      $$key = $$root.CreateSubKey($$envKey) \
    }; \
    $$ownership = 'Software\FduNav\CLI'; \
    $$marker = $$root.OpenSubKey($$ownership, $$true); \
    $$value = $$key.GetValue('Path', $$null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); \
    $$kind = [Microsoft.Win32.RegistryValueKind]::ExpandString; \
    if ($$null -ne $$value) { $$kind = $$key.GetValueKind('Path') }; \
    if ($$kind -notin @('String', 'ExpandString')) { exit 1 }; \
    $$entries = @(); if ($$value) { $$entries = $$value.Split(';') }; \
    if ('${operation}' -eq 'install') { \
      if ($$entries -contains $$dir) { exit 0 }; \
      $$updated = ($$entries + $$dir) -join ';'; \
      if ($$updated.Length -ge 32767) { exit 1 }; \
      $$key.SetValue('Path', $$updated, $$kind); \
      $$root.CreateSubKey($$ownership).SetValue('PathEntry', $$dir) \
    } elseif ($$marker -and $$marker.GetValue('PathEntry') -eq $$dir) { \
      $$index = $$entries.Count - 1; \
      while ($$index -ge 0 -and -not [string]::Equals($$entries[$$index], $$dir, [StringComparison]::OrdinalIgnoreCase)) { $$index-- }; \
      if ($$index -ge 0) { \
        $$remaining = [System.Collections.Generic.List[string]]::new([string[]]$$entries); \
        $$remaining.RemoveAt($$index); \
        $$key.SetValue('Path', ($$remaining -join ';'), $$kind) \
      }; \
      $$marker.DeleteValue('PathEntry', $$false) \
    } \
  }"`
  Pop $0
  ${if} $0 == 0
    SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=1000
  ${else}
    DetailPrint "FduNav CLI PATH update failed."
  ${endif}
!macroend

!macro customInstall
  !insertmacro UpdateFduNavPath "install"
!macroend

!macro customUnInstall
  !insertmacro UpdateFduNavPath "uninstall"
!macroend

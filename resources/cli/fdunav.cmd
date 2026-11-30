@echo off
setlocal
set "ELECTRON_RUN_AS_NODE=1"
set "ELECTRON_NO_ATTACH_CONSOLE=1"
"%~dp0..\FduNav.exe" "%~dp0..\resources\app.asar\bin\fdunav.cjs" %*
exit /b %errorlevel%

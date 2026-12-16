@echo off
REM Vyora Reception with DIRECT slip printing (owner 10-12-2026): Chrome prints the check-in slip straight to the
REM Windows DEFAULT printer - no print dialog. Set the thermal printer as the default printer first
REM (Settings - Bluetooth and devices - Printers - the printer - Set as default).
REM Close ALL Chrome windows before double-clicking this file (otherwise Chrome ignores the direct-print switch).
REM On the camp laptop it opens the camp server; anywhere else the live Vyora site.
REM Another address: drag this file into a Command Prompt and add the address after it.
setlocal
set "URL=%~1"
if "%URL%"=="" if exist "%~dp0Start Camp Server.cmd" set "URL=https://ohc-operational-system.vercel.app/reception"
if "%URL%"=="" set "URL=https://ohc-operational-system.vercel.app/reception"
start "" chrome --kiosk-printing --new-window "%URL%"
if errorlevel 1 start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --kiosk-printing --new-window "%URL%"

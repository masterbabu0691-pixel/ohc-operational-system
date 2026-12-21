@echo off
REM Vyora Print for Windows (owner 16-12-2026): check-in slips print on the USB thermal printer the moment the UHID is made.
REM Double-click once. Copies Vyora Print to this user's folder, starts it with Windows, prints a test slip. No admin needed.
setlocal
set "DEST=%LOCALAPPDATA%\VyoraPrint"
if not exist "%DEST%" mkdir "%DEST%"
taskkill /im VyoraPrint.exe /f >nul 2>&1
copy /y "%~dp0VyoraPrint.exe" "%DEST%\VyoraPrint.exe" >nul || (echo Could not copy VyoraPrint.exe & pause & exit /b 1)
set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
> "%STARTUP%\Vyora Print.cmd" echo @start "" "%DEST%\VyoraPrint.exe"
"%DEST%\VyoraPrint.exe" --test
start "" "%DEST%\VyoraPrint.exe"
echo.
echo Vyora Print is installed and running (it also starts with Windows).
echo A test slip should have printed. If not: connect the thermal printer by USB cable, OR pair it in
echo Windows Settings - Bluetooth and devices (PIN usually 0000 or 1234), switch it on, then run this again.
echo.
pause

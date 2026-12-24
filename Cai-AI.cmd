@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0ai\install.ps1"
if errorlevel 1 echo Cai dat AI chua thanh cong.
pause

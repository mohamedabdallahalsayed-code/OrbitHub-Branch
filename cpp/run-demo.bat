@echo off
cd /d "%~dp0"
rem Checks a safe example branch with no write operations. Run build.bat first.
bin\branch.exe --demo

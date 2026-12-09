@echo off
cd /d "%~dp0"
rem Shows the cleanup plan for a messy example repository. Nothing is sent to GitHub. Run build.bat first.
bin\branch.exe examples\messy-repo.json

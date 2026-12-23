@echo off
cd /d "%~dp0"
rem Builds the small native safety gate. Needs g++ (MSYS2 UCRT64: C:\msys64\ucrt64\bin).
set PATH=C:\msys64\ucrt64\bin;%PATH%
if not exist bin mkdir bin
g++ -std=c++17 -O2 -Wall -Wextra -static src\main.cpp -o bin\branch.exe
if errorlevel 1 exit /b 1
echo Built bin\branch.exe

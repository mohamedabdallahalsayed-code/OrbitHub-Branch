@echo off
cd /d "%~dp0"
rem Builds bin\branch.exe and runs the tests. Needs g++ (MSYS2 UCRT64: C:\msys64\ucrt64\bin).
set PATH=C:\msys64\ucrt64\bin;%PATH%
if not exist bin mkdir bin

set CORE=src\analyze.cpp src\organizer_planner.cpp src\link_checker.cpp src\json.cpp
set FLAGS=-std=c++17 -O2 -Wall -Wextra -static

g++ %FLAGS% src\main.cpp %CORE% -o bin\branch.exe || exit /b 1
g++ %FLAGS% tests\tests.cpp %CORE% -o bin\tests.exe || exit /b 1
bin\tests.exe

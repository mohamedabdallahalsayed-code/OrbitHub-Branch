#!/bin/sh
# Builds bin/branch and runs the tests with g++ or clang++ (set CXX to choose).
set -e
cd "$(dirname "$0")"
mkdir -p bin
CXX=${CXX:-g++}
FLAGS="-std=c++17 -O2 -Wall -Wextra"
CORE="src/analyze.cpp src/organizer_planner.cpp src/link_checker.cpp src/json.cpp"
$CXX $FLAGS src/main.cpp $CORE -o bin/branch
$CXX $FLAGS tests/tests.cpp $CORE -o bin/tests
bin/tests

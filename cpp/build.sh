#!/bin/sh
# Builds the small native safety gate with g++ or clang++ (set CXX to choose).
set -e
cd "$(dirname "$0")"
mkdir -p bin
CXX=${CXX:-g++}
$CXX -std=c++17 -O2 -Wall -Wextra src/main.cpp -o bin/branch
echo "Built bin/branch"

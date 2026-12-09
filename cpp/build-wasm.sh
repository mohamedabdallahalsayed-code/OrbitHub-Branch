#!/bin/sh
# Builds bin/branch-core.mjs and .wasm. Needs the Emscripten SDK (emcc on PATH).
set -e
cd "$(dirname "$0")"
mkdir -p bin
emcc -std=c++17 -O2 -fexceptions --bind -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=node -sALLOW_MEMORY_GROWTH -sSTACK_SIZE=1MB \
  src/wasm.cpp src/analyze.cpp src/organizer_planner.cpp src/link_checker.cpp src/json.cpp -o bin/branch-core.mjs

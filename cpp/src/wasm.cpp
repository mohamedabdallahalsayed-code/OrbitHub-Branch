// WebAssembly entry point, used only by build-wasm.sh. JavaScript calls Module.analyze(jsonText).
#include <emscripten/bind.h>

#include "analyze.hpp"

EMSCRIPTEN_BINDINGS(orbithub_branch) { emscripten::function("analyze", &branch::analyze); }

#pragma once
#include <string>

namespace branch {

// The one function the rest of the system calls: JSON text in, JSON text out.
//
//   {"action":"plan",  owner, repo, baseBranch, baseSha, uniqueId, now, tree[], files?, truncated?, options?:{exclude[]}}
//        -> {"status":"ok","plan":{...}}  or  {"status":"needs_files","paths":[...]}
//   {"action":"guard", targetBranch, operations[]}
//        -> {"status":"ok"}   (run it right before writing to GitHub)
//
// Failures never throw: they come back as {"status":"error","error":{"code","message","httpStatus"}}.
std::string analyze(const std::string& jsonText);

}  // namespace branch

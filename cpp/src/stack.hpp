#pragma once
#include <set>
#include <string>
#include <vector>

#include "paths.hpp"
#include "repo_tree.hpp"

namespace branch {

// The technologies a repository uses, guessed from its file names.
inline std::vector<std::string> detectStack(const std::vector<TreeEntry>& entries) {
    std::vector<std::string> stack;
    std::set<std::string> seen;
    auto add = [&](const std::string& name) {
        if (seen.insert(name).second) stack.push_back(name);
    };
    for (const auto& e : entries) {
        if (e.type != "blob" || junkPattern(e.path) == "node_modules/") continue;
        const std::string name = baseName(e.path);
        const std::string ext = extension(e.path);
        if (name == "package.json") add("Node.js");
        if (name == "requirements.txt" || name == "pyproject.toml" || ext == "py") add("Python");
        if (name == "pom.xml" || name == "build.gradle" || ext == "java") add("Java");
        if (ext == "ts" || ext == "tsx") add("TypeScript");
        if (ext == "js" || ext == "jsx" || ext == "mjs" || ext == "cjs") add("JavaScript");
        if (ext == "cpp" || ext == "cc" || ext == "c" || ext == "h" || ext == "hpp") add("C/C++");
    }
    return stack;
}

}  // namespace branch

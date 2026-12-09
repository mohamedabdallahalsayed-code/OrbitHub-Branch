#pragma once
#include <algorithm>
#include <string>
#include <vector>

namespace branch {

// The starter README for a repository that has none.
inline std::string starterReadme(const std::string& repo, const std::vector<std::string>& stack, bool hasAssets, bool hasDocs) {
    auto uses = [&](const char* name) { return std::find(stack.begin(), stack.end(), name) != stack.end(); };

    std::string text = "# " + repo + "\n\n> Organized by OrbitHub - Clean Repos. Clear Minds.\n\n## Technologies\n";
    if (stack.empty()) text += "- Not detected yet\n";
    for (const auto& s : stack) text += "- " + s + "\n";
    text += "\n## Project structure\n```text\n";
    if (hasAssets) text += "assets/   images and media\n";
    if (hasDocs) text += "docs/     documents and guides\n";
    text += ".gitignore\nREADME.md\n```\n\n## Getting started\n1. Clone the repository.\n";
    if (uses("Node.js") || uses("TypeScript") || uses("JavaScript")) text += "2. Run `npm install`.\n";
    else if (uses("Python")) text += "2. Run `pip install -r requirements.txt`.\n";
    else text += "2. Follow the build notes for your language.\n";
    return text;
}

}  // namespace branch

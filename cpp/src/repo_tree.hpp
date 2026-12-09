#pragma once
#include <map>
#include <set>
#include <string>
#include <vector>

#include "errors.hpp"
#include "paths.hpp"

namespace branch {

struct TreeEntry {
    std::string path;
    std::string mode = "100644";  // 100755 = executable, 120000 = symlink
    std::string type = "blob";    // blob (file), tree (folder) or commit (submodule)
    std::string sha;
    long long size = 0;
};

// An in-memory copy of the repository. The dry-run changes this copy, never the real repo.
// The map is private: the only way to change the tree is add() / remove(), which check their input.
class RepoTree {
public:
    explicit RepoTree(const std::vector<TreeEntry>& entries) {
        for (const auto& e : entries)
            if (!has(e.path)) add(e);
    }

    bool has(const std::string& path) const { return entries_.count(path) > 0; }

    bool hasIgnoringCase(const std::string& path) const { return lowered_.count(toLower(path)) > 0; }

    // The root folder to put files in: an existing one keeps its spelling ("Assets" stays "Assets").
    // Empty if a file already uses that name.
    std::string folderName(const std::string& wanted) const {
        const auto found = roots_.find(toLower(wanted));
        if (found != roots_.end()) return found->second;
        return wanted;
    }

    const TreeEntry& get(const std::string& path) const {
        const auto it = entries_.find(path);
        if (it == entries_.end()) throw InvalidInputError("path not found: " + path);
        return it->second;
    }

    void add(const TreeEntry& entry) {
        if (!entries_.emplace(entry.path, entry).second) throw InvalidInputError("path already exists: " + entry.path);
        lowered_.insert(toLower(entry.path));

        const std::string root = entry.path.substr(0, entry.path.find('/'));
        const bool isFile = root == entry.path && entry.type != "tree";
        roots_.emplace(toLower(root), isFile ? "" : root);
    }

    void remove(const std::string& path) {
        if (entries_.erase(path) == 0) throw InvalidInputError("path not found: " + path);
        lowered_.erase(lowered_.find(toLower(path)));
    }

private:
    std::map<std::string, TreeEntry> entries_;
    std::multiset<std::string> lowered_;        // for case-insensitive lookups
    std::map<std::string, std::string> roots_;  // lowercase root name -> folder spelling, "" for a file
};

}  // namespace branch

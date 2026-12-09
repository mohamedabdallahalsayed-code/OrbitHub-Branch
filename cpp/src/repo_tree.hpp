#pragma once
#include <map>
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
        for (const auto& e : entries) entries_[e.path] = e;
    }

    bool has(const std::string& path) const { return entries_.count(path) > 0; }

    bool hasIgnoringCase(const std::string& path) const {
        const std::string wanted = toLower(path);
        for (const auto& item : entries_)
            if (toLower(item.first) == wanted) return true;
        return false;
    }

    const TreeEntry& get(const std::string& path) const {
        const auto it = entries_.find(path);
        if (it == entries_.end()) throw InvalidInputError("path not found: " + path);
        return it->second;
    }

    void add(const TreeEntry& entry) {
        if (!entries_.emplace(entry.path, entry).second) throw InvalidInputError("path already exists: " + entry.path);
    }

    void remove(const std::string& path) {
        if (entries_.erase(path) == 0) throw InvalidInputError("path not found: " + path);
    }

    std::vector<TreeEntry> entries() const {
        std::vector<TreeEntry> out;
        for (const auto& item : entries_) out.push_back(item.second);
        return out;
    }

private:
    std::map<std::string, TreeEntry> entries_;
};

}  // namespace branch

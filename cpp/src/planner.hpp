#pragma once
#include <map>
#include <memory>
#include <string>
#include <vector>

#include "guard.hpp"
#include "operations.hpp"
#include "repo_tree.hpp"
#include "rules.hpp"

namespace branch {

// Everything the planner needs. The caller supplies the time and the unique id,
// so the same request always produces the same plan.
struct PlanRequest {
    std::string owner, repo, baseBranch, baseSha;
    std::string uniqueId;                          // 6-16 characters [a-z0-9], ends up in the branch name
    long long now = 0;                             // unix time in seconds
    std::vector<TreeEntry> tree;
    bool truncated = false;                        // GitHub cut the tree because it was too big
    std::map<std::string, std::string> files;      // text of README.md, *.html and .gitignore when they exist
    std::vector<std::string> exclude;              // operation keys the user unchecked, e.g. "move:docs/a.pdf"
};

struct Suggestion {
    std::string kind;                              // "keep_in_place" or "suggest_move"
    std::vector<std::string> paths;
    std::string target;
    std::string reason;
};

struct Plan {
    std::string owner, repo, baseBranch, baseSha, branch;
    std::vector<std::string> stack;
    std::vector<std::unique_ptr<Operation>> operations;
    std::vector<Suggestion> suggestions;
    std::vector<std::string> gitignorePatterns;
    std::vector<std::string> warnings;
    std::vector<std::string> blockers;             // reasons why the plan must not be executed
    bool executable() const { return blockers.empty(); }
};

// Builds a cleanup plan. It only reads the request and returns a plan: no network, no files.
class Planner {
public:
    explicit Planner(std::vector<std::unique_ptr<FileRule>> rules = defaultRules()) : rules_(std::move(rules)) {}

    // Throws NeedsFilesError if some file contents are missing, and a BranchError for bad input.
    Plan plan(const PlanRequest& request) const;

private:
    Guard guard_;
    std::vector<std::unique_ptr<FileRule>> rules_;
};

}  // namespace branch

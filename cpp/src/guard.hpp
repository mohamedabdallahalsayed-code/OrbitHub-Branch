#pragma once
#include <memory>
#include <set>
#include <string>
#include <vector>

#include "errors.hpp"
#include "operations.hpp"
#include "paths.hpp"

namespace branch {

// The last line of defence. Nothing is planned or written without passing through here.
class Guard {
public:
    // Only branches named orbithub/<something> may be written. main and master never.
    void checkBranch(const std::string& name) const {
        const std::string lowered = toLower(name);
        for (const char* protectedName : {"main", "master", "refs/heads/main", "refs/heads/master"})
            if (startsWith(lowered, protectedName)) throw ProtectedBranchError(name);

        std::string shortName = name;
        if (startsWith(shortName, "refs/heads/")) shortName = shortName.substr(11);
        if (!startsWith(shortName, "orbithub/") || shortName.size() <= 9 || !isValidBranchName(shortName))
            throw ProtectedBranchError(name);
    }

    void checkOperations(const std::vector<std::unique_ptr<Operation>>& operations) const {
        std::set<std::string> used;
        auto claim = [&](const std::string& path) {
            if (!used.insert(toLower(path)).second) throw InvalidInputError("two operations use the same path: " + path);
        };
        for (const auto& op : operations) {
            checkOne(*op);
            claim(op->path());
            if (const auto* move = dynamic_cast<const MoveOperation*>(op.get())) claim(move->from());
        }
    }

    void checkOne(const Operation& op) const {
        const auto* move = dynamic_cast<const MoveOperation*>(&op);
        const auto* remove = dynamic_cast<const DeleteOperation*>(&op);

        for (const std::string& path : {op.path(), move ? move->from() : op.path()}) {
            if (isInsideGithubDir(path)) throw ProtectedPathError(path);  // checked first, whatever the spelling
            if (!isValidPath(path)) throw InvalidInputError("invalid path: " + path);
        }

        if (move) {
            if (isCodeFile(move->from())) throw UnsafeOperationError("UNSAFE_CODE_MOVE", "Source code is never moved: " + move->from());
            if (isSensitive(move->from()) || isSensitive(move->path())) throw ProtectedPathError(move->from());
        } else if (remove) {
            const bool committedEnv = remove->isSecret() && !envPattern(remove->path()).empty();
            const bool junk = !remove->isSecret() && !junkPattern(remove->path()).empty();
            if (!committedEnv && !junk) throw UnsafeOperationError("UNSAFE_DELETE", "Only junk files and committed .env files can be deleted: " + op.path());
        } else if (isSensitive(op.path())) {
            throw ProtectedPathError(op.path());  // we never write secrets
        }
    }
};

}  // namespace branch

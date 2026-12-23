#pragma once

#include <cctype>
#include <set>
#include <string>
#include <vector>

#include "BranchRules.hpp"

namespace branch {

struct Change {
    std::string type;
    std::string path;
    std::string oldPath;
    bool sensitive = false;
};

struct CheckResult {
    bool allowed;
    std::string code;
    int status;
    std::string message;
};

class ChangeRules {
public:
    CheckResult check(const std::vector<Change>& changes) const {
        if (changes.size() > 200000) return reject("VALIDATION_ERROR", 400, "Too many operations.");
        std::set<std::string> usedPaths;

        for (const Change& change : changes) {
            CheckResult result{true, "", 200, ""};
            if (!isAllowed(change, result)) return result;

            const std::string source = lower(change.type == "move" ? change.oldPath : change.path);
            if (!usedPaths.insert(source).second) return reject("VALIDATION_ERROR", 400, "Two operations use the same path.");
            if (change.type == "move" && !usedPaths.insert(lower(change.path)).second)
                return reject("VALIDATION_ERROR", 400, "Two operations use the same path.");
        }
        return {true, "", 200, ""};
    }

private:
    static CheckResult reject(const std::string& code, int status, const std::string& message) {
        return {false, code, status, message};
    }

    static bool isAllowed(const Change& change, CheckResult& error) {
        const std::string source = change.type == "move" ? change.oldPath : change.path;
        if (BranchRules::isProtectedPath(source) || (change.type == "move" && BranchRules::isProtectedPath(change.path))) {
            error = reject("PROTECTED_PATH", 403, "Paths inside .github/ are protected.");
            return false;
        }
        if (!BranchRules::isSafePath(source) || (change.type == "move" && !BranchRules::isSafePath(change.path))) {
            error = reject("VALIDATION_ERROR", 400, "Invalid repository path.");
            return false;
        }
        if (change.type == "move") {
            if (BranchRules::isCodeFile(change.oldPath)) {
                error = reject("UNSAFE_CODE_MOVE", 422, "Source code is never moved.");
                return false;
            }
            if (BranchRules::isSensitiveFile(change.oldPath) || BranchRules::isSensitiveFile(change.path)) {
                error = reject("PROTECTED_PATH", 403, "Secret paths are never written.");
                return false;
            }
        } else if (change.type == "delete") {
            const bool envFile = change.sensitive && BranchRules::isCommittedEnv(change.path);
            const bool junkFile = !change.sensitive && BranchRules::isJunkFile(change.path);
            if (!envFile && !junkFile) {
                error = reject("UNSAFE_DELETE", 422, "Only junk files and committed .env files can be deleted.");
                return false;
            }
        } else if (change.type == "create" || change.type == "update") {
            if (BranchRules::isSensitiveFile(change.path)) {
                error = reject("PROTECTED_PATH", 403, "Secret paths are never written.");
                return false;
            }
        } else {
            error = reject("VALIDATION_ERROR", 400, "Unknown operation type.");
            return false;
        }
        return true;
    }

    static std::string lower(std::string text) {
        for (std::size_t i = 0; i < text.size(); ++i) text[i] = static_cast<char>(std::tolower(static_cast<unsigned char>(text[i])));
        return text;
    }
};

}

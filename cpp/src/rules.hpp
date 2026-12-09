#pragma once
#include <memory>
#include <string>
#include <vector>

#include "operations.hpp"
#include "paths.hpp"
#include "repo_tree.hpp"

namespace branch {

// What a rule decided for one file. Any part can be empty.
struct Decision {
    std::unique_ptr<Operation> operation;  // a change to make
    std::string suggestion;                // advice shown to the user, never executed
    std::string ignorePattern;             // line to add to .gitignore
};

// A FileRule looks at one file and decides what should happen to it.
// Every kind of file has its own rule class; the classifier tries them one after another.
class FileRule {
public:
    virtual ~FileRule() = default;
    virtual bool matches(const TreeEntry& file) const = 0;
    virtual Decision decide(const TreeEntry& file, const RepoTree& tree) const = 0;
};

// Committed .env files are deleted from the tree. They stay in git history, so the user must revoke the keys.
class SecretRule : public FileRule {
public:
    bool matches(const TreeEntry& file) const override { return !envPattern(file.path).empty(); }

    Decision decide(const TreeEntry& file, const RepoTree&) const override {
        Decision d;
        d.operation = std::make_unique<DeleteOperation>(
            file.path, file.sha, true,
            "ملف أسرار تم عمل commit له / Committed secrets file. Deleting it does not remove it from git history: revoke the keys.");
        d.ignorePattern = envPattern(file.path);
        return d;
    }
};

// Logs, temp files, OS files and node_modules that were committed by mistake.
class JunkRule : public FileRule {
public:
    bool matches(const TreeEntry& file) const override { return !junkPattern(file.path).empty(); }

    Decision decide(const TreeEntry& file, const RepoTree&) const override {
        Decision d;
        d.operation = std::make_unique<DeleteOperation>(
            file.path, file.sha, false,
            "ملف مؤقت تم عمل commit له / Junk file that was committed. A .gitignore entry alone would not remove it.");
        d.ignorePattern = junkPattern(file.path);
        return d;
    }
};

// Images in the root folder go to assets/.
class AssetRule : public FileRule {
public:
    bool matches(const TreeEntry& file) const override { return file.path.find('/') == std::string::npos && isImage(file.path); }

    Decision decide(const TreeEntry& file, const RepoTree& tree) const override {
        Decision d;
        const std::string target = "assets/" + file.path;
        if (tree.hasIgnoringCase(target)) return d;  // never overwrite something that is already there
        d.operation = std::make_unique<MoveOperation>(file.path, target, file.sha, file.mode, "صورة في الجذر / Image in the root folder");
        return d;
    }
};

// PDF, Word, PowerPoint and Markdown files in the root go to docs/ (README, LICENSE and friends stay).
class DocumentRule : public FileRule {
public:
    bool matches(const TreeEntry& file) const override { return file.path.find('/') == std::string::npos && isDocument(file.path); }

    Decision decide(const TreeEntry& file, const RepoTree& tree) const override {
        Decision d;
        const std::string target = "docs/" + file.path;
        if (tree.hasIgnoringCase(target)) return d;
        d.operation = std::make_unique<MoveOperation>(file.path, target, file.sha, file.mode, "مستند في الجذر / Document in the root folder");
        return d;
    }
};

// Source code is never moved automatically, moving it could break imports. We only say so.
class CodeRule : public FileRule {
public:
    bool matches(const TreeEntry& file) const override { return file.path.find('/') == std::string::npos && isCodeFile(file.path); }

    Decision decide(const TreeEntry&, const RepoTree&) const override {
        Decision d;
        d.suggestion = "الكود يبقى في مكانه / Code stays where it is so imports and build paths keep working.";
        return d;
    }
};

// The order matters: the first rule that matches a file wins.
inline std::vector<std::unique_ptr<FileRule>> defaultRules() {
    std::vector<std::unique_ptr<FileRule>> rules;
    rules.push_back(std::make_unique<SecretRule>());
    rules.push_back(std::make_unique<JunkRule>());
    rules.push_back(std::make_unique<AssetRule>());
    rules.push_back(std::make_unique<DocumentRule>());
    rules.push_back(std::make_unique<CodeRule>());
    return rules;
}

}  // namespace branch

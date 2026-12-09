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
    std::string warning;                   // why an expected change was not planned
};

// A FileRule looks at one file and decides what should happen to it. Every kind of file has its own class.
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

// A file in the root folder that belongs in a subfolder. Subclasses say which files and which folder.
class RootFileRule : public FileRule {
public:
    bool matches(const TreeEntry& file) const override { return file.path.find('/') == std::string::npos && accepts(file.path); }

    Decision decide(const TreeEntry& file, const RepoTree& tree) const override {
        Decision d;
        const std::string target = tree.folderName(folder());
        if (file.mode == "120000") {
            d.warning = file.path + " is a symbolic link and was not moved (its target would break).";
        } else if (target.empty()) {
            d.warning = file.path + " was not moved: a file named \"" + folder() + "\" is in the way.";
        } else if (tree.hasIgnoringCase(target + "/" + file.path)) {
            d.warning = file.path + " was not moved: " + target + "/" + file.path + " already exists.";
        } else {
            d.operation = std::make_unique<MoveOperation>(file.path, target + "/" + file.path, file.sha, file.mode, reason());
        }
        return d;
    }

protected:
    virtual bool accepts(const std::string& path) const = 0;
    virtual std::string folder() const = 0;
    virtual std::string reason() const = 0;
};

class AssetRule : public RootFileRule {
protected:
    bool accepts(const std::string& path) const override { return isImage(path); }
    std::string folder() const override { return "assets"; }
    std::string reason() const override { return "صورة في الجذر / Image in the root folder"; }
};

// README, LICENSE and friends stay in the root.
class DocumentRule : public RootFileRule {
protected:
    bool accepts(const std::string& path) const override { return isDocument(path); }
    std::string folder() const override { return "docs"; }
    std::string reason() const override { return "مستند في الجذر / Document in the root folder"; }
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

class FileClassifier {
public:
    explicit FileClassifier(std::vector<std::unique_ptr<FileRule>> rules = defaultRules()) : rules_(std::move(rules)) {}

    Decision classify(const TreeEntry& file, const RepoTree& tree) const {
        for (const auto& rule : rules_)
            if (rule->matches(file)) return rule->decide(file, tree);
        return {};
    }

private:
    std::vector<std::unique_ptr<FileRule>> rules_;
};

}  // namespace branch

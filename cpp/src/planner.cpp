#include "planner.hpp"

#include <algorithm>
#include <cstdio>
#include <set>

namespace branch {

namespace {

constexpr std::size_t kMaxDeletions = 2000;
constexpr long long kMaxLinkFileBytes = 512 * 1024;

std::string formatDate(long long unixSeconds) {
    long long days = (unixSeconds >= 0 ? unixSeconds : unixSeconds - 86399) / 86400 + 719468;
    const long long era = (days >= 0 ? days : days - 146096) / 146097;
    const long long dayOfEra = days - era * 146097;
    const long long yearOfEra = (dayOfEra - dayOfEra / 1460 + dayOfEra / 36524 - dayOfEra / 146096) / 365;
    const long long dayOfYear = dayOfEra - (365 * yearOfEra + yearOfEra / 4 - yearOfEra / 100);
    const long long mp = (5 * dayOfYear + 2) / 153;
    const long long day = dayOfYear - (153 * mp + 2) / 5 + 1;
    const long long month = mp < 10 ? mp + 3 : mp - 9;
    const long long year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
    char buffer[16];
    std::snprintf(buffer, sizeof buffer, "%04lld%02lld%02lld", year, month, day);
    return buffer;
}

std::vector<std::string> detectStack(const std::vector<TreeEntry>& entries) {
    std::vector<std::string> stack;
    auto add = [&](const std::string& name) {
        if (std::find(stack.begin(), stack.end(), name) == stack.end()) stack.push_back(name);
    };
    for (const auto& e : entries) {
        if (e.type != "blob" || e.path.find("node_modules/") != std::string::npos) continue;
        const std::string name = baseName(e.path);
        const std::string ext = extension(e.path);
        if (name == "package.json") add("Node.js");
        if (name == "requirements.txt" || name == "pyproject.toml") add("Python");
        if (name == "pom.xml" || name == "build.gradle") add("Java");
        if (ext == "ts" || ext == "tsx") add("TypeScript");
        if (ext == "js" || ext == "jsx" || ext == "mjs" || ext == "cjs") add("JavaScript");
        if (ext == "py") add("Python");
        if (ext == "java") add("Java");
        if (ext == "cpp" || ext == "cc" || ext == "c" || ext == "h" || ext == "hpp") add("C/C++");
    }
    return stack;
}

bool hasStack(const std::vector<std::string>& stack, std::initializer_list<const char*> names) {
    for (const char* n : names)
        if (std::find(stack.begin(), stack.end(), n) != stack.end()) return true;
    return false;
}

// Rewrites ](logo.png), ](./logo.png), src="logo.png" and href='./logo.png' to the new location.
// It scans the text once, so even a huge file is processed in linear time.
std::string rewriteOneLink(const std::string& text, const std::string& oldPath, const std::string& newPath) {
    auto isLinkEnd = [](char c) { return c == ')' || c == '#' || c == '?' || std::isspace(static_cast<unsigned char>(c)); };
    std::string out;
    const std::size_t n = text.size();
    std::size_t i = 0;
    while (i < n) {
        if (text.compare(i, 2, "](") == 0) {
            std::size_t p = i + 2;
            if (text.compare(p, 2, "./") == 0) p += 2;
            const std::size_t end = p + oldPath.size();
            if (text.compare(p, oldPath.size(), oldPath) == 0 && end < n && isLinkEnd(text[end])) {
                out += "](" + newPath;
                i = end;
                continue;
            }
        }
        std::size_t attributeLength = 0;
        if (text.compare(i, 3, "src") == 0) attributeLength = 3;
        else if (text.compare(i, 4, "href") == 0) attributeLength = 4;
        if (attributeLength > 0) {
            std::size_t p = i + attributeLength;
            while (p < n && std::isspace(static_cast<unsigned char>(text[p]))) ++p;
            if (p < n && text[p] == '=') {
                ++p;
                while (p < n && std::isspace(static_cast<unsigned char>(text[p]))) ++p;
                if (p < n && (text[p] == '"' || text[p] == '\'')) {
                    const char quote = text[p];
                    std::size_t start = p + 1;
                    if (text.compare(start, 2, "./") == 0) start += 2;
                    const std::size_t end = start + oldPath.size();
                    if (text.compare(start, oldPath.size(), oldPath) == 0 && end < n && text[end] == quote) {
                        out.append(text, i, p + 1 - i);
                        out += newPath;
                        i = end;
                        continue;
                    }
                }
            }
        }
        out += text[i++];
    }
    return out;
}

std::string makeReadme(const std::string& repo, const std::vector<std::string>& stack, bool hasAssets, bool hasDocs) {
    std::string text = "# " + repo + "\n\n> Organized by OrbitHub - Clean Repos. Clear Minds.\n\n## Technologies\n";
    if (stack.empty()) text += "- Not detected yet\n";
    for (const auto& s : stack) text += "- " + s + "\n";
    text += "\n## Project structure\n```text\n";
    if (hasAssets) text += "assets/   images and media\n";
    if (hasDocs) text += "docs/     documents and guides\n";
    text += ".gitignore\nREADME.md\n```\n\n## Getting started\n1. Clone the repository.\n";
    if (hasStack(stack, {"Node.js", "TypeScript", "JavaScript"})) text += "2. Run `npm install`.\n";
    else if (hasStack(stack, {"Python"})) text += "2. Run `pip install -r requirements.txt`.\n";
    else text += "2. Follow the build notes for your language.\n";
    return text;
}

std::string makeGitignore(const std::vector<std::string>& stack, const std::vector<std::string>& extra) {
    std::string text = "# Generated by OrbitHub\n";
    std::set<std::string> written;
    auto section = [&](const char* title, std::initializer_list<const char*> lines) {
        text += std::string("\n# ") + title + "\n";
        for (const char* line : lines) {
            text += std::string(line) + "\n";
            written.insert(line);
        }
    };
    if (hasStack(stack, {"Node.js", "TypeScript", "JavaScript"})) section("Node", {"node_modules/", "dist/", "npm-debug.log*", "coverage/"});
    if (hasStack(stack, {"Python"})) section("Python", {"__pycache__/", "*.pyc", ".venv/", "venv/"});
    if (hasStack(stack, {"C/C++"})) section("C/C++", {"*.o", "*.obj", "*.exe", "build/"});
    if (hasStack(stack, {"Java"})) section("Java", {"*.class", "target/", "*.jar"});
    section("OS and junk", {".DS_Store", "Thumbs.db", "*.log", "*.tmp", ".env", ".env.*"});
    bool header = false;
    for (const auto& pattern : extra) {
        if (!written.insert(pattern).second) continue;
        if (!header) text += "\n# Found by OrbitHub\n", header = true;
        text += pattern + "\n";
    }
    return text;
}

// Adds the patterns that the existing .gitignore does not have yet.
std::string addMissingLines(const std::string& existing, const std::vector<std::string>& patterns) {
    std::set<std::string> have;
    std::size_t start = 0;
    while (start <= existing.size()) {
        const auto end = existing.find('\n', start);
        std::string line = existing.substr(start, end == std::string::npos ? std::string::npos : end - start);
        while (!line.empty() && (line.back() == '\r' || line.back() == ' ')) line.pop_back();
        have.insert(line);
        if (end == std::string::npos) break;
        start = end + 1;
    }
    std::string added;
    for (const auto& p : patterns)
        if (have.insert(p).second) added += p + "\n";
    if (added.empty()) return existing;
    std::string out = existing;
    if (!out.empty() && out.back() != '\n') out += '\n';
    return out + "\n# Added by OrbitHub\n" + added;
}

bool isLinkFile(const TreeEntry& e) {
    const std::string name = toLower(e.path);
    return e.type == "blob" && e.path.find('/') == std::string::npos &&
           (name == "readme.md" || endsWith(name, ".html") || endsWith(name, ".htm"));
}

bool isUniqueId(const std::string& id) {
    return id.size() >= 6 && id.size() <= 16 &&
           std::all_of(id.begin(), id.end(), [](unsigned char c) { return std::isdigit(c) || (c >= 'a' && c <= 'z'); });
}

bool isHex(const std::string& s) {
    return s.size() >= 7 && s.size() <= 64 && std::all_of(s.begin(), s.end(), [](unsigned char c) { return std::isdigit(c) || (c >= 'a' && c <= 'f'); });
}

}  // namespace

Plan Planner::plan(const PlanRequest& request) const {
    if (!isValidName(request.owner)) throw InvalidInputError("owner is invalid");
    if (!isValidName(request.repo)) throw InvalidInputError("repo is invalid");
    if (!isValidBranchName(request.baseBranch)) throw InvalidInputError("baseBranch is invalid");
    if (!isHex(request.baseSha)) throw InvalidInputError("baseSha is invalid");
    if (!isUniqueId(request.uniqueId)) throw InvalidInputError("uniqueId must be 6-16 characters of a-z and 0-9");
    if (request.now <= 0) throw InvalidInputError("now must be a unix time in seconds");
    for (const auto& file : request.files)
        if (isSensitive(file.first)) throw InvalidInputError("never send the content of secret files: " + file.first);

    Plan plan;
    plan.owner = request.owner;
    plan.repo = request.repo;
    plan.baseBranch = request.baseBranch;
    plan.baseSha = request.baseSha;
    plan.branch = "orbithub/cleanup-" + formatDate(request.now) + "-" + request.uniqueId;

    // Keep only entries we can safely work with. Anything inside .github/ is left alone.
    std::vector<TreeEntry> entries;
    for (const auto& e : request.tree) {
        if (!isValidPath(e.path) || e.sha.empty()) {
            plan.warnings.push_back("Skipped a file with an unusable path.");
            continue;
        }
        entries.push_back(e);
    }
    plan.stack = detectStack(entries);

    const std::set<std::string> excluded(request.exclude.begin(), request.exclude.end());

    // 1. Ask every rule about every file.
    std::vector<std::unique_ptr<Operation>> moves, deletions, updates, creations;
    std::set<std::string> patterns;
    std::vector<std::string> codeFiles;
    const RepoTree original(entries);
    bool tooManyDeletions = false;

    for (const auto& file : entries) {
        if (file.type != "blob" || isInsideGithubDir(file.path)) continue;
        for (const auto& rule : rules_) {
            if (!rule->matches(file)) continue;
            Decision decision = rule->decide(file, original);
            if (decision.operation) {
                const std::string key = decision.operation->toJson().at("key").asString();
                const bool isDelete = decision.operation->kind() == "delete";
                bool skip = excluded.count(key) > 0;
                if (isDelete && deletions.size() >= kMaxDeletions) {
                    skip = true;
                    tooManyDeletions = true;
                }
                if (!skip) (isDelete ? deletions : moves).push_back(std::move(decision.operation));
            }
            if (!decision.ignorePattern.empty() && !excluded.count("gitignore:" + decision.ignorePattern)) patterns.insert(decision.ignorePattern);
            if (!decision.suggestion.empty()) codeFiles.push_back(file.path);
            break;  // the first matching rule wins
        }
    }
    if (tooManyDeletions) plan.warnings.push_back("Too many junk files: only the first 2000 deletions are planned.");
    plan.gitignorePatterns.assign(patterns.begin(), patterns.end());

    for (const auto& path : codeFiles) {
        Suggestion s;
        s.kind = "keep_in_place";
        s.paths = {path};
        s.reason = "الكود يبقى في مكانه / Code stays where it is so imports and build paths keep working.";
        plan.suggestions.push_back(s);
    }
    if (codeFiles.size() >= 3) {
        Suggestion s;
        s.kind = "suggest_move";
        s.paths = codeFiles;
        s.target = "src/";
        s.reason = "عدة ملفات كود في الجذر، يمكنك نقلها إلى src/ بنفسك / Several code files sit in the root: you may move them to src/ yourself.";
        plan.suggestions.push_back(s);
    }

    // 2. Which file contents do we need? Links can only be fixed if we can read the README and html files.
    std::vector<std::string> needed;
    std::vector<const TreeEntry*> linkFiles;
    if (!moves.empty()) {
        for (const auto& e : entries) {
            if (!isLinkFile(e)) continue;
            if (e.size > kMaxLinkFileBytes) {
                plan.warnings.push_back("Links in " + e.path + " were not updated (file too large).");
                continue;
            }
            linkFiles.push_back(&e);
            if (!request.files.count(e.path)) needed.push_back(e.path);
        }
    }
    const bool hasGitignore = original.has(".gitignore");
    if (hasGitignore && !patterns.empty() && !request.files.count(".gitignore")) needed.push_back(".gitignore");
    if (!needed.empty()) throw NeedsFilesError(needed);

    // 3. Fix the links that point to moved files.
    for (const TreeEntry* file : linkFiles) {
        const std::string& before = request.files.at(file->path);
        std::string after = before;
        for (const auto& op : moves) {
            const auto* move = dynamic_cast<const MoveOperation*>(op.get());
            after = rewriteOneLink(after, move->from(), move->path());
        }
        if (after != before)
            updates.push_back(std::make_unique<UpdateOperation>(file->path, before, after, "تحديث الروابط / Links updated after files were moved"));
    }

    // 4. Create the files a clean repository should have.
    const bool hasReadme = std::any_of(entries.begin(), entries.end(), [](const TreeEntry& e) { return toLower(e.path) == "readme.md"; });
    if (!hasReadme) {
        const bool assets = std::any_of(moves.begin(), moves.end(), [](const auto& op) { return startsWith(op->path(), "assets/"); });
        const bool docs = std::any_of(moves.begin(), moves.end(), [](const auto& op) { return startsWith(op->path(), "docs/"); });
        creations.push_back(std::make_unique<CreateOperation>("README.md", makeReadme(request.repo, plan.stack, assets, docs),
                                                              "README.md غير موجود / README.md was missing"));
    }
    if (!hasGitignore) {
        creations.push_back(std::make_unique<CreateOperation>(".gitignore", makeGitignore(plan.stack, plan.gitignorePatterns),
                                                              ".gitignore غير موجود / .gitignore was missing"));
    } else if (!patterns.empty()) {
        const std::string& existing = request.files.at(".gitignore");
        const std::string merged = addMissingLines(existing, plan.gitignorePatterns);
        if (merged != existing)
            updates.push_back(std::make_unique<UpdateOperation>(".gitignore", existing, merged, "إضافة أنماط ناقصة / Missing patterns added"));
    }

    // 5. Final order: moves, deletions, updates, creations. The user may have unchecked derived changes too.
    for (auto* group : {&moves, &deletions, &updates, &creations})
        for (auto& op : *group)
            if (!excluded.count(op->toJson().at("key").asString())) plan.operations.push_back(std::move(op));

    // 6. Safety check, then a dry run on the in-memory copy of the repository.
    guard_.checkBranch(plan.branch);
    guard_.checkOperations(plan.operations);
    RepoTree copy(entries);
    for (const auto& op : plan.operations) op->apply(copy);

    // 7. Reasons not to execute.
    bool secretDeleted = false;
    for (const auto& op : plan.operations)
        if (const auto* d = dynamic_cast<const DeleteOperation*>(op.get())) secretDeleted = secretDeleted || d->isSecret();
    if (secretDeleted)
        plan.warnings.push_back("A .env file was committed. Deleting it does not remove it from git history: revoke every key inside it. / "
                                "ملف .env موجود في git، حذفه لا يمسحه من التاريخ: اعمل Revoke لكل المفاتيح.");
    if (request.truncated) {
        plan.warnings.push_back("GitHub truncated the file list, so this plan may be incomplete.");
        plan.blockers.push_back("tree_truncated");
    }
    if (plan.operations.empty()) {
        plan.warnings.push_back("Nothing to change: the repository already looks organized.");
        plan.blockers.push_back("no_changes");
    }
    return plan;
}

}  // namespace branch

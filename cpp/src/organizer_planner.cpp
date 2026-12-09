#include "organizer_planner.hpp"

#include <algorithm>
#include <cstdio>
#include <set>

#include "link_checker.hpp"
#include "readme_template.hpp"
#include "stack.hpp"

namespace branch {

namespace {

constexpr std::size_t kMaxDeletions = 2000;
constexpr std::size_t kMaxLinkFiles = 50;
constexpr long long kMaxLinkFileBytes = 512 * 1024;
constexpr long long kMaxLinkTotalBytes = 8 * 1024 * 1024;  // keeps the next request under the input limit
constexpr long long kMaxUnixTime = 4102444800;  // year 2100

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

bool isUniqueId(const std::string& id) {
    return id.size() >= 6 && id.size() <= 16 &&
           std::all_of(id.begin(), id.end(), [](unsigned char c) { return std::isdigit(c) || (c >= 'a' && c <= 'z'); });
}

bool isHex(const std::string& s) {
    return s.size() >= 7 && s.size() <= 64 && std::all_of(s.begin(), s.end(), [](unsigned char c) { return std::isdigit(c) || (c >= 'a' && c <= 'f'); });
}

bool isLinkFile(const TreeEntry& e) {
    return e.type == "blob" && e.mode != "120000" && LinkChecker::canContainLinks(e.path) && !isInsideGithubDir(e.path) &&
           junkPattern(e.path).empty() && !isSensitive(e.path);
}

bool isRootReadme(const TreeEntry& e) {
    const std::string name = toLower(e.path);
    return name == "readme" || (startsWith(name, "readme.") && name.find('/') == std::string::npos);
}

}  // namespace

Plan OrganizerPlanner::plan(const PlanRequest& request) const {
    if (!isValidName(request.owner)) throw InvalidInputError("owner is invalid");
    if (!isValidName(request.repo)) throw InvalidInputError("repo is invalid");
    if (!isValidBranchName(request.baseBranch)) throw InvalidInputError("baseBranch is invalid");
    if (!isHex(request.baseSha)) throw InvalidInputError("baseSha is invalid");
    if (!isUniqueId(request.uniqueId)) throw InvalidInputError("uniqueId must be 6-16 characters of a-z and 0-9");
    if (request.now <= 0 || request.now > kMaxUnixTime) throw InvalidInputError("now must be a unix time in seconds");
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

    // 1. Classify every file.
    std::vector<std::unique_ptr<Operation>> moves, deletions, updates, creations;
    std::set<std::string> patterns, movedTo;
    std::vector<std::string> codeFiles;
    const RepoTree original(entries);
    bool tooManyDeletions = false;

    for (const auto& file : entries) {
        if (file.type != "blob" || isInsideGithubDir(file.path)) continue;
        Decision decision = classifier_.classify(file, original);
        if (!decision.warning.empty()) plan.warnings.push_back(decision.warning);
        if (!decision.suggestion.empty()) codeFiles.push_back(file.path);
        if (!decision.ignorePattern.empty() && !excluded.count("gitignore:" + decision.ignorePattern)) patterns.insert(decision.ignorePattern);
        if (!decision.operation || excluded.count(decision.operation->key())) continue;

        if (decision.operation->kind() == "delete") {
            if (deletions.size() < kMaxDeletions) deletions.push_back(std::move(decision.operation));
            else tooManyDeletions = true;
        } else if (movedTo.insert(toLower(decision.operation->path())).second) {
            moves.push_back(std::move(decision.operation));
        } else {
            plan.warnings.push_back(file.path + " was not moved: another file differs from it only in letter case.");
        }
    }
    if (tooManyDeletions) plan.warnings.push_back("Too many junk files: only the first 2000 deletions are planned.");
    plan.gitignorePatterns.assign(patterns.begin(), patterns.end());

    for (const auto& path : codeFiles)
        plan.suggestions.push_back({"keep_in_place", {path}, "", "الكود يبقى في مكانه / Code stays where it is so imports and build paths keep working."});
    if (codeFiles.size() >= 3)
        plan.suggestions.push_back({"suggest_move", codeFiles, "src/",
                                    "عدة ملفات كود في الجذر، يمكنك نقلها إلى src/ بنفسك / Several code files sit in the root: you may move them to src/ yourself."});

    // 2. Which file contents do we need? Links can only be fixed in files we can read.
    std::vector<std::string> needed;
    std::vector<const TreeEntry*> linkFiles;
    if (!moves.empty()) {
        long long total = 0;
        for (const auto& e : entries) {
            if (!isLinkFile(e)) continue;
            if (e.size > kMaxLinkFileBytes || linkFiles.size() == kMaxLinkFiles || total + e.size > kMaxLinkTotalBytes) {
                plan.warnings.push_back("Links in " + e.path + " were not checked (file too large or too many files).");
                continue;
            }
            total += e.size;
            linkFiles.push_back(&e);
            if (!request.files.count(e.path)) needed.push_back(e.path);
        }
    }
    const bool hasGitignore = original.has(".gitignore");
    const bool editableGitignore = hasGitignore && original.get(".gitignore").mode != "120000";
    if (editableGitignore && !patterns.empty() && !request.files.count(".gitignore")) needed.push_back(".gitignore");
    if (!needed.empty()) throw NeedsFilesError(needed);

    // 3. Fix the links that point to moved files.
    std::map<std::string, std::string> renames;
    for (const auto& op : moves) {
        const auto& move = static_cast<const MoveOperation&>(*op);
        renames[move.from()] = move.path();
        if (extension(move.path()) == "md")
            plan.warnings.push_back("Check the relative links inside " + move.path() + ": they are not rewritten.");
    }
    const LinkChecker links(renames);
    for (const TreeEntry* file : linkFiles) {
        const std::string& before = request.files.at(file->path);
        const std::string after = links.rewrite(file->path, before);
        if (after != before)
            updates.push_back(std::make_unique<UpdateOperation>(file->path, before, after, "تحديث الروابط / Links updated after files were moved", file->mode));
    }

    // 4. Create the files a clean repository should have.
    if (std::none_of(entries.begin(), entries.end(), isRootReadme)) {
        auto movesInto = [&](const std::string& folder) {
            return std::any_of(moves.begin(), moves.end(), [&](const auto& op) { return startsWith(toLower(op->path()), folder); });
        };
        creations.push_back(std::make_unique<CreateOperation>("README.md", starterReadme(request.repo, plan.stack, movesInto("assets/"), movesInto("docs/")),
                                                              "README.md غير موجود / README.md was missing"));
    }
    if (!hasGitignore) {
        creations.push_back(std::make_unique<CreateOperation>(".gitignore", gitignore_.create(plan.stack, plan.gitignorePatterns),
                                                              ".gitignore غير موجود / .gitignore was missing"));
    } else if (editableGitignore && !patterns.empty()) {
        const std::string& existing = request.files.at(".gitignore");
        const std::string merged = gitignore_.extend(existing, plan.gitignorePatterns);
        if (merged != existing)
            updates.push_back(std::make_unique<UpdateOperation>(".gitignore", existing, merged, "إضافة أنماط ناقصة / Missing patterns added",
                                                                original.get(".gitignore").mode));
    }

    // 5. Final order: moves, deletions, updates, creations. The user may have unchecked derived changes too.
    for (auto* group : {&moves, &deletions, &updates, &creations})
        for (auto& op : *group)
            if (!excluded.count(op->key())) plan.operations.push_back(std::move(op));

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

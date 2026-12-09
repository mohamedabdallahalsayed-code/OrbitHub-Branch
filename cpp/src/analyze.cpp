#include "analyze.hpp"

#include "json.hpp"
#include "organizer_planner.hpp"

namespace branch {

namespace {

const Json& need(const Json& json, const char* key) {
    if (!json.contains(key) || json.at(key).isNull()) throw InvalidInputError(std::string("\"") + key + "\" is required");
    return json.at(key);
}

std::string needString(const Json& json, const char* key, std::size_t maxLength = 2048) {
    const Json& value = need(json, key);
    if (!value.isString() || value.asString().size() > maxLength) throw InvalidInputError(std::string("\"") + key + "\" must be a short string");
    return value.asString();
}

PlanRequest readRequest(const Json& json) {
    PlanRequest r;
    r.owner = needString(json, "owner", 100);
    r.repo = needString(json, "repo", 100);
    r.baseBranch = needString(json, "baseBranch", 255);
    r.baseSha = needString(json, "baseSha", 64);
    r.uniqueId = needString(json, "uniqueId", 16);
    if (!need(json, "now").isNumber()) throw InvalidInputError("\"now\" must be a number");
    r.now = need(json, "now").intOr(0);
    r.truncated = json.at("truncated").boolOr(false);

    const Json& tree = need(json, "tree");
    if (!tree.isArray() || tree.size() > 200000) throw InvalidInputError("\"tree\" must be an array of at most 200000 entries");
    for (const auto& item : tree.items()) {
        if (!item.isObject()) throw InvalidInputError("tree entries must be objects");
        TreeEntry e;
        e.path = needString(item, "path", 1024);
        e.type = needString(item, "type", 16);
        e.sha = item.at("sha").isNull() ? "" : needString(item, "sha", 64);
        e.mode = item.at("mode").isNull() ? "100644" : needString(item, "mode", 8);
        e.size = item.at("size").intOr(0);
        r.tree.push_back(e);
    }

    const Json& files = json.at("files");
    if (!files.isNull()) {
        if (!files.isObject()) throw InvalidInputError("\"files\" must be an object");
        for (const auto& member : files.members()) {
            if (!member.second.isString()) throw InvalidInputError("file contents must be strings");
            r.files[member.first] = member.second.asString();
        }
    }

    const Json& exclude = json.at("options").at("exclude");
    if (!exclude.isNull()) {
        if (!exclude.isArray() || exclude.size() > 500) throw InvalidInputError("\"exclude\" must be an array of at most 500 strings");
        for (const auto& key : exclude.items()) {
            if (!key.isString()) throw InvalidInputError("\"exclude\" entries must be strings");
            r.exclude.push_back(key.asString());
        }
    }
    return r;
}

Json toJson(const std::vector<std::string>& list) {
    Json array = Json::array();
    for (const auto& s : list) array.push(s);
    return array;
}

Json toJson(const Plan& plan) {
    Json j = Json::object();
    j.set("owner", plan.owner);
    j.set("repo", plan.repo);
    j.set("baseBranch", plan.baseBranch);
    j.set("baseSha", plan.baseSha);
    j.set("proposedBranchName", plan.branch);
    j.set("executable", plan.executable());
    j.set("blockers", toJson(plan.blockers));
    j.set("detectedStack", toJson(plan.stack));

    Json operations = Json::array();
    int created = 0, moved = 0, updated = 0, deleted = 0;
    for (const auto& op : plan.operations) {
        operations.push(op->toJson());
        if (op->kind() == "create") ++created;
        else if (op->kind() == "move") ++moved;
        else if (op->kind() == "update") ++updated;
        else ++deleted;
    }
    j.set("operations", operations);

    Json suggestions = Json::array();
    int keptInPlace = 0;
    for (const auto& s : plan.suggestions) {
        Json item = Json::object();
        item.set("kind", s.kind);
        item.set("paths", toJson(s.paths));
        if (!s.target.empty()) item.set("target", s.target);
        item.set("reason", s.reason);
        suggestions.push(item);
        if (s.kind == "keep_in_place") ++keptInPlace;
    }
    j.set("suggestions", suggestions);
    j.set("gitignorePatterns", toJson(plan.gitignorePatterns));
    j.set("warnings", toJson(plan.warnings));

    Json summary = Json::object();
    summary.set("createdCount", created);
    summary.set("movedCount", moved);
    summary.set("updatedCount", updated);
    summary.set("deletedCount", deleted);
    summary.set("gitignoreEntriesCount", plan.gitignorePatterns.size());
    summary.set("keptInPlaceCount", keptInPlace);
    summary.set("suggestionCount", plan.suggestions.size());
    j.set("summary", summary);
    return j;
}

// Rebuilds an Operation from its JSON form so the guard can check operations that came from outside.
std::unique_ptr<Operation> readOperation(const Json& json) {
    if (!json.isObject()) throw InvalidInputError("an operation must be an object");
    const std::string type = needString(json, "type", 16);
    const std::string path = needString(json, "path", 1024);
    const std::string reason = json.at("reason").stringOr("");
    const std::string mode = json.at("mode").stringOr("100644");
    if (type == "move") return std::make_unique<MoveOperation>(needString(json, "oldPath", 1024), path, json.at("sha").stringOr(""), mode, reason);
    if (type == "delete") return std::make_unique<DeleteOperation>(path, json.at("sha").stringOr(""), json.at("sensitive").boolOr(false), reason);
    if (type == "create") return std::make_unique<CreateOperation>(path, needString(json, "content", 8 * 1024 * 1024), reason, mode);
    if (type == "update") return std::make_unique<UpdateOperation>(path, json.at("before").stringOr(""), needString(json, "content", 8 * 1024 * 1024), reason, mode);
    throw InvalidInputError("unknown operation type: " + type);
}

Json envelope(const char* status) {
    Json j = Json::object();
    j.set("contractVersion", 1);
    j.set("status", status);
    return j;
}

std::string errorJson(const std::string& code, int httpStatus, const std::string& message) {
    Json error = Json::object();
    error.set("code", code);
    error.set("message", message);
    error.set("httpStatus", httpStatus);
    Json j = envelope("error");
    j.set("error", error);
    return j.dump();
}

}  // namespace

std::string analyze(const std::string& jsonText) {
    try {
        if (jsonText.size() > 16 * 1024 * 1024) throw InvalidInputError("input is too large");
        const Json input = Json::parse(jsonText);
        if (!input.isObject()) throw InvalidInputError("input must be a JSON object");
        const std::string action = needString(input, "action", 16);

        if (action == "guard") {
            Guard guard;
            guard.checkBranch(needString(input, "targetBranch", 255));
            if (input.at("force").boolOr(false)) throw ForceUpdateError();
            const Json& list = need(input, "operations");
            if (!list.isArray() || list.size() > 6000) throw InvalidInputError("\"operations\" must be an array of at most 6000 items");
            std::vector<std::unique_ptr<Operation>> operations;
            for (const auto& item : list.items()) operations.push_back(readOperation(item));
            guard.checkOperations(operations);
            return envelope("ok").dump();
        }
        if (action != "plan") throw InvalidInputError("unknown action: " + action);

        try {
            Json out = envelope("ok");
            out.set("plan", toJson(OrganizerPlanner().plan(readRequest(input))));
            return out.dump();
        } catch (const NeedsFilesError& e) {
            Json out = envelope("needs_files");
            out.set("paths", toJson(e.paths()));
            return out.dump();
        }
    } catch (const BranchError& e) {
        return errorJson(e.code(), e.httpStatus(), e.what());
    } catch (const JsonParseError&) {
        return errorJson("VALIDATION_ERROR", 400, "input is not valid JSON");
    } catch (...) {
        return errorJson("INTERNAL_ERROR", 500, "unexpected error");
    }
}

}  // namespace branch

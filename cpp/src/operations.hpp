#pragma once
#include <string>

#include "json.hpp"
#include "repo_tree.hpp"

namespace branch {

// One planned change. Each kind of change is its own class (MoveOperation, DeleteOperation, ...),
// and all of them are used through this base class. The planner never needs to know which one it holds.
class Operation {
public:
    virtual ~Operation() = default;

    virtual std::string kind() const = 0;              // "move", "delete", "create", "update"
    virtual void apply(RepoTree& tree) const = 0;      // performs the change on the in-memory tree
    virtual void addDetails(Json& out) const = 0;      // kind-specific fields of the JSON

    std::string key() const { return kind() + ":" + path_; }

    Json toJson() const {
        Json j = Json::object();
        j.set("key", key());
        j.set("type", kind());
        j.set("path", path_);
        addDetails(j);
        j.set("reason", reason_);
        return j;
    }

    const std::string& path() const { return path_; }
    const std::string& reason() const { return reason_; }

protected:
    Operation(std::string path, std::string reason) : path_(std::move(path)), reason_(std::move(reason)) {}

private:
    std::string path_;
    std::string reason_;
};

class MoveOperation : public Operation {
public:
    MoveOperation(std::string from, std::string to, std::string sha, std::string mode, std::string reason)
        : Operation(std::move(to), std::move(reason)), from_(std::move(from)), sha_(std::move(sha)), mode_(std::move(mode)) {}

    std::string kind() const override { return "move"; }
    const std::string& from() const { return from_; }

    void apply(RepoTree& tree) const override {
        if (tree.hasIgnoringCase(path())) throw InvalidInputError("move target already exists: " + path());
        TreeEntry entry = tree.get(from_);
        tree.remove(from_);
        entry.path = path();
        tree.add(entry);
    }

    void addDetails(Json& out) const override {
        out.set("oldPath", from_);
        out.set("sha", sha_);
        out.set("mode", mode_);
    }

private:
    std::string from_, sha_, mode_;
};

class DeleteOperation : public Operation {
public:
    DeleteOperation(std::string path, std::string sha, bool isSecret, std::string reason)
        : Operation(std::move(path), std::move(reason)), sha_(std::move(sha)), isSecret_(isSecret) {}

    std::string kind() const override { return "delete"; }
    bool isSecret() const { return isSecret_; }

    void apply(RepoTree& tree) const override { tree.remove(path()); }

    void addDetails(Json& out) const override {
        if (!sha_.empty()) out.set("sha", sha_);
        out.set("sensitive", isSecret_);
    }

private:
    std::string sha_;
    bool isSecret_;
};

class CreateOperation : public Operation {
public:
    CreateOperation(std::string path, std::string content, std::string reason, std::string mode = "100644")
        : Operation(std::move(path), std::move(reason)), content_(std::move(content)), mode_(std::move(mode)) {}

    std::string kind() const override { return "create"; }

    void apply(RepoTree& tree) const override {
        if (tree.hasIgnoringCase(path())) throw InvalidInputError("file already exists: " + path());
        TreeEntry entry;
        entry.path = path();
        entry.mode = mode_;
        entry.sha = "(new)";
        tree.add(entry);
    }

    void addDetails(Json& out) const override {
        out.set("mode", mode_);
        out.set("content", content_);
    }

private:
    std::string content_, mode_;
};

class UpdateOperation : public Operation {
public:
    UpdateOperation(std::string path, std::string before, std::string content, std::string reason, std::string mode = "100644")
        : Operation(std::move(path), std::move(reason)), before_(std::move(before)), content_(std::move(content)), mode_(std::move(mode)) {}

    std::string kind() const override { return "update"; }

    void apply(RepoTree& tree) const override {
        TreeEntry entry = tree.get(path());
        tree.remove(path());
        entry.sha = "(new)";
        tree.add(entry);
    }

    void addDetails(Json& out) const override {
        out.set("mode", mode_);
        out.set("before", before_);  // the old text, so a UI can show a diff
        out.set("content", content_);
    }

private:
    std::string before_, content_, mode_;
};

}  // namespace branch

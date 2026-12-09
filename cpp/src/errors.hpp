#pragma once
#include <stdexcept>
#include <string>
#include <vector>

namespace branch {

// Every error we throw derives from BranchError, so one catch block handles them all.
class BranchError : public std::runtime_error {
public:
    BranchError(std::string code, int httpStatus, const std::string& message)
        : std::runtime_error(message), code_(std::move(code)), httpStatus_(httpStatus) {}

    const std::string& code() const { return code_; }
    int httpStatus() const { return httpStatus_; }

private:
    std::string code_;
    int httpStatus_;
};

class InvalidInputError : public BranchError {
public:
    explicit InvalidInputError(const std::string& message) : BranchError("VALIDATION_ERROR", 400, message) {}
};

class ProtectedBranchError : public BranchError {
public:
    explicit ProtectedBranchError(const std::string& branch)
        : BranchError("PROTECTED_BRANCH", 403, "Branch \"" + branch + "\" is not allowed. Only orbithub/* branches can be written.") {}
};

class ProtectedPathError : public BranchError {
public:
    explicit ProtectedPathError(const std::string& path)
        : BranchError("PROTECTED_PATH", 403, "\"" + path + "\" is protected (.github/ and secret files are never written).") {}
};

class ForceUpdateError : public BranchError {
public:
    ForceUpdateError() : BranchError("FORCE_NOT_ALLOWED", 403, "Force updates are never allowed.") {}
};

class UnsafeOperationError : public BranchError {
public:
    UnsafeOperationError(const std::string& code, const std::string& message) : BranchError(code, 422, message) {}
};

// Not a failure: the caller must send these files and ask again.
class NeedsFilesError : public std::runtime_error {
public:
    explicit NeedsFilesError(std::vector<std::string> paths) : std::runtime_error("files needed"), paths_(std::move(paths)) {}
    const std::vector<std::string>& paths() const { return paths_; }

private:
    std::vector<std::string> paths_;
};

}  // namespace branch

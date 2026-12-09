#pragma once
#include <map>
#include <optional>
#include <string>

namespace branch {

// Keeps relative links in README and HTML files pointing at files that are about to move.
// A link is rewritten only when it resolves exactly to a moved file; everything else is left as written.
class LinkChecker {
public:
    // old path -> new path, both relative to the repository root
    explicit LinkChecker(std::map<std::string, std::string> moves) : moves_(std::move(moves)) {}

    static bool canContainLinks(const std::string& path);

    std::string rewrite(const std::string& filePath, const std::string& text) const;

private:
    std::optional<std::string> retarget(const std::string& folder, const std::string& url, bool markdown) const;

    std::map<std::string, std::string> moves_;
};

}  // namespace branch

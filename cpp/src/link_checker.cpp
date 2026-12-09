#include "link_checker.hpp"

#include <algorithm>
#include <cctype>
#include <vector>

#include "paths.hpp"

namespace branch {

namespace {

// Every look-ahead is bounded, so a hostile file cannot make the scan quadratic.
constexpr std::size_t kMaxUrl = 2048;

struct Span {
    std::size_t begin, end;  // the URL inside the text
};

bool isSpace(char c) { return std::isspace(static_cast<unsigned char>(c)) != 0; }

std::size_t skipSpaces(const std::string& text, std::size_t p) {
    while (p < text.size() && isSpace(text[p])) ++p;
    return p;
}

std::optional<std::size_t> findWithin(const std::string& text, std::size_t from, char wanted) {
    for (std::size_t p = from; p < text.size() && p - from <= kMaxUrl; ++p) {
        if (text[p] == wanted) return p;
        if (text[p] == '\n') break;
    }
    return std::nullopt;
}

// "](url)", "](url "title")" or "](<url with spaces>)"
std::optional<Span> inlineLink(const std::string& text, std::size_t i) {
    if (text.compare(i, 2, "](") != 0) return std::nullopt;
    std::size_t p = i + 2;
    while (p < text.size() && (text[p] == ' ' || text[p] == '\t')) ++p;
    if (p < text.size() && text[p] == '<') {
        const auto close = findWithin(text, p + 1, '>');
        if (!close) return std::nullopt;
        return Span{p + 1, *close};
    }
    int depth = 0;
    for (std::size_t end = p; end < text.size() && end - p <= kMaxUrl; ++end) {
        const char c = text[end];
        if (c == '(') ++depth;
        if (isSpace(c) || (c == ')' && depth-- == 0)) return Span{p, end};
    }
    return std::nullopt;
}

// src="url" or href='url'
std::optional<Span> attribute(const std::string& text, std::size_t i) {
    std::size_t length = 0;
    if (text.compare(i, 3, "src") == 0) length = 3;
    else if (text.compare(i, 4, "href") == 0) length = 4;
    else return std::nullopt;
    std::size_t p = skipSpaces(text, i + length);
    if (p >= text.size() || text[p] != '=') return std::nullopt;
    p = skipSpaces(text, p + 1);
    if (p >= text.size() || (text[p] != '"' && text[p] != '\'')) return std::nullopt;
    const auto close = findWithin(text, p + 1, text[p]);
    if (!close) return std::nullopt;
    return Span{p + 1, *close};
}

// "[id]: url" at the start of a line
std::optional<Span> referenceDefinition(const std::string& text, std::size_t lineStart) {
    std::size_t p = lineStart;
    while (p < text.size() && p - lineStart < 3 && text[p] == ' ') ++p;
    if (p >= text.size() || text[p] != '[') return std::nullopt;
    const auto close = findWithin(text, p + 1, ']');
    if (!close || text.compare(*close, 2, "]:") != 0) return std::nullopt;
    p = *close + 2;
    while (p < text.size() && (text[p] == ' ' || text[p] == '\t')) ++p;
    std::size_t end = p;
    while (end < text.size() && !isSpace(text[end])) ++end;
    return Span{p, end};
}

bool isFence(const std::string& text, std::size_t lineStart) {
    std::size_t p = lineStart;
    while (p < text.size() && p - lineStart < 3 && text[p] == ' ') ++p;
    return text.compare(p, 3, "```") == 0 || text.compare(p, 3, "~~~") == 0;
}

// Returns the position after the inline code span that starts at i, or i if there is none.
std::size_t skipCodeSpan(const std::string& text, std::size_t i) {
    std::size_t open = i;
    while (open < text.size() && text[open] == '`' && open - i < 8) ++open;
    const std::string ticks = text.substr(i, open - i);
    for (std::size_t p = open; p < text.size() && p - open <= kMaxUrl && text[p] != '\n'; ++p)
        if (text.compare(p, ticks.size(), ticks) == 0) return p + ticks.size();
    return i;
}

int hexValue(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    const char lower = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return (lower >= 'a' && lower <= 'f') ? lower - 'a' + 10 : -1;
}

std::string percentDecode(const std::string& s) {
    std::string out;
    for (std::size_t i = 0; i < s.size(); ++i) {
        if (s[i] == '%' && i + 2 < s.size() && hexValue(s[i + 1]) >= 0 && hexValue(s[i + 2]) >= 0) {
            out += static_cast<char>(hexValue(s[i + 1]) * 16 + hexValue(s[i + 2]));
            i += 2;
        } else {
            out += s[i];
        }
    }
    return out;
}

std::string percentEncode(const std::string& path) {
    static const std::string unsafe = " %#?()<>\"'";
    static const char* digits = "0123456789ABCDEF";
    std::string out;
    for (char c : path) {
        if (unsafe.find(c) == std::string::npos) {
            out += c;
            continue;
        }
        out += '%';
        out += digits[static_cast<unsigned char>(c) >> 4];
        out += digits[static_cast<unsigned char>(c) & 15];
    }
    return out;
}

std::vector<std::string> folderParts(const std::string& folder) {
    return folder.empty() ? std::vector<std::string>{} : splitPath(folder);
}

// Applies "path" to "folder". Empty if it climbs above the repository root.
std::optional<std::string> resolve(const std::string& folder, const std::string& path) {
    std::vector<std::string> parts = folderParts(folder);
    for (const auto& part : splitPath(path)) {
        if (part.empty() || part == ".") continue;
        if (part != "..") {
            parts.push_back(part);
        } else if (parts.empty()) {
            return std::nullopt;
        } else {
            parts.pop_back();
        }
    }
    std::string out;
    for (const auto& part : parts) out += (out.empty() ? "" : "/") + part;
    return out;
}

std::string relativeTo(const std::string& folder, const std::string& target) {
    const auto from = folderParts(folder);
    const auto to = splitPath(target);
    std::size_t common = 0;
    while (common < from.size() && common + 1 < to.size() && from[common] == to[common]) ++common;
    std::string out;
    for (std::size_t i = common; i < from.size(); ++i) out += "../";
    for (std::size_t i = common; i < to.size(); ++i) out += to[i] + (i + 1 < to.size() ? "/" : "");
    return out;
}

}  // namespace

bool LinkChecker::canContainLinks(const std::string& path) {
    const std::string name = toLower(baseName(path));
    return name == "readme.md" || endsWith(name, ".html") || endsWith(name, ".htm");
}

std::optional<std::string> LinkChecker::retarget(const std::string& folder, const std::string& url, bool markdown) const {
    const auto cut = url.find_first_of("#?");
    const std::string path = url.substr(0, cut);
    const std::string suffix = cut == std::string::npos ? "" : url.substr(cut);
    if (path.empty() || startsWith(path, "//") || path.substr(0, path.find('/')).find(':') != std::string::npos) return std::nullopt;

    // GitHub reads "/x" in Markdown as the repository root. In HTML it means the web server root.
    const bool fromRoot = path.front() == '/';
    if (fromRoot && !markdown) return std::nullopt;

    const auto resolved = resolve(fromRoot ? "" : folder, percentDecode(path));
    if (!resolved) return std::nullopt;
    const auto move = moves_.find(*resolved);
    if (move == moves_.end()) return std::nullopt;
    return percentEncode(fromRoot ? "/" + move->second : relativeTo(folder, move->second)) + suffix;
}

std::string LinkChecker::rewrite(const std::string& filePath, const std::string& text) const {
    const bool markdown = endsWith(toLower(filePath), ".md");
    const auto slash = filePath.find_last_of('/');
    const std::string folder = slash == std::string::npos ? "" : filePath.substr(0, slash);

    std::string out;
    std::size_t copied = 0;
    std::size_t i = 0;
    bool fenced = false;

    auto replace = [&](const Span& span) {
        const auto target = retarget(folder, text.substr(span.begin, span.end - span.begin), markdown);
        if (target) {
            out.append(text, copied, span.begin - copied);
            out += *target;
            copied = span.end;
        }
        i = std::max(i + 1, span.end);
    };

    while (i < text.size()) {
        if (markdown && (i == 0 || text[i - 1] == '\n')) {
            const bool fence = isFence(text, i);
            if (fence) fenced = !fenced;
            if (fence || fenced) {
                const auto end = text.find('\n', i);
                i = end == std::string::npos ? text.size() : end + 1;
                continue;
            }
            if (const auto span = referenceDefinition(text, i)) {
                replace(*span);
                continue;
            }
        }
        if (markdown && text[i] == '`') {
            const std::size_t after = skipCodeSpan(text, i);
            if (after != i) {
                i = after;
                continue;
            }
        }
        std::optional<Span> span;
        if (markdown) span = inlineLink(text, i);
        if (!span) span = attribute(text, i);
        if (span) replace(*span);
        else ++i;
    }
    out.append(text, copied, std::string::npos);
    return out;
}

}  // namespace branch

#pragma once
#include <algorithm>
#include <cctype>
#include <set>
#include <string>
#include <vector>

// Small helpers that answer questions about file paths and names.
namespace branch {

inline std::string toLower(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return s;
}

inline bool startsWith(const std::string& s, const std::string& prefix) { return s.rfind(prefix, 0) == 0; }

inline bool endsWith(const std::string& s, const std::string& suffix) {
    return s.size() >= suffix.size() && s.compare(s.size() - suffix.size(), suffix.size(), suffix) == 0;
}

inline std::vector<std::string> splitPath(const std::string& path) {
    std::vector<std::string> parts;
    std::size_t start = 0;
    while (true) {
        const auto slash = path.find('/', start);
        parts.push_back(path.substr(start, slash == std::string::npos ? std::string::npos : slash - start));
        if (slash == std::string::npos) break;
        start = slash + 1;
    }
    return parts;
}

inline std::string baseName(const std::string& path) { return splitPath(path).back(); }

inline std::string extension(const std::string& path) {
    const std::string name = baseName(path);
    const auto dot = name.find_last_of('.');
    return (dot == std::string::npos || dot == 0) ? "" : toLower(name.substr(dot + 1));
}

// A normal relative path: no "..", no empty parts, no backslashes or control characters.
inline bool isValidPath(const std::string& path) {
    if (path.empty() || path.size() > 1024 || path.front() == '/' || path.back() == '/') return false;
    for (unsigned char c : path)
        if (c < 0x20 || c == 0x7f || c == '\\') return false;
    for (const auto& part : splitPath(path))
        if (part.empty() || part == "." || part == ".." || toLower(part) == ".git") return false;
    return true;
}

inline bool isInsideGithubDir(const std::string& path) {
    std::string p = path;
    while (startsWith(p, "./")) p = p.substr(2);
    while (!p.empty() && p.front() == '/') p.erase(p.begin());
    return toLower(splitPath(p).front()) == ".github";
}

// owner and repository names. "." and ".." would break URLs, so they are rejected.
inline bool isValidName(const std::string& name) {
    if (name.empty() || name.size() > 100) return false;
    bool onlyDots = true;
    for (unsigned char c : name) {
        if (!(std::isalnum(c) || c == '.' || c == '_' || c == '-')) return false;
        if (c != '.') onlyDots = false;
    }
    return !onlyDots;
}

// Branch names we accept: letters, digits, . _ - and single slashes.
inline bool isValidBranchName(const std::string& name) {
    if (name.empty() || name.size() > 255 || name.front() == '/' || name.back() == '/' || name.back() == '.') return false;
    if (endsWith(name, ".lock")) return false;
    for (const auto& part : splitPath(name)) {
        if (part.empty() || part.front() == '.' || part.find("..") != std::string::npos) return false;
        for (unsigned char c : part)
            if (!(std::isalnum(c) || c == '.' || c == '_' || c == '-')) return false;
    }
    return true;
}

inline bool isCodeFile(const std::string& path) {
    static const std::set<std::string> codeExtensions{"js", "jsx", "mjs", "cjs", "ts", "tsx", "py", "java", "kt", "cpp", "cc", "c", "h", "hpp",
                                                      "cs", "go", "rs", "php", "rb", "swift", "dart", "css", "scss", "sass", "less", "html",
                                                      "htm", "vue", "svelte"};
    return codeExtensions.count(extension(path)) > 0;
}

inline bool isImage(const std::string& path) {
    static const std::set<std::string> imageExtensions{"png", "jpg", "jpeg", "svg", "gif", "webp", "ico"};
    return imageExtensions.count(extension(path)) > 0;
}

inline bool isDocument(const std::string& path) {
    static const std::set<std::string> documentExtensions{"pdf", "docx", "pptx", "md"};
    static const std::set<std::string> keepInRoot{"readme.md", "license", "license.md", "contributing.md", "changelog.md"};
    return documentExtensions.count(extension(path)) > 0 && !keepInRoot.count(toLower(baseName(path)));
}

// Files that may hold secrets or keys. Their content is never read, written or sent anywhere.
inline bool isSensitive(const std::string& path) {
    const auto parts = splitPath(path);
    for (std::size_t i = 0; i + 1 < parts.size(); ++i) {
        const std::string dir = toLower(parts[i]);
        if (dir == ".ssh" || dir == ".aws" || dir == ".gnupg") return true;
    }
    const std::string name = toLower(parts.back());
    if (name == ".env" || startsWith(name, ".env.")) return true;
    for (const char* ending : {".pem", ".key", ".p12", ".pfx", ".keystore", ".jks"})
        if (endsWith(name, ending)) return true;
    return name == "id_rsa" || name == "id_dsa" || name == "id_ecdsa" || name == "id_ed25519" || name == "credentials" || name == "credentials.json";
}

// ".env" or ".env.*" for a committed environment file, "" otherwise. Templates are meant to be committed.
inline std::string envPattern(const std::string& path) {
    const std::string name = baseName(path);
    if (name == ".env") return ".env";
    if (!startsWith(name, ".env.")) return "";
    for (const char* templateEnding : {".example", ".sample", ".template", ".dist"})
        if (endsWith(name, templateEnding)) return "";
    return ".env.*";
}

// The .gitignore line that covers a junk file, "" if the file is not junk.
inline std::string junkPattern(const std::string& path) {
    const auto parts = splitPath(path);
    const std::string& name = parts.back();
    if (std::find(parts.begin(), parts.end(), "node_modules") != parts.end()) return "node_modules/";
    if (std::find(parts.begin(), parts.end(), "__pycache__") != parts.end()) return "__pycache__/";
    if (name == ".DS_Store") return ".DS_Store";
    if (name == "Thumbs.db") return "Thumbs.db";
    if (endsWith(name, ".log")) return "*.log";
    if (endsWith(name, ".tmp")) return "*.tmp";
    return "";
}

}  // namespace branch

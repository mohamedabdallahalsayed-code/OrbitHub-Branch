#pragma once

#include <cctype>
#include <string>

namespace branch {

class BranchRules {
public:
    static bool allowsBranch(const std::string& branch) {
        const std::string name = lower(branch);
        if (startsWith(name, "main") || startsWith(name, "master") || startsWith(name, "refs/heads/main") || startsWith(name, "refs/heads/master")) return false;

        const std::string refs = "refs/heads/";
        const std::string shortName = startsWith(branch, refs) ? branch.substr(refs.size()) : branch;
        const std::string prefix = "orbithub/";
        if (!startsWith(shortName, prefix) || shortName.size() <= prefix.size() || shortName.size() > 255) return false;
        if (shortName.find("..") != std::string::npos || shortName.find("//") != std::string::npos) return false;
        if (endsWith(shortName, ".") || endsWith(shortName, ".lock")) return false;

        std::size_t start = 0;
        while (true) {
            const std::size_t slash = shortName.find('/', start);
            const std::string part = shortName.substr(start, slash == std::string::npos ? std::string::npos : slash - start);
            if (part.empty() || part.front() == '.') return false;
            for (unsigned char c : part) if (!(std::isalnum(c) || c == '.' || c == '_' || c == '-')) return false;
            if (slash == std::string::npos) break;
            start = slash + 1;
        }
        return true;
    }

    static bool isProtectedPath(const std::string& path) {
        std::string clean = path;
        while (startsWith(clean, "./")) clean = clean.substr(2);
        while (!clean.empty() && clean.front() == '/') clean.erase(0, 1);
        return lower(clean.substr(0, clean.find('/'))) == ".github";
    }

    static bool isSafePath(const std::string& path) {
        if (path.empty() || path.size() > 1024 || path.front() == '/' || path.back() == '/') return false;
        if (path.find('\\') != std::string::npos) return false;
        for (unsigned char c : path) if (c < 0x20 || c == 0x7f) return false;

        std::size_t start = 0;
        while (true) {
            const std::size_t slash = path.find('/', start);
            const std::string part = path.substr(start, slash == std::string::npos ? std::string::npos : slash - start);
            if (part.empty() || part == "." || part == ".." || lower(part) == ".git") return false;
            if (slash == std::string::npos) break;
            start = slash + 1;
        }
        return true;
    }

    static bool isSensitiveFile(const std::string& path) {
        const std::string name = lower(fileName(path));
        if (name == ".env" || startsWith(name, ".env.")) return true;
        if (name == "id_rsa" || name == "id_dsa" || name == "id_ecdsa" || name == "id_ed25519" || name == "credentials" || name == "credentials.json") return true;
        if (hasFolder(lower(path), ".ssh") || hasFolder(lower(path), ".aws") || hasFolder(lower(path), ".gnupg")) return true;
        for (const std::string ending : {".pem", ".key", ".p12", ".pfx", ".keystore", ".jks"}) if (endsWith(name, ending)) return true;
        return false;
    }

    static bool isCommittedEnv(const std::string& path) {
        const std::string name = fileName(path);
        if (name == ".env") return true;
        if (!startsWith(name, ".env.")) return false;
        for (const std::string ending : {".example", ".sample", ".template", ".dist"}) if (endsWith(name, ending)) return false;
        return true;
    }

    static bool isJunkFile(const std::string& path) {
        const std::string name = fileName(path);
        return hasFolder(path, "node_modules") || hasFolder(path, "__pycache__") || name == ".DS_Store" || name == "Thumbs.db" || endsWith(name, ".log") || endsWith(name, ".tmp");
    }

    static bool isCodeFile(const std::string& path) {
        const std::string ext = extension(path);
        const std::string code = ".js.jsx.mjs.cjs.ts.tsx.py.java.kt.cpp.cc.c.h.hpp.cs.go.rs.php.rb.swift.dart.css.scss.sass.less.html.htm.vue.svelte.";
        return code.find("." + ext + ".") != std::string::npos;
    }

private:
    static bool startsWith(const std::string& text, const std::string& prefix) {
        return text.rfind(prefix, 0) == 0;
    }

    static bool endsWith(const std::string& text, const std::string& suffix) {
        return text.size() >= suffix.size() && text.compare(text.size() - suffix.size(), suffix.size(), suffix) == 0;
    }

    static std::string lower(std::string text) {
        for (std::size_t i = 0; i < text.size(); ++i) text[i] = static_cast<char>(std::tolower(static_cast<unsigned char>(text[i])));
        return text;
    }

    static std::string fileName(const std::string& path) {
        const std::size_t slash = path.find_last_of('/');
        return path.substr(slash == std::string::npos ? 0 : slash + 1);
    }

    static std::string extension(const std::string& path) {
        const std::string name = fileName(path);
        const std::size_t dot = name.find_last_of('.');
        return dot == std::string::npos || dot == 0 ? "" : lower(name.substr(dot + 1));
    }

    static bool hasFolder(const std::string& path, const std::string& folder) {
        std::size_t start = 0;
        while (true) {
            const std::size_t slash = path.find('/', start);
            if (slash == std::string::npos) return false;
            if (path.substr(start, slash - start) == folder) return true;
            start = slash + 1;
        }
    }
};

}

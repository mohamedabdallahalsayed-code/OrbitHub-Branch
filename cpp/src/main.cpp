// Command line front end:  branch <input.json> [--json]
// Reads a request (see analyze.hpp), prints the cleanup plan.
#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <iterator>
#include <random>
#include <sstream>
#include <string>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#endif

#include "analyze.hpp"
#include "json.hpp"

using branch::Json;

namespace {

std::string readAll(std::istream& in) { return std::string(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>()); }

// Handy for trying the tool by hand: fill in the values a real caller (the TypeScript side) would send.
void addMissingDefaults(Json& request) {
    if (!request.contains("now")) request.set("now", static_cast<long long>(std::chrono::system_clock::to_time_t(std::chrono::system_clock::now())));
    if (!request.contains("uniqueId")) {
        std::random_device device;
        std::string id;
        for (int i = 0; i < 10; ++i) id += "0123456789abcdef"[device() % 16];
        request.set("uniqueId", id);
    }
    if (!request.contains("action")) request.set("action", "plan");
}

void printPlan(const Json& plan) {
    std::cout << "\nRepository : " << plan.at("owner").asString() << "/" << plan.at("repo").asString() << "\n";
    std::cout << "New branch : " << plan.at("proposedBranchName").asString() << "   (from " << plan.at("baseBranch").asString() << ", untouched)\n";
    std::cout << "Can run    : " << (plan.at("executable").asBool() ? "yes" : "no") << "\n\n";

    std::cout << "Changes\n";
    for (const auto& op : plan.at("operations").items()) {
        const std::string type = op.at("type").asString();
        std::cout << "  " << type << std::string(8 - std::min<std::size_t>(type.size(), 7), ' ');
        if (type == "move") std::cout << op.at("oldPath").asString() << "  ->  ";
        std::cout << op.at("path").asString() << "\n";
    }
    if (plan.at("operations").size() == 0) std::cout << "  (none)\n";

    if (plan.at("suggestions").size() > 0) std::cout << "\nSuggestions (never done automatically)\n";
    for (const auto& s : plan.at("suggestions").items()) {
        std::cout << "  " << s.at("kind").asString() << ": ";
        for (const auto& p : s.at("paths").items()) std::cout << p.asString() << " ";
        std::cout << "\n";
    }
    for (const auto& w : plan.at("warnings").items()) std::cout << "\nWARNING: " << w.asString() << "\n";
    std::cout << "\n";
}

}  // namespace

int main(int argc, char** argv) {
#ifdef _WIN32
    SetConsoleOutputCP(CP_UTF8);
#endif
    std::string path;
    bool jsonOutput = false;
    for (int i = 1; i < argc; ++i) {
        const std::string arg = argv[i];
        if (arg == "--json") jsonOutput = true;
        else path = arg;
    }
    if (path.empty()) {
        std::cout << "Usage: branch <input.json | -> [--json]\n";
        return 1;
    }

    std::string text;
    if (path == "-") {
        text = readAll(std::cin);
    } else {
        std::ifstream file(path, std::ios::binary);
        if (!file) {
            std::cerr << "Cannot open " << path << "\n";
            return 1;
        }
        text = readAll(file);
    }

    if (text.rfind("\xEF\xBB\xBF", 0) == 0) text.erase(0, 3);  // some Windows editors add a byte order mark

    try {
        Json request = Json::parse(text);
        if (request.isObject()) addMissingDefaults(request);
        text = request.dump();
    } catch (const std::exception&) {
        // analyze() reports the problem as JSON
    }

    const std::string answer = branch::analyze(text);
    if (jsonOutput) {
        std::cout << answer << "\n";
        return 0;
    }

    const Json result = Json::parse(answer);
    const std::string status = result.at("status").asString();
    if (status == "ok" && result.contains("plan")) {
        printPlan(result.at("plan"));
        return 0;
    }
    if (status == "needs_files") {
        std::cout << "Send the content of these files in \"files\" and run again:\n";
        for (const auto& p : result.at("paths").items()) std::cout << "  " << p.asString() << "\n";
        return 2;
    }
    std::cerr << result.at("error").at("code").asString() << ": " << result.at("error").at("message").asString() << "\n";
    return 1;
}

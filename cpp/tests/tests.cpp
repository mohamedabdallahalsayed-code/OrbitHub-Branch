// Tiny test runner: TEST("name") { ... } with CHECK(...) and CHECK_THROWS(..., ErrorType).
#include <functional>
#include <iostream>
#include <string>
#include <vector>

#include "../src/analyze.hpp"
#include "../src/guard.hpp"
#include "../src/json.hpp"
#include "../src/operations.hpp"
#include "../src/gitignore.hpp"
#include "../src/link_checker.hpp"
#include "../src/organizer_planner.hpp"

using namespace branch;

namespace {

struct TestCase {
    std::string name;
    std::function<void()> body;
};

std::vector<TestCase>& allTests() {
    static std::vector<TestCase> tests;
    return tests;
}

struct Registrar {
    Registrar(const char* name, std::function<void()> body) { allTests().push_back({name, std::move(body)}); }
};

struct Failed {
    std::string what;
};

}  // namespace

#define JOIN2(a, b) a##b
#define JOIN(a, b) JOIN2(a, b)
#define TEST(name)                                                              \
    static void JOIN(testBody, __LINE__)();                                     \
    static Registrar JOIN(registrar, __LINE__)(name, JOIN(testBody, __LINE__)); \
    static void JOIN(testBody, __LINE__)()
#define CHECK(condition) \
    if (!(condition)) throw Failed{std::string(#condition) + " (line " + std::to_string(__LINE__) + ")"}
#define CHECK_THROWS(statement, ErrorType)                                                                \
    do {                                                                                                  \
        bool thrown = false;                                                                              \
        try { statement; } catch (const ErrorType&) { thrown = true; } catch (...) {}                     \
        if (!thrown) throw Failed{std::string("expected ") + #ErrorType + " from " + #statement};         \
    } while (0)

namespace {

TreeEntry file(const std::string& path, const std::string& mode = "100644") {
    TreeEntry e;
    e.path = path;
    e.mode = mode;
    e.sha = "sha-" + path;
    e.size = 100;
    return e;
}

PlanRequest request(std::vector<TreeEntry> tree) {
    PlanRequest r;
    r.owner = "o";
    r.repo = "r";
    r.baseBranch = "main";
    r.baseSha = "f29978d0c1e2";
    r.uniqueId = "k3x9a2";
    r.now = 1795528800;  // 2026-11-24
    r.tree = std::move(tree);
    return r;
}

const Operation* find(const Plan& plan, const std::string& key) {
    for (const auto& op : plan.operations)
        if (op->key() == key) return op.get();
    return nullptr;
}

}  // namespace

// ---------- RepoTree (encapsulation)

TEST("RepoTree changes only through add and remove, and refuses conflicts") {
    RepoTree tree({file("a.png")});
    tree.add(file("b.png"));
    CHECK(tree.has("b.png"));
    CHECK_THROWS(tree.add(file("b.png")), InvalidInputError);
    tree.remove("a.png");
    CHECK(!tree.has("a.png"));
    CHECK_THROWS(tree.remove("a.png"), InvalidInputError);
}

// ---------- Operations (inheritance + polymorphism)

TEST("every operation is used through the Operation base class") {
    RepoTree tree({file("logo.png", "100755"), file("debug.log")});
    std::vector<std::unique_ptr<Operation>> operations;
    operations.push_back(std::make_unique<MoveOperation>("logo.png", "assets/logo.png", "sha-logo.png", "100755", "r"));
    operations.push_back(std::make_unique<DeleteOperation>("debug.log", "sha", false, "r"));
    operations.push_back(std::make_unique<CreateOperation>("README.md", "# hi", "r"));
    for (const auto& op : operations) op->apply(tree);  // the same call, three different behaviours
    CHECK(tree.has("assets/logo.png") && !tree.has("logo.png") && !tree.has("debug.log") && tree.has("README.md"));
    CHECK(tree.get("assets/logo.png").mode == "100755");  // a move keeps the file mode
}

TEST("a move or create never overwrites an existing file") {
    RepoTree tree({file("a.png"), file("assets/a.png"), file("Readme.md")});
    CHECK_THROWS(MoveOperation("a.png", "assets/a.png", "s", "100644", "r").apply(tree), InvalidInputError);
    CHECK_THROWS(CreateOperation("README.md", "x", "r").apply(tree), InvalidInputError);
}

// ---------- Rules (polymorphism, one class per kind of file)

TEST("rules decide per kind of file") {
    RepoTree tree({});
    CHECK(AssetRule().matches(file("logo.png")) && !AssetRule().matches(file("src/logo.png")));
    CHECK(DocumentRule().matches(file("report.pdf")) && !DocumentRule().matches(file("README.md")));
    CHECK(SecretRule().matches(file(".env")) && !SecretRule().matches(file(".env.example")));
    CHECK(JunkRule().matches(file("a/node_modules/x.js")));
    CHECK(CodeRule().decide(file("index.ts"), tree).operation == nullptr);  // code only gets a suggestion
}

// ---------- Guard

TEST("guard allows only orbithub branches") {
    Guard guard;
    guard.checkBranch("orbithub/cleanup-20261124-k3x9a2");
    guard.checkBranch("refs/heads/orbithub/x");
    for (const char* name : {"main", "master", "refs/heads/main", "MAIN", "develop", "feature/x", "orbithub", "orbithub/", "orbithub/../main"})
        CHECK_THROWS(guard.checkBranch(name), ProtectedBranchError);
}

TEST("guard blocks .github, code moves, unsafe deletes and secret writes") {
    Guard guard;
    CHECK_THROWS(guard.checkOne(CreateOperation(".github/workflows/x.yml", "x", "r")), ProtectedPathError);
    CHECK_THROWS(guard.checkOne(CreateOperation(".GitHub/x", "x", "r")), ProtectedPathError);
    CHECK_THROWS(guard.checkOne(DeleteOperation(".github/a.log", "s", false, "r")), ProtectedPathError);
    CHECK_THROWS(guard.checkOne(MoveOperation("index.ts", "src/index.ts", "s", "100644", "r")), UnsafeOperationError);
    CHECK_THROWS(guard.checkOne(DeleteOperation("src/index.ts", "s", false, "r")), UnsafeOperationError);
    CHECK_THROWS(guard.checkOne(DeleteOperation("README.md", "s", false, "r")), UnsafeOperationError);
    CHECK_THROWS(guard.checkOne(CreateOperation(".env", "KEY=1", "r")), ProtectedPathError);
    CHECK_THROWS(guard.checkOne(CreateOperation("../evil", "x", "r")), InvalidInputError);
    guard.checkOne(DeleteOperation(".env", "s", true, "r"));
    guard.checkOne(MoveOperation("a.png", "assets/a.png", "s", "100644", "r"));
}

// ---------- OrganizerPlanner (composition)

TEST("planner builds the full plan") {
    PlanRequest r = request({file("logo.png"), file("report.pdf"), file("index.ts"), file(".env"), file("debug.log"), file("README.md"), file("package.json")});
    r.files["README.md"] = "![Logo](./logo.png)\n[Report](report.pdf)\n";
    Plan plan = OrganizerPlanner().plan(r);
    CHECK(plan.branch == "orbithub/cleanup-20261124-k3x9a2");
    CHECK(find(plan, "move:assets/logo.png") && find(plan, "move:docs/report.pdf"));
    CHECK(find(plan, "delete:.env") && find(plan, "delete:debug.log"));
    CHECK(find(plan, "create:.gitignore") && find(plan, "update:README.md"));
    CHECK(find(plan, "move:assets/index.ts") == nullptr);
    CHECK(plan.executable());
    const std::string readme = find(plan, "update:README.md")->toJson().at("content").asString();
    CHECK(readme.find("](assets/logo.png)") != std::string::npos && readme.find("](docs/report.pdf)") != std::string::npos);
}

TEST("planner leaves .github alone and never moves code") {
    Plan plan = OrganizerPlanner().plan(request({file(".github/logo.png"), file(".github/old.log"), file("a.ts"), file("b.py")}));
    for (const auto& op : plan.operations) CHECK(!isInsideGithubDir(op->path()));
    CHECK(plan.suggestions.size() == 2);
}

TEST("planner asks for the files it needs instead of guessing") {
    PlanRequest r = request({file("logo.png"), file("README.md"), file("index.html"), file(".gitignore"), file("x.log")});
    try {
        OrganizerPlanner().plan(r);
        CHECK(false);
    } catch (const NeedsFilesError& e) {
        CHECK(e.paths().size() == 3);  // README.md, index.html, .gitignore
    }
}

TEST("unchecked operations are left out and links follow the moves that remain") {
    PlanRequest r = request({file("logo.png"), file("report.pdf"), file("README.md"), file(".gitignore")});
    r.files["README.md"] = "![l](logo.png) [r](report.pdf)";
    r.exclude = {"move:docs/report.pdf", "create:.gitignore"};
    Plan plan = OrganizerPlanner().plan(r);
    CHECK(find(plan, "move:docs/report.pdf") == nullptr);
    const std::string readme = find(plan, "update:README.md")->toJson().at("content").asString();
    CHECK(readme.find("assets/logo.png") != std::string::npos && readme.find("(report.pdf)") != std::string::npos);
}

TEST("truncated trees and empty plans cannot be executed") {
    PlanRequest truncated = request({file("a.log")});
    truncated.truncated = true;
    CHECK(!OrganizerPlanner().plan(truncated).executable());
    Plan nothing = OrganizerPlanner().plan(request({file("README.md"), file(".gitignore"), file("src/a.ts")}));
    CHECK(!nothing.executable() && nothing.blockers[0] == "no_changes");
}

TEST("planner rejects bad input and never accepts secret contents") {
    PlanRequest r = request({file("a.log")});
    r.owner = "..";
    CHECK_THROWS(OrganizerPlanner().plan(r), InvalidInputError);
    r = request({file("a.log")});
    r.baseBranch = "main/../../x";
    CHECK_THROWS(OrganizerPlanner().plan(r), InvalidInputError);
    r = request({file("a.log")});
    r.files[".env"] = "SECRET=1";
    CHECK_THROWS(OrganizerPlanner().plan(r), InvalidInputError);
}

TEST("the same request always gives the same plan") {
    PlanRequest r = request({file("b.png"), file("a.png"), file("x.log")});
    CHECK(OrganizerPlanner().plan(r).operations.size() == OrganizerPlanner().plan(r).operations.size());
    const std::string json = Json::parse(analyze("{\"action\":\"guard\",\"targetBranch\":\"orbithub/x\",\"operations\":[]}")).dump();
    CHECK(json == Json::parse(analyze("{\"action\":\"guard\",\"targetBranch\":\"orbithub/x\",\"operations\":[]}")).dump());
}

// ---------- analyze(): JSON in, JSON out

TEST("analyze never throws and reports errors as JSON") {
    for (const char* bad : {"", "{", "[]", "{\"action\":\"nope\"}", "{\"action\":\"plan\"}"}) {
        const Json out = Json::parse(analyze(bad));
        CHECK(out.at("status").asString() == "error");
        CHECK(out.at("error").at("code").asString() == "VALIDATION_ERROR");
    }
}

TEST("analyze guard action applies the same rules") {
    const Json main = Json::parse(analyze("{\"action\":\"guard\",\"targetBranch\":\"main\",\"operations\":[]}"));
    CHECK(main.at("error").at("code").asString() == "PROTECTED_BRANCH" && main.at("error").at("httpStatus").asNumber() == 403);
    const Json github = Json::parse(analyze(
        "{\"action\":\"guard\",\"targetBranch\":\"orbithub/x\",\"operations\":[{\"type\":\"create\",\"path\":\".github/a.yml\",\"content\":\"x\"}]}"));
    CHECK(github.at("error").at("code").asString() == "PROTECTED_PATH");
}

TEST("Arabic text, quotes and newlines survive as valid JSON") {
    PlanRequest r = request({file("logo.png"), file("README.md")});
    r.files["README.md"] = "# \"مرحبا\"\n![شعار](./logo.png)\t😀\n";
    Plan plan = OrganizerPlanner().plan(r);
    const std::string wire = find(plan, "update:README.md")->toJson().dump();
    CHECK(Json::parse(wire).at("before").asString() == r.files["README.md"]);
    CHECK(wire.find('\n') == std::string::npos);
}

TEST("hostile README with a huge whitespace run is handled quickly") {
    PlanRequest r = request({file("logo.png"), file("README.md")});
    r.files["README.md"] = "<img src" + std::string(2 * 1024 * 1024, ' ') + "= \"logo.png\"> ](./logo.png)";
    Plan plan = OrganizerPlanner().plan(r);
    CHECK(find(plan, "update:README.md") != nullptr);
}

TEST("the example request from examples/ gives the expected changes") {
    const char* text =
        "{\"action\":\"plan\",\"owner\":\"o\",\"repo\":\"r\",\"baseBranch\":\"main\",\"baseSha\":\"f29978d0\",\"uniqueId\":\"abcdef12\",\"now\":1795528800,"
        "\"tree\":[{\"path\":\"logo.png\",\"type\":\"blob\",\"sha\":\"s1\"},{\"path\":\".env\",\"type\":\"blob\",\"sha\":\"s2\"}]}";
    const Json out = Json::parse(analyze(text));
    CHECK(out.at("status").asString() == "ok");
    CHECK(out.at("plan").at("summary").at("movedCount").asNumber() == 1);
    CHECK(out.at("plan").at("summary").at("deletedCount").asNumber() == 1);
}

// ---------- LinkChecker

TEST("links are rewritten relative to the file that holds them") {
    const LinkChecker links({{"logo.png", "assets/logo.png"}, {"my report.pdf", "docs/my report.pdf"}});
    CHECK(links.rewrite("README.md", "![a](./logo.png \"t\") [b](my%20report.pdf#p2)") ==
          "![a](assets/logo.png \"t\") [b](docs/my%20report.pdf#p2)");
    CHECK(links.rewrite("README.md", "[b](<my report.pdf>)\n[id]: logo.png\n") == "[b](<docs/my%20report.pdf>)\n[id]: assets/logo.png\n");
    CHECK(links.rewrite("web/index.html", "<img src='../logo.png?v=1'>") == "<img src='../assets/logo.png?v=1'>");
    CHECK(links.rewrite("docs/README.md", "![a](../logo.png) ![r](/logo.png)") == "![a](../assets/logo.png) ![r](/assets/logo.png)");
}

TEST("links that cannot be verified are left exactly as written") {
    const LinkChecker links({{"logo.png", "assets/logo.png"}});
    for (const char* text : {"![x](https://a.io/logo.png)", "![x](//cdn/logo.png)", "![x](missing.png)", "![x](../logo.png)", "![x](Logo.png)",
                             "`![x](logo.png)`", "```\n![x](logo.png)\n```\n", "logo.png", "![x](logo.png.bak)", "![x](logo.png"})
        CHECK(links.rewrite("README.md", text) == text);
    CHECK(links.rewrite("web/page.html", "<img src=\"logo.png\">") == "<img src=\"logo.png\">");  // means web/logo.png
    CHECK(links.rewrite("page.html", "<img src=\"/logo.png\">") == "<img src=\"/logo.png\">");
}

TEST("nested README files are checked too") {
    PlanRequest r = request({file("logo.png"), file("README.md"), file("sub/README.md")});
    r.files["README.md"] = "x";
    r.files["sub/README.md"] = "![l](../logo.png)";
    Plan plan = OrganizerPlanner().plan(r);
    CHECK(find(plan, "update:sub/README.md")->toJson().at("content").asString() == "![l](../assets/logo.png)");
}

// ---------- GitignoreGenerator (Strategy)

TEST("each ignore strategy contributes only when its stack is present") {
    const GitignoreGenerator generator;
    const std::string python = generator.create({"Python"}, {});
    CHECK(python.find("__pycache__/") != std::string::npos && python.find(".DS_Store") != std::string::npos);
    CHECK(python.find("node_modules/") == std::string::npos && python.find("*.class") == std::string::npos);
}

TEST("an existing .gitignore keeps its lines and keeps the env example visible") {
    const GitignoreGenerator generator;
    const std::string out = generator.extend("secret/\r\n*.log\r\n", {"*.log", ".env.*"});
    CHECK(out.find("secret/") == 0 && out.find(".env.*\n!.env.example\n") != std::string::npos);
    CHECK(out.find("*.log") == out.rfind("*.log"));
    CHECK(generator.extend("*.log\n", {"*.log"}) == "*.log\n");
}

// ---------- edge cases

TEST("files that differ only in letter case do not break the plan") {
    PlanRequest r = request({file("a.png"), file("A.png"), file("README.md"), file(".gitignore")});
    r.files["README.md"] = "";
    Plan plan = OrganizerPlanner().plan(r);
    CHECK(plan.executable() && plan.operations.size() == 1 && !plan.warnings.empty());
}

TEST("existing folders keep their spelling and a file named like the folder blocks the move") {
    PlanRequest r = request({file("a.png"), file("Assets/b.png"), file("docs"), file("c.pdf"), file("README.md")});
    r.files["README.md"] = "";
    Plan plan = OrganizerPlanner().plan(r);
    CHECK(find(plan, "move:Assets/a.png") != nullptr);
    CHECK(find(plan, "move:docs/c.pdf") == nullptr);
}

TEST("symbolic links are never moved or rewritten") {
    PlanRequest r = request({file("a.png", "120000"), file("b.png"), file("README.md", "120000"), file(".gitignore", "120000"), file("x.log")});
    Plan plan = OrganizerPlanner().plan(r);
    CHECK(find(plan, "move:assets/a.png") == nullptr && find(plan, "update:README.md") == nullptr && find(plan, "update:.gitignore") == nullptr);
}

TEST("env templates are kept") {
    for (const char* name : {".env.example", ".env.sample", ".env.template", "api/.env.local.example"}) CHECK(!SecretRule().matches(file(name)));
    CHECK(SecretRule().matches(file(".env.production")));
}

TEST("guard rejects git internals, shared sources and forced updates") {
    Guard guard;
    CHECK_THROWS(guard.checkOne(CreateOperation(".git/config", "x", "r")), InvalidInputError);
    CHECK_THROWS(guard.checkOne(CreateOperation("a/.GIT/x", "x", "r")), InvalidInputError);
    std::vector<std::unique_ptr<Operation>> twice;
    twice.push_back(std::make_unique<MoveOperation>("a.png", "assets/a.png", "s", "100644", "r"));
    twice.push_back(std::make_unique<MoveOperation>("a.png", "docs/a.png", "s", "100644", "r"));
    CHECK_THROWS(guard.checkOperations(twice), InvalidInputError);
    const Json forced = Json::parse(analyze(R"({"action":"guard","targetBranch":"orbithub/x","force":true,"operations":[]})"));
    CHECK(forced.at("error").at("code").asString() == "FORCE_NOT_ALLOWED");
}

TEST("out of range numbers are rejected, not converted") {
    for (const char* now : {"1e300", "-5", "1e999"}) {
        const std::string text = std::string(R"({"action":"plan","owner":"o","repo":"r","baseBranch":"main","baseSha":"f29978d0","uniqueId":"abcdef","tree":[],"now":)") + now + "}";
        CHECK(Json::parse(analyze(text)).at("status").asString() == "error");
    }
}

int main() {
    int failures = 0;
    for (const auto& test : allTests()) {
        try {
            test.body();
            std::cout << "  ok    " << test.name << "\n";
        } catch (const Failed& f) {
            ++failures;
            std::cout << "  FAIL  " << test.name << "\n        " << f.what << "\n";
        } catch (const std::exception& e) {
            ++failures;
            std::cout << "  FAIL  " << test.name << "\n        " << e.what() << "\n";
        }
    }
    std::cout << "\n" << (allTests().size() - failures) << " of " << allTests().size() << " tests passed\n";
    return failures == 0 ? 0 : 1;
}

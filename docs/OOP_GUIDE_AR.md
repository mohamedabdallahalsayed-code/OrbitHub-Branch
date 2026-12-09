# دليل الـ OOP في OrbitHub Branch

الدليل ده بيشرح الـ OOP **من كود المشروع نفسه**. كل مقتطف كود هنا منقول من الملفات، ومعاه المسار وأرقام السطور في نفس نسخة المشروع.

> **ملحوظة أسماء:** الكلاسات اسمها `MoveOperation` و `DeleteOperation` و `CreateOperation` و `UpdateOperation`. مفيش حاجة في الكود اسمها `MoveOp` أو `DeleteOp`. لو الدكتور أو الخطة قالوا `MoveOp` فالمقصود `MoveOperation`.

## المحتويات

1. [معمارية المشروع](#1-معمارية-المشروع)
2. [الكلاسات المهمة في C++](#2-الكلاسات-المهمة-في-c)
3. [المفاهيم الأربعة](#3-المفاهيم-الأربعة)
4. [مفاهيم تصميم إضافية](#4-مفاهيم-تصميم-إضافية)
5. [Design Patterns](#5-design-patterns)
6. [طبقة TypeScript](#6-طبقة-typescript)
7. [مثال كامل من أوله لآخره](#7-مثال-كامل-من-أوله-لآخره)
8. [أسئلة الدكتور المتوقعة وإجاباتها](#8-أسئلة-الدكتور-المتوقعة-وإجاباتها)
9. [تمارين](#9-تمارين)
10. [إزاي أشرح الجزء بتاعي للدكتور في 3-5 دقائق؟](#10-إزاي-أشرح-الجزء-بتاعي-للدكتور-في-3-5-دقائق)

## 1. معمارية المشروع

```mermaid
flowchart LR
    U[User] -->|owner, repo| TS[TypeScript]
    TS <-->|GitHub API| GH[(GitHub)]
    TS -->|JSON request| CPP[C++ engine]
    CPP -->|JSON plan| TS
    TS -->|preview| U
    U -->|confirm| TS
    TS -->|branch + Pull Request| GH
```

**ليه C++ للتخطيط؟** خطة الفريق إن C++ بـ OOP هو "العقل": بياخد القرارات كـ pure function، من غير network ولا قراءة ملفات، علشان يتجرب بسهولة ويتحول بعدين لـ WebAssembly.

**ليه TypeScript لـ GitHub؟** GitHub ليه مكتبة رسمية (Octokit) جاهزة في JavaScript، والتعامل مع الشبكة والـ async فيها أسهل.

**C++ بيستقبل إيه؟** JSON فيه `owner`, `repo`, `baseBranch`, `baseSha`, `uniqueId`, `now`, `tree[]`, `files`, `options.exclude`.

**بيرجّع إيه؟** واحد من تلاتة: `ok` ومعاه `plan`، أو `needs_files` (محتاج محتوى ملفات)، أو `error`.

**إزاي بيتكلموا؟** TypeScript بيشغّل `branch.exe` كـ process، ويكتب الطلب على stdin ويقرا الرد من stdout:

`ts/src/modules/branch/core/CoreClient.ts` (سطر 29):

```ts
const child = spawn(this.executable, ['-', '--json'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
```

**فايدة الفصل:** كل جزء يتغير ويتجرب لوحده. C++ يتختبر من غير GitHub، و TypeScript يتختبر بـ core وهمي.

المدخل الوحيد لـ C++ دالة واحدة:

`cpp/src/analyze.hpp` (سطر 14):

```cpp
std::string analyze(const std::string& jsonText);
```

## 2. الكلاسات المهمة في C++

خريطة سريعة:

| الكلاس | الملف | وظيفته باختصار |
| --- | --- | --- |
| `Operation` وأبناؤه | `cpp/src/operations.hpp` | تغيير واحد في المستودع |
| `FileRule` وأبناؤه | `cpp/src/rules.hpp` | قرار لكل نوع ملف |
| `FileClassifier` | `cpp/src/rules.hpp` | يختار القاعدة المناسبة |
| `OrganizerPlanner` | `cpp/src/organizer_planner.cpp` | يبني الخطة |
| `LinkChecker` | `cpp/src/link_checker.cpp` | يعدل الروابط |
| `GitignoreGenerator` و `IgnoreStrategy` | `cpp/src/gitignore.hpp` | يولّد `.gitignore` |
| `RepoTree` | `cpp/src/repo_tree.hpp` | نسخة المستودع في الذاكرة |
| `Guard` | `cpp/src/guard.hpp` | قواعد الأمان |
| `BranchError` وأبناؤه | `cpp/src/errors.hpp` | الأخطاء |

`paths.hpp` و `stack.hpp` و `readme_template.hpp` فيهم **دوال حرة** مش كلاسات (زي `isValidPath` و `detectStack` و `starterReadme`)، لأنهم مبيحتفظوش بأي حالة.

### 2.1 `Operation`

- **المشكلة:** الخطة فيها أنواع تغييرات مختلفة، ومحتاجين نتعامل معاها كلها بنفس الطريقة.
- **البيانات:** `path_` و `reason_` (private).
- **أهم الدوال:** `kind()` و `apply()` و `addDetails()` (pure virtual)، و `key()` و `toJson()` (مشتركين).

`cpp/src/operations.hpp` (سطور 11-41):

```cpp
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

```

- **بيتعامل مع:** `RepoTree` (في `apply`) و `Json` (في `toJson`).
- **مكانه في التنفيذ:** `OrganizerPlanner::plan` بيعمل العمليات، و `Guard` بيفحصها، وبعدين `apply` على النسخة، وفي الآخر `analyze` بيحولها JSON.
- **ليه كلاس مش `main.cpp`؟** لو في `main.cpp` هيبقى عندك `if` على النوع في كل مكان.

### 2.2 `MoveOperation`

بيضيف `from_` و `sha_` و `mode_`. الـ `sha` معناه إن النقل بيستخدم نفس محتوى الملف من غير رفعه تاني.

`cpp/src/operations.hpp` (سطور 50-56):

```cpp
void apply(RepoTree& tree) const override {
    if (tree.hasIgnoringCase(path())) throw InvalidInputError("move target already exists: " + path());
    TreeEntry entry = tree.get(from_);
    tree.remove(from_);
    entry.path = path();
    tree.add(entry);
}
```

### 2.3 `DeleteOperation`

بيضيف `sha_` و `isSecret_`. دالة `isSecret()` بيستخدمها `Guard` علشان يسمح بمسح `.env`، والـ planner علشان يضيف تحذير الـ revoke.

`cpp/src/operations.hpp` (سطور 68-75):

```cpp
class DeleteOperation : public Operation {
public:
    DeleteOperation(std::string path, std::string sha, bool isSecret, std::string reason)
        : Operation(std::move(path), std::move(reason)), sha_(std::move(sha)), isSecret_(isSecret) {}

    std::string kind() const override { return "delete"; }
    bool isSecret() const { return isSecret_; }

```

### 2.4 `CreateOperation` و `UpdateOperation`

`CreateOperation` فيه `content_` و `mode_`، و `apply` بتاعه بيرفض لو الملف موجود. `UpdateOperation` فيه كمان `before_` (المحتوى القديم) علشان الواجهة تقدر تعرض الفرق.

`cpp/src/operations.hpp` (سطور 113-134):

```cpp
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
```

### 2.5 `FileRule` وأبناؤه

- **المشكلة:** كل نوع ملف ليه قرار مختلف.
- **أهم الدوال:** `matches(file)` و `decide(file, tree)`.
- **الناتج:** `struct Decision` فيه `operation` و `suggestion` و `ignorePattern` و `warning`.

`cpp/src/rules.hpp` (سطور 21-26):

```cpp
class FileRule {
public:
    virtual ~FileRule() = default;
    virtual bool matches(const TreeEntry& file) const = 0;
    virtual Decision decide(const TreeEntry& file, const RepoTree& tree) const = 0;
};
```

الأبناء: `SecretRule`، و `JunkRule`، و `RootFileRule` (ومنه `AssetRule` و `DocumentRule`)، و `CodeRule`.

`RootFileRule` بيجمع المنطق المشترك للصور والمستندات، والابن بيحدد بس: أنهي ملفات، وأنهي فولدر، وإيه السبب:

`cpp/src/rules.hpp` (سطور 84-89):

```cpp
class AssetRule : public RootFileRule {
protected:
    bool accepts(const std::string& path) const override { return isImage(path); }
    std::string folder() const override { return "assets"; }
    std::string reason() const override { return "صورة في الجذر / Image in the root folder"; }
};
```

### 2.6 `FileClassifier`

- **البيانات:** `rules_` وهي `vector<unique_ptr<FileRule>>`.
- **أهم دالة:** `classify()`. أول قاعدة تطابق هي اللي تكسب، علشان كده الترتيب في `defaultRules()` مهم (`SecretRule` الأول).

`cpp/src/rules.hpp` (سطور 122-134):

```cpp
class FileClassifier {
public:
    explicit FileClassifier(std::vector<std::unique_ptr<FileRule>> rules = defaultRules()) : rules_(std::move(rules)) {}

    Decision classify(const TreeEntry& file, const RepoTree& tree) const {
        for (const auto& rule : rules_)
            if (rule->matches(file)) return rule->decide(file, tree);
        return {};
    }

private:
    std::vector<std::unique_ptr<FileRule>> rules_;
};
```

### 2.7 `OrganizerPlanner`

- **المشكلة:** حد لازم ينسق الخطوات كلها.
- **البيانات:** `classifier_` و `gitignore_` و `guard_`.
- **أهم دالة:** `plan(request) const`.

`cpp/src/organizer_planner.hpp` (سطور 46-58):

```cpp
class OrganizerPlanner {
public:
    explicit OrganizerPlanner(FileClassifier classifier = FileClassifier()) : classifier_(std::move(classifier)) {}

    // Throws NeedsFilesError if some file contents are missing, and a BranchError for bad input.
    Plan plan(const PlanRequest& request) const;

private:
    FileClassifier classifier_;
    GitignoreGenerator gitignore_;
    Guard guard_;
};

```

خطوات `plan` بالترتيب في `cpp/src/organizer_planner.cpp`: التحقق من المدخلات، ثم التصنيف، ثم طلب الملفات الناقصة، ثم تعديل الروابط، ثم إنشاء `README.md` و `.gitignore`، ثم الأمان والـ dry-run.

### 2.8 `LinkChecker`

- **المشكلة:** نقل `logo.png` بيكسر الروابط اللي بتشاور عليه.
- **البيانات:** `moves_` (المسار القديم إلى الجديد).
- **أهم الدوال:** `rewrite()` و `canContainLinks()` (static)، و `retarget()` (private).

`cpp/src/link_checker.hpp` (سطور 10-24):

```cpp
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

```

بيعدّل الرابط **فقط** لو بيشاور بالظبط على ملف هيتنقل. الروابط الخارجية والملفات الناقصة والكود جوه code blocks بتفضل زي ما هي.

### 2.9 `GitignoreGenerator` و `IgnoreStrategy`

- **المشكلة:** `.gitignore` بيختلف حسب لغة المشروع.
- **الاستراتيجيات:** `NodeIgnore`, `PythonIgnore`, `CppIgnore`, `JavaIgnore`, `CommonIgnore`.
- **أهم الدوال:** `create()` لملف جديد، و `extend()` لملف موجود (بيحافظ على سطوره).

`cpp/src/gitignore.hpp` (سطور 13-22):

```cpp
class IgnoreStrategy {
public:
    virtual ~IgnoreStrategy() = default;
    virtual std::string title() const = 0;
    virtual bool appliesTo(const Stack& stack) const = 0;
    virtual std::vector<std::string> patterns() const = 0;

protected:
    static bool uses(const Stack& stack, const char* technology) { return std::find(stack.begin(), stack.end(), technology) != stack.end(); }
};
```

`cpp/src/gitignore.hpp` (سطور 31-36):

```cpp
class PythonIgnore : public IgnoreStrategy {
public:
    std::string title() const override { return "Python"; }
    bool appliesTo(const Stack& s) const override { return uses(s, "Python"); }
    std::vector<std::string> patterns() const override { return {"__pycache__/", "*.pyc", ".venv/", "venv/"}; }
};
```

### 2.10 `RepoTree`

- **المشكلة:** محتاجين نجرب العمليات من غير ما نلمس المستودع.
- **البيانات:** `entries_` و `lowered_` و `roots_`، كلهم private.
- **أهم الدوال:** `add`, `remove`, `get`, `has`, `hasIgnoringCase`, `folderName`.

`cpp/src/repo_tree.hpp` (سطور 47-61):

```cpp
    void add(const TreeEntry& entry) {
        if (!entries_.emplace(entry.path, entry).second) throw InvalidInputError("path already exists: " + entry.path);
        lowered_.insert(toLower(entry.path));

        const std::string root = entry.path.substr(0, entry.path.find('/'));
        const bool isFile = root == entry.path && entry.type != "tree";
        roots_.emplace(toLower(root), isFile ? "" : root);
    }

    void remove(const std::string& path) {
        if (entries_.erase(path) == 0) throw InvalidInputError("path not found: " + path);
        lowered_.erase(lowered_.find(toLower(path)));
    }

private:
```

### 2.11 `Guard`

- **المشكلة:** لازم مكان واحد يرفض أي عملية خطيرة.
- **أهم الدوال:** `checkBranch`, `checkOperations`, `checkOne`.

`cpp/src/guard.hpp` (سطور 17-26):

```cpp
void checkBranch(const std::string& name) const {
    const std::string lowered = toLower(name);
    for (const char* protectedName : {"main", "master", "refs/heads/main", "refs/heads/master"})
        if (startsWith(lowered, protectedName)) throw ProtectedBranchError(name);

    std::string shortName = name;
    if (startsWith(shortName, "refs/heads/")) shortName = shortName.substr(11);
    if (!startsWith(shortName, "orbithub/") || shortName.size() <= 9 || !isValidBranchName(shortName))
        throw ProtectedBranchError(name);
}
```

`checkOne` بيستخدم `dynamic_cast` علشان يعرف النوع ويطبق قاعدته. ده **فحص نوع** مش polymorphism.

### 2.12 الأخطاء

`cpp/src/errors.hpp` (سطور 9-20):

```cpp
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
```

`InvalidInputError`, `ProtectedBranchError`, `ProtectedPathError`, `ForceUpdateError`, `UnsafeOperationError` كلهم بيورثوا منه. `NeedsFilesError` **مش** منه لأنه مش فشل، ده طلب بيانات.

## 3. المفاهيم الأربعة

### A. Encapsulation

**المعنى:** البيانات وطريقة التعامل معاها في مكان واحد، والخارج ميقدرش يعدلها إلا من خلال دوال بتحافظ على صحتها.

- `public`: متاح للكل.
- `private`: للكلاس نفسه فقط.
- `protected`: للكلاس وأبنائه. أمثلة: constructor بتاع `Operation`، ودالة `uses()` في `IgnoreStrategy`.

أوضح مثال `RepoTree`:

`cpp/src/repo_tree.hpp` (سطور 62-64):

```cpp
std::map<std::string, TreeEntry> entries_;
std::multiset<std::string> lowered_;        // for case-insensitive lookups
std::map<std::string, std::string> roots_;  // lowercase root name -> folder spelling, "" for a file
```

التلات structures لازم يفضلوا متزامنين. `add` و `remove` بيعدلوهم مع بعض. **لو كانوا public** كان أي كود يضيف في `entries_` وينسى `lowered_`، فيفشل فحص حالة الحروف ويتكتب فوق ملف موجود.

مثال تاني: `LinkChecker::retarget` private لأنها تفصيلة داخلية. و `path_` في `Operation` private ومفيش setter، فالعملية مبتتغيرش بعد إنشائها.

### B. Abstraction

**المعنى:** نعرض "بيعمل إيه" ونخبي "بيعمله إزاي".

**Abstract class:** كلاس فيه على الأقل دالة pure virtual (`= 0`)، ومينفعش تعمل منه object. `Operation` abstract:

`cpp/src/operations.hpp` (سطور 15-17):

```cpp
virtual std::string kind() const = 0;              // "move", "delete", "create", "update"
virtual void apply(RepoTree& tree) const = 0;      // performs the change on the in-memory tree
virtual void addDetails(Json& out) const = 0;      // kind-specific fields of the JSON
```

`OrganizerPlanner` بينادي `op->apply(copy)` من غير ما يعرف إن الـ move معناه `get` ثم `remove` ثم `add`. أمثلة تانية: `FileRule` و `IgnoreStrategy`.

### C. Inheritance

**المعنى:** كلاس (derived) بياخد من كلاس (base) ويضيف أو يغير. العلاقة "**is-a**": الـ `MoveOperation` هو `Operation`.

```mermaid
classDiagram
    class Operation {
        <<abstract>>
        -path_
        -reason_
        +kind()* string
        +apply(RepoTree)* void
        +addDetails(Json)* void
        +toJson() Json
        +key() string
    }
    Operation <|-- MoveOperation
    Operation <|-- DeleteOperation
    Operation <|-- CreateOperation
    Operation <|-- UpdateOperation

    class FileRule {
        <<abstract>>
        +matches(TreeEntry)* bool
        +decide(TreeEntry, RepoTree)* Decision
    }
    FileRule <|-- SecretRule
    FileRule <|-- JunkRule
    FileRule <|-- RootFileRule
    FileRule <|-- CodeRule
    RootFileRule <|-- AssetRule
    RootFileRule <|-- DocumentRule

    class IgnoreStrategy {
        <<abstract>>
        +title()* string
        +appliesTo(Stack)* bool
        +patterns()* vector
    }
    IgnoreStrategy <|-- NodeIgnore
    IgnoreStrategy <|-- PythonIgnore
    IgnoreStrategy <|-- CppIgnore
    IgnoreStrategy <|-- JavaIgnore
    IgnoreStrategy <|-- CommonIgnore

    OrganizerPlanner *-- FileClassifier
    OrganizerPlanner *-- GitignoreGenerator
    OrganizerPlanner *-- Guard
    FileClassifier o-- FileRule
    GitignoreGenerator o-- IgnoreStrategy
    OrganizerPlanner ..> LinkChecker
    OrganizerPlanner ..> RepoTree
```

**ليه العمليات الأربعة بيورثوا من حاجة واحدة؟** كلهم ليهم `path` و `reason`، وكلهم لازم يتطبقوا على الشجرة ويتحولوا JSON.

**Inheritance ضد Composition:** `MoveOperation` **هو** `Operation` (inheritance)، لكن `OrganizerPlanner` **عنده** `Guard` (composition). الـ planner مش نوع من الـ guard.

### D. Polymorphism

**المعنى:** نفس النداء، وسلوك مختلف حسب نوع الـ object الفعلي.

| | Compile-time | Runtime |
| --- | --- | --- |
| القرار بيتاخد | وقت الترجمة | وقت التشغيل |
| الأدوات | overloading و templates | virtual functions |
| مثال هنا | constructors بتاعة `Json` الكتير | `op->apply(tree)` |

- **Virtual function:** دالة بتتنادى حسب النوع الحقيقي للـ object مش نوع المؤشر.
- **Overriding:** الابن بيعيد تعريف virtual function بنفس التوقيع، وبنكتب `override`.
- **Dynamic dispatch:** اختيار الدالة وقت التشغيل (غالباً عن طريق vtable).

أهم سطر في المشروع، الـ dry-run:

`cpp/src/organizer_planner.cpp` (سطر 185):

```cpp
for (const auto& op : plan.operations) op->apply(copy);
```

`op` نوعه `unique_ptr<Operation>`، ومع ذلك بتتنفذ `apply` الصح لكل نوع. وزيها:

`cpp/src/rules.hpp` (سطور 127-128):

```cpp
for (const auto& rule : rules_)
    if (rule->matches(file)) return rule->decide(file, tree);
```

**الفايدة العملية:** لو ضفنا `RenameOperation`، سطر الـ dry-run مش هيتغير.

**بأمانة، أماكن مفيهاش polymorphism:**
- `analyze.cpp` بيعد العمليات بـ `if` على `kind()` علشان الـ summary.
- `Guard::checkOne` بيستخدم `dynamic_cast`.
- التنفيذ على GitHub في `GitDataBranchService` (TypeScript) بيعمل `if` على `op.type`، لأن العمليات هناك بيانات JSON مش objects.

فلو ضفنا نوع عملية جديد، الأماكن دي كمان لازم تتعدل.

## 4. مفاهيم تصميم إضافية

- **Composition:** `OrganizerPlanner` عنده `FileClassifier` و `GitignoreGenerator` و `Guard` كـ members، وبيتمسحوا معاه.
- **Dependency:** `OrganizerPlanner::plan` بيستخدم `LinkChecker` و `RepoTree` كمتغيرات محلية فقط.
- **Separation of concerns:** القواعد تقرر، والعمليات تنفذ، و `Guard` يرفض، والـ planner ينسق، و `analyze.cpp` يترجم JSON.
- **Interfaces and contracts:** الـ abstract classes في C++، و `ICore` و `IAuditRepository` في TypeScript، وعقد JSON في `contract.ts`.
- **Const-correctness:** دالة آخرها `const` مبتعدلش الـ object (`kind() const`, `apply(...) const`)، والـ parameters بتتبعت `const&` علشان منعملش نسخة. لاحظ: `apply` عملية `const` على الـ operation لكنها بتعدل الـ tree.
- **RAII و ownership:** مفيش `new` أو `delete` يدوي. `std::unique_ptr` بيملك الـ object ويمسحه تلقائي، ونقل الملكية بـ `std::move`.
- **Virtual destructor:** لما تمسح object ابن من مؤشر للأب، لازم destructor الأب يكون virtual:

`cpp/src/operations.hpp` (سطر 13):

```cpp
virtual ~Operation() = default;
```

## 5. Design Patterns

**مهم:** الـ design patterns **مش** من أركان الـ OOP الأربعة. هي حلول متكررة بتستخدم الأركان دي.

### Command Pattern

- **المشكلة:** عايزين نمثل "تغيير" كـ object نقدر نخزنه ونفحصه ونعرضه، وبعدين ننفذه.
- **هنا:** `Operation` هو الـ command، و `MoveOperation` وإخواته أوامر محددة، و `apply()` هي التنفيذ.
- **الفصل:** `OrganizerPlanner` بيعمل الأوامر، وبعدين `Guard` يفحصها، وبعدين تتنفذ على `RepoTree`، وبعدين المستخدم يراجعها قبل أي كتابة.
- **بأمانة:** مفيش `undo()`. و `apply()` بتنفذ على النسخة اللي في الذاكرة فقط؛ التنفيذ الحقيقي بيعمله TypeScript من JSON العمليات.

### Strategy Pattern

- **المشكلة:** أكتر من طريقة لنفس المهمة، وعايزين نضيف طرق من غير تعديل المستخدم ليها.
- **هنا:** `GitignoreGenerator` ماسك list من `IgnoreStrategy`، وبيسأل كل واحدة `appliesTo(stack)` وياخد `patterns()`:

`cpp/src/gitignore.hpp` (سطور 80-87):

```cpp
for (const auto& strategy : strategies_) {
    if (!strategy->appliesTo(stack)) continue;
    text += "\n# " + strategy->title() + "\n";
    for (const auto& pattern : strategy->patterns()) {
        text += pattern + "\n";
        written.insert(pattern);
    }
}
```

**علشان تضيف Go مثلاً:**
1. اعمل `class GoIgnore : public IgnoreStrategy`.
2. ضيفه في `defaultIgnoreStrategies()`.
3. ضيف اكتشاف Go في `detectStack()` داخل `stack.hpp`.

`OrganizerPlanner` و `GitignoreGenerator` مش هيتعدلوا.

**ليه أحسن من `if/else` كبيرة؟** كل لغة في كلاس لوحده، تقدر تختبره لوحده، والإضافة مبتكسرش الموجود.

كمان `FileRule` مع `FileClassifier` فكرة Strategy. و `Operation::toJson()` و `RootFileRule::decide()` أمثلة على **Template Method**: الخطوات ثابتة في الأب، والابن بيكمل جزء.

## 6. طبقة TypeScript

| الكلاس | الملف | وظيفته |
| --- | --- | --- |
| `PlanService` | `ts/src/modules/branch/planner/PlanService.ts` | يجيب البيانات ويطلب الخطة من الـ core |
| `CoreProcessClient` (بينفذ `ICore`) | `ts/src/modules/branch/core/CoreClient.ts` | يشغل C++ ويتحقق من الرد |
| `BranchSafetyGuard` | `ts/src/modules/branch/guards/BranchSafetyGuard.ts` | فحص تاني قبل الكتابة |
| `GitDataBranchService` | `ts/src/modules/branch/engine/GitDataBranchService.ts` | الفرع والـ commit والـ PR والـ rollback |
| `WriteThrottler` | `ts/src/modules/branch/engine/WriteThrottler.ts` | يهدّي طلبات الكتابة |
| `AuditLoggerService` | `ts/src/modules/branch/audit/AuditLoggerService.ts` | السجل |
| `BranchWorkflow` | `ts/src/modules/branch/BranchWorkflow.ts` | تنفيذ ثم تسجيل |
| `GitHubAppAuthService` | `ts/src/modules/branch/auth/GitHubAppAuthService.ts` | token محدود |

**Dependency Injection:** الكلاس بياخد اللي محتاجه في الـ constructor بدل ما يعمله بنفسه:

`ts/src/modules/branch/BranchModule.ts` (سطور 33-35):

```ts
const audit = await AuditLoggerService.create();
const workflow = new BranchWorkflow(new GitDataBranchService(guard), audit);
return new BranchModule(guard, new GitHubAppAuthService(), new PlanService(core), workflow, audit);
```

**Interface وبديلين:** `IAuditRepository` بينفذه `PostgresAuditRepository` و `InMemoryAuditRepository`، و `AuditLoggerService` مبيفرقش بينهم. ده polymorphism في TypeScript.

**Inheritance هنا:** كل أخطاء `BranchErrors.ts` بتورث من `BranchModuleError`.

**فرق مهم:** إن TypeScript و C++ منفصلين ده **architecture** مش inheritance. مفيش كلاس TypeScript بيورث من كلاس C++، بينهم JSON بس. و TypeScript **مبيقررش** أي ملف يتنقل؛ الـ guard بتاعه بيكرر قواعد الأمان فقط علشان خطة مزورة متتنفذش.

## 7. مثال كامل من أوله لآخره

مستودع فيه: `debug.log`, `logo.png`, `report.pdf`, `index.ts`, `.env`, `README.md` (فيه رابط للصورة).

| # | الخطوة | فين | الحالة |
| --- | --- | --- | --- |
| 1 | TypeScript يستقبل `owner` و `repo` | `api/branch/preview.ts` أو `cli.ts` | ✅ اتجرب |
| 2 | يجيب token ويقرا المستودع | `GitHubAppAuthService`, `PlanService` | ✅ محتاج إعداد GitHub App |
| 3 | يثبّت `baseSha` ويقرا الشجرة من نفس الـ commit | `PlanService.createPlan` | ✅ اتجرب |
| 4 | يبعت JSON لـ C++ (ولو طلب `README.md` يبعته) | `CoreProcessClient` | ✅ اتجرب |
| 5 | `FileClassifier` يصنف: `.env` و `debug.log` حذف، الصورة والـ PDF نقل، `index.ts` اقتراح | `rules.hpp` | ✅ |
| 6 | `OrganizerPlanner` يبني الخطة | `organizer_planner.cpp` | ✅ |
| 7 | تتعمل `Operation` objects | `operations.hpp` | ✅ |
| 8 | `Guard` يفحص، و `RepoTree` يحاكي | `guard.hpp`, `repo_tree.hpp` | ✅ |
| 9 | الخطة ترجع لـ TypeScript | `contract.ts` يتحقق منها | ✅ |
| 10 | المستخدم يشوف الـ preview | CLI أو API | ✅ اتجرب على GitHub حقيقي |
| 11 | بعد الموافقة: blobs ثم tree ثم commit ثم branch | `GitDataBranchService.executePlan` | 🧪 mock فقط |
| 12 | فتح Pull Request | نفس الدالة | 🧪 mock فقط |

تتبع `logo.png`: `AssetRule` يطابقه، فيعمل `MoveOperation("logo.png", "assets/logo.png")`، و `Guard` يوافق، و `apply` تنقله في `RepoTree`، و `LinkChecker` يعدل رابط `README.md`، و `toJson` يطلع `"type":"move"`، وفي التنفيذ TypeScript يعمل في الـ tree مدخلين: المسار الجديد بنفس الـ `sha`، والقديم بـ `sha: null`.

## 8. أسئلة الدكتور المتوقعة وإجاباتها

**1. يعني إيه OOP؟**
تنظيم البرنامج حوالين objects فيها بيانات وسلوك، بأربع أركان: encapsulation, abstraction, inheritance, polymorphism.

**2. يعني إيه class؟**
قالب بيحدد البيانات والدوال. مثال: `RepoTree`.

**3. يعني إيه object؟**
نسخة فعلية من الـ class. `RepoTree copy(entries);` object.

**4. يعني إيه encapsulation؟**
البيانات private، والتعديل من خلال دوال بتحافظ على صحتها.

**5. استخدمته فين؟**
`RepoTree` في `cpp/src/repo_tree.hpp`: التعديل بـ `add` و `remove` فقط.

**6. يعني إيه abstraction؟**
نتعامل مع "بيعمل إيه" من غير "إزاي". الـ planner بينادي `apply()` بس.

**7. يعني إيه abstract class؟**
كلاس فيه pure virtual function ومينفعش تعمل منه object. زي `Operation` و `FileRule` و `IgnoreStrategy`.

**8. يعني إيه inheritance؟**
كلاس بياخد خصائص كلاس تاني بعلاقة is-a.

**9. مستخدم فين؟**
العمليات الأربعة من `Operation`، والقواعد من `FileRule`، والاستراتيجيات من `IgnoreStrategy`، والأخطاء من `BranchError`.

**10. يعني إيه polymorphism؟**
نفس النداء بسلوك مختلف حسب النوع الحقيقي.

**11. فين runtime polymorphism؟**
`op->apply(copy)` في `organizer_planner.cpp`، و `rule->matches/decide` في `FileClassifier`، و `strategy->appliesTo` في `GitignoreGenerator`.

**12. الفرق بين overloading و overriding؟**
Overloading: نفس الاسم بـ parameters مختلفة، ويتحدد وقت الترجمة. Overriding: الابن يعيد تعريف virtual function بنفس التوقيع، ويتحدد وقت التشغيل.

**13. يعني إيه virtual function؟**
دالة بيتم اختيارها حسب نوع الـ object الفعلي حتى لو المؤشر من نوع الأب.

**14. ليه virtual destructor؟**
علشان لما نمسح الابن من `unique_ptr<Operation>` يتنفذ destructor الابن كمان، وإلا undefined behavior.

**15. يعني إيه composition؟**
كلاس عنده objects من كلاسات تانية. `OrganizerPlanner` عنده `Guard`.

**16. الفرق بين inheritance و composition؟**
Inheritance: "هو نوع من". Composition: "عنده".

**17. يعني إيه Command Pattern؟**
تمثيل الطلب كـ object ينفذ بعدين.

**18. ليه استخدمته؟**
علشان الخطة تتعرض وتتفحص وتتجرب قبل التنفيذ.

**19. يعني إيه Strategy Pattern؟**
عائلة خوارزميات خلف interface واحد، تتبدل أو تتضاف من غير تعديل المستخدم.

**20. ليه أحسن من if/else هنا؟**
كل لغة لوحدها، وإضافة لغة = كلاس جديد وسطر في `defaultIgnoreStrategies()` واكتشافها في `detectStack()`.

**21. ليه C++ و TypeScript مع بعض؟**
C++ للقرارات بـ OOP نقي، و TypeScript للتعامل مع GitHub. بينهم JSON.

**22. `RepoTree` مفيد في إيه؟**
نسخة في الذاكرة نجرب عليها العمليات ونكتشف التعارض قبل أي كتابة.

**23. يعني إيه dry-run؟**
تنفيذ تجريبي من غير تأثير حقيقي.

**24. إزاي بتحموا `main`؟**
الكتابة على `orbithub/*` فقط، و `Guard::checkBranch` و `assertSafeTargetBranch` بيرفضوا غير كده، ومفيش force update، والدمج بإيد المستخدم.

**25. لو ضفتوا نوع عملية جديد؟**
كلاس جديد يورث `Operation`. سطر الـ dry-run مش هيتغير، لكن `readOperation` و الـ summary في `analyze.cpp` و `Guard::checkOne` و `contract.ts` والتنفيذ في `GitDataBranchService` لازم يتعدلوا.

**26. يعني إيه RAII؟**
المورد مربوط بعمر الـ object. `unique_ptr` بيمسح لوحده.

**27. `const` بعد اسم الدالة معناها إيه؟**
الدالة مبتعدلش أعضاء الـ object.

**28. ليه `unique_ptr` مش objects عادية في الـ vector؟**
لو خزنّا `Operation` by value هيحصل slicing، وأصلاً مينفعش لأنه abstract.

**29. لو الدالة مش virtual وناديتها من مؤشر الأب؟**
هتتنفذ نسخة الأب (static binding).

**30. إيه أضعف حتة في المشروع؟**
الـ API مفيهوش authentication، والكتابة على GitHub متجربة بـ mock فقط.

## 9. تمارين

1. دور على الكلاس الـ abstract اللي بيمثل العملية.
2. حدد كلاس ابن منه.
3. دور على دالة virtual معمول لها override.
4. هات مثال encapsulation.
5. اشرح الـ planner بيعتمد على مين.
6. في مستودع فيه `main.py` بس، أنهي Gitignore strategies هتشتغل؟
7. تتبع حذف `debug.log` من الأول لحد المحاكاة.
8. (عملي) غيّر `override` في `PythonIgnore::title` لاسم دالة غلط `titel`، وابني المشروع. إيه اللي هيحصل؟ ورجّع التغيير.

### الإجابات

1. `Operation` في `cpp/src/operations.hpp`.
2. `MoveOperation` (أو أي واحد من الأربعة).
3. `apply` في `DeleteOperation`: `tree.remove(path())`.
4. `RepoTree` وأعضاؤه الـ private.
5. `FileClassifier` و `GitignoreGenerator` و `Guard` (members)، و `LinkChecker` و `RepoTree` (محلي).
6. `PythonIgnore` و `CommonIgnore`.
7. `JunkRule::matches` ثم `decide` يعمل `DeleteOperation`، ثم تتحط في `deletions`، ثم `Guard::checkOne` يتأكد إنه junk، ثم `apply` تنادي `RepoTree::remove`.
8. error من الـ compiler: الدالة متعلمة `override` ومفيش دالة virtual بالاسم ده في الأب، وكمان الكلاس هيفضل abstract. ده سبب كتابة `override`.

## 10. إزاي أشرح الجزء بتاعي للدكتور في 3-5 دقائق؟

> "المشروع اسمه OrbitHub، وجزء Branch بينظم ملفات أي مستودع على GitHub: الصور تروح `assets/` والمستندات `docs/`، والملفات المؤقتة وملفات `.env` تتمسح، والروابط تتعدل. أهم قاعدة: مبنكتبش على `main` أبداً. كل التغييرات في فرع `orbithub/` ومعاها Pull Request، وصاحب المستودع هو اللي يقرر.
>
> المعمارية جزئين. TypeScript بيكلم GitHub، و C++ بياخد القرارات. بينهم JSON: بنبعت قائمة الملفات، وبيرجع خطة. اخترنا C++ للتخطيط علشان خطة الفريق إن العقل يكون pure functions بتصميم OOP، يتجرب من غير شبكة.
>
> في الـ OOP: عندنا `Operation` وهو abstract class، وبيورث منه `MoveOperation` و `DeleteOperation` و `CreateOperation` و `UpdateOperation`. في الـ dry-run بننادي `apply` على مؤشر للأب، وكل نوع ينفذ بطريقته، وده runtime polymorphism. والـ encapsulation في `RepoTree`: بياناته private ومبتتعدلش غير بـ `add` و `remove`.
>
> استخدمنا Command Pattern في العمليات، علشان نعرض الخطة ونفحصها قبل التنفيذ. و Strategy Pattern في `GitignoreGenerator`: كل لغة ليها كلاس.
>
> مثال: مستودع فيه `logo.png` و `.env`. `FileClassifier` بيسأل القواعد، فالصورة تطلع move، و `.env` يطلع delete مع تحذير إن المفتاح لازم يتعمل له revoke لأنه فاضل في history. `Guard` يفحص، و `RepoTree` يحاكي، والمستخدم يشوف الـ preview.
>
> الحماية: `Guard` في C++ ونسخة تانية في TypeScript بيرفضوا `main` و `.github` ونقل الكود، ولو `main` اتغير بعد الـ preview التنفيذ بيترفض.
>
> الحدود: الـ preview اتجرب على GitHub حقيقي، أما إنشاء الفرع والـ PR فمتجربين بمحاكاة، ولسه مفيش تسجيل دخول للـ API."

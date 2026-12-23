#include <iostream>
#include <string>
#include <vector>

#include "BranchRules.hpp"
#include "ChangeRules.hpp"

// هنا البرنامج بيجهز أدوات القراءة والطباعة والنصوص والقوائم، وبيضم قواعد الفروع والعمليات.

namespace {

bool readLine(std::string& text) {
    if (!std::getline(std::cin, text)) return false;
    if (!text.empty() && text.back() == '\r') text.pop_back();
    return true;
}

// الفقرة دي بتقرأ سطرًا واحدًا من الطلب، وبتشيل علامة نهاية السطر الخاصة بـ Windows لو ظهرت.

std::vector<std::string> splitTabs(const std::string& text) {
    std::vector<std::string> fields;
    std::size_t start = 0;
    while (true) {
        const std::size_t tab = text.find('\t', start);
        fields.push_back(text.substr(start, tab == std::string::npos ? std::string::npos : tab - start));
        if (tab == std::string::npos) return fields;
        start = tab + 1;
    }
}

// الفقرة دي بتقسم صف العملية عند كل Tab، عشان نوع العملية والمسارات والحساسية يبقوا خانات منفصلة.

void printError(const std::string& code, int status, const std::string& message) {
    std::cout << "ERROR\t" << code << '\t' << status << '\t' << message << '\n';
}

// الفقرة دي بتوحّد شكل رسالة الرفض اللي C++ بيرجعها إلى TypeScript.

int readCount(const std::string& text) {
    if (text.empty()) return -1;
    int count = 0;
    for (char digit : text) {
        if (digit < '0' || digit > '9' || count > 200000) return -1;
        count = count * 10 + digit - '0';
    }
    return count <= 200000 ? count : -1;
}

// الفقرة دي بتتأكد إن عدد العمليات مكتوب بأرقام وإنه داخل الحد المسموح.

}

// انتهت هنا الدوال المساعدة الخاصة بملف main.cpp.

int main(int argc, char** argv) {
    if (argc > 1 && std::string(argv[1]) == "--demo") {
        std::cout << (branch::BranchRules::allowsBranch("orbithub/demo") ? "OK\n" : "ERROR\n");
        return 0;
    }

    // ده مسار تجربة يدوي؛ التشغيل العادي بيتخطاه وبيقرأ طلب TypeScript.

    std::string branchName;
    std::string forceText;
    std::string countText;
    if (!readLine(branchName) || !readLine(forceText) || !readLine(countText)) {
        printError("VALIDATION_ERROR", 400, "Incomplete request.");
        return 0;
    }

    // هنا البرنامج بيقرأ بيانات رأس الطلب، ويرفضه لو أي سطر أساسي ناقص.
    if (!branch::BranchRules::allowsBranch(branchName)) {
        printError("PROTECTED_BRANCH", 403, "Only orbithub/* branches can be written.");
        return 0;
    }

    // هنا بيتأكد إن التغييرات هتكون على فرع مسموح، مش على فرع محمي.
    if (forceText == "1") {
        printError("FORCE_NOT_ALLOWED", 403, "Force updates are never allowed.");
        return 0;
    }

    // هنا بيرفض التحديث بالقوة؛ الطلب العادي بيبعت صفر ويكمل.

    const int count = readCount(countText);
    if (count < 0) {
        printError("VALIDATION_ERROR", 400, "Invalid operation count.");
        return 0;
    }

    // هنا بيتحقق من العدد قبل ما يقرر كام صف عملية هيقرأ.

    std::vector<branch::Change> changes;
    for (int i = 0; i < count; ++i) {
        std::string line;
        if (!readLine(line)) {
            printError("VALIDATION_ERROR", 400, "Incomplete operation list.");
            return 0;
        }
        const std::vector<std::string> fields = splitTabs(line);
        if (fields.size() != 4) {
            printError("VALIDATION_ERROR", 400, "Invalid operation row.");
            return 0;
        }
        changes.push_back({fields[0], fields[1], fields[2], fields[3] == "1"});
    }

    // هنا بيقرأ كل عملية، يتأكد إن صفها فيه أربع خانات، ويجمعها في قائمة changes.

    const branch::CheckResult result = branch::ChangeRules().check(changes);
    if (result.allowed) std::cout << "OK\n";
    else printError(result.code, result.status, result.message);
    return 0;
}

// الفقرة الأخيرة بتسلم القائمة لقواعد ChangeRules، وبترجع OK أو تفاصيل الرفض.

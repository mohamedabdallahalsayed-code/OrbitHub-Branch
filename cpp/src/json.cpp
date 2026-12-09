#include "json.hpp"

#include <cmath>
#include <cstdio>
#include <cstdlib>

namespace branch {

namespace {

const Json kNull;

class Parser {
public:
    explicit Parser(const std::string& s) : s_(s) {}

    Json parseDocument() {
        Json v = parseValue();
        skipWs();
        if (pos_ != s_.size()) fail("unexpected trailing characters");
        return v;
    }

private:
    [[noreturn]] void fail(const std::string& m) const {
        throw JsonParseError("JSON error at offset " + std::to_string(pos_) + ": " + m);
    }
    void skipWs() {
        while (pos_ < s_.size() && (s_[pos_] == ' ' || s_[pos_] == '\n' || s_[pos_] == '\t' || s_[pos_] == '\r')) ++pos_;
    }
    char peek() const { return pos_ < s_.size() ? s_[pos_] : '\0'; }
    bool consume(const char* lit) {
        std::size_t n = std::char_traits<char>::length(lit);
        if (s_.compare(pos_, n, lit) == 0) {
            pos_ += n;
            return true;
        }
        return false;
    }

    Json parseValue() {
        if (++depth_ > 200) fail("nesting too deep");
        skipWs();
        Json result;
        char c = peek();
        if (c == '{') result = parseObject();
        else if (c == '[') result = parseArray();
        else if (c == '"') result = Json(parseString());
        else if (consume("true")) result = Json(true);
        else if (consume("false")) result = Json(false);
        else if (consume("null")) result = Json();
        else if (c == '-' || (c >= '0' && c <= '9')) result = parseNumber();
        else fail("unexpected character");
        --depth_;
        return result;
    }

    Json parseObject() {
        Json obj = Json::object();
        ++pos_;  // {
        skipWs();
        if (peek() == '}') {
            ++pos_;
            return obj;
        }
        while (true) {
            skipWs();
            if (peek() != '"') fail("expected string key");
            std::string key = parseString();
            skipWs();
            if (peek() != ':') fail("expected ':'");
            ++pos_;
            obj.set(key, parseValue());
            skipWs();
            if (peek() == ',') {
                ++pos_;
                continue;
            }
            if (peek() == '}') {
                ++pos_;
                return obj;
            }
            fail("expected ',' or '}'");
        }
    }

    Json parseArray() {
        Json arr = Json::array();
        ++pos_;  // [
        skipWs();
        if (peek() == ']') {
            ++pos_;
            return arr;
        }
        while (true) {
            arr.push(parseValue());
            skipWs();
            if (peek() == ',') {
                ++pos_;
                continue;
            }
            if (peek() == ']') {
                ++pos_;
                return arr;
            }
            fail("expected ',' or ']'");
        }
    }

    static void appendUtf8(std::string& out, unsigned cp) {
        if (cp < 0x80) out += static_cast<char>(cp);
        else if (cp < 0x800) {
            out += static_cast<char>(0xC0 | (cp >> 6));
            out += static_cast<char>(0x80 | (cp & 0x3F));
        } else if (cp < 0x10000) {
            out += static_cast<char>(0xE0 | (cp >> 12));
            out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
            out += static_cast<char>(0x80 | (cp & 0x3F));
        } else {
            out += static_cast<char>(0xF0 | (cp >> 18));
            out += static_cast<char>(0x80 | ((cp >> 12) & 0x3F));
            out += static_cast<char>(0x80 | ((cp >> 6) & 0x3F));
            out += static_cast<char>(0x80 | (cp & 0x3F));
        }
    }

    unsigned parseHex4() {
        if (pos_ + 4 > s_.size()) fail("bad \\u escape");
        unsigned v = 0;
        for (int i = 0; i < 4; ++i) {
            char c = s_[pos_++];
            v <<= 4;
            if (c >= '0' && c <= '9') v |= static_cast<unsigned>(c - '0');
            else if (c >= 'a' && c <= 'f') v |= static_cast<unsigned>(c - 'a' + 10);
            else if (c >= 'A' && c <= 'F') v |= static_cast<unsigned>(c - 'A' + 10);
            else fail("bad hex digit");
        }
        return v;
    }

    std::string parseString() {
        ++pos_;  // opening quote
        std::string out;
        while (true) {
            if (pos_ >= s_.size()) fail("unterminated string");
            char c = s_[pos_++];
            if (c == '"') return out;
            if (static_cast<unsigned char>(c) < 0x20) fail("control character in string");
            if (c != '\\') {
                out += c;
                continue;
            }
            if (pos_ >= s_.size()) fail("bad escape");
            char e = s_[pos_++];
            switch (e) {
                case '"': out += '"'; break;
                case '\\': out += '\\'; break;
                case '/': out += '/'; break;
                case 'b': out += '\b'; break;
                case 'f': out += '\f'; break;
                case 'n': out += '\n'; break;
                case 'r': out += '\r'; break;
                case 't': out += '\t'; break;
                case 'u': {
                    unsigned cp = parseHex4();
                    if (cp >= 0xD800 && cp <= 0xDBFF) {
                        // high surrogate: needs a following low surrogate, otherwise U+FFFD
                        if (s_.compare(pos_, 2, "\\u") == 0) {
                            const std::size_t save = pos_;
                            pos_ += 2;
                            const unsigned lo = parseHex4();
                            if (lo >= 0xDC00 && lo <= 0xDFFF) {
                                cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                            } else {
                                pos_ = save;
                                cp = 0xFFFD;
                            }
                        } else {
                            cp = 0xFFFD;
                        }
                    } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
                        cp = 0xFFFD;  // lone low surrogate
                    }
                    appendUtf8(out, cp);
                    break;
                }
                default: fail("unknown escape");
            }
        }
    }

    Json parseNumber() {
        std::size_t start = pos_;
        if (peek() == '-') ++pos_;
        while (pos_ < s_.size() && ((s_[pos_] >= '0' && s_[pos_] <= '9') || s_[pos_] == '.' || s_[pos_] == 'e' ||
                                    s_[pos_] == 'E' || s_[pos_] == '+' || s_[pos_] == '-'))
            ++pos_;
        std::string tok = s_.substr(start, pos_ - start);
        char* end = nullptr;
        double v = std::strtod(tok.c_str(), &end);
        if (end == tok.c_str() || *end != '\0') fail("bad number");
        return Json(v);
    }

    const std::string& s_;
    std::size_t pos_ = 0;
    int depth_ = 0;
};

// Writes a JSON string literal. Always valid JSON: control characters are escaped and any byte
// sequence that is not well-formed UTF-8 (overlong, surrogate, truncated, stray byte) becomes U+FFFD.
void escapeTo(std::string& out, const std::string& s) {
    out += '"';
    std::size_t i = 0;
    while (i < s.size()) {
        const unsigned char c = static_cast<unsigned char>(s[i]);
        if (c < 0x80) {
            switch (c) {
                case '"': out += "\\\""; break;
                case '\\': out += "\\\\"; break;
                case '\n': out += "\\n"; break;
                case '\r': out += "\\r"; break;
                case '\t': out += "\\t"; break;
                case '\b': out += "\\b"; break;
                case '\f': out += "\\f"; break;
                default:
                    if (c < 0x20) {
                        char buf[8];
                        std::snprintf(buf, sizeof buf, "\\u%04x", c);
                        out += buf;
                    } else {
                        out += static_cast<char>(c);
                    }
            }
            ++i;
            continue;
        }
        std::size_t len = 0;
        unsigned cp = 0;
        if (c >= 0xC2 && c <= 0xDF) { len = 2; cp = c & 0x1Fu; }
        else if (c >= 0xE0 && c <= 0xEF) { len = 3; cp = c & 0x0Fu; }
        else if (c >= 0xF0 && c <= 0xF4) { len = 4; cp = c & 0x07u; }
        bool ok = len != 0 && i + len <= s.size();
        for (std::size_t k = 1; ok && k < len; ++k) {
            const unsigned char b = static_cast<unsigned char>(s[i + k]);
            if ((b & 0xC0) != 0x80) ok = false;
            cp = (cp << 6) | (b & 0x3Fu);
        }
        if (ok && ((len == 3 && cp < 0x800) || (len == 4 && cp < 0x10000) || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)))
            ok = false;
        if (ok) {
            out.append(s, i, len);
            i += len;
        } else {
            out += "\xEF\xBF\xBD";  // U+FFFD
            ++i;
        }
    }
    out += '"';
}

}  // namespace

Json Json::array() {
    Json j;
    j.type_ = Type::Array;
    return j;
}
Json Json::object() {
    Json j;
    j.type_ = Type::Object;
    return j;
}
Json Json::parse(const std::string& text) { return Parser(text).parseDocument(); }

const std::string& Json::asString() const {
    if (type_ != Type::String) throw std::logic_error("Json: not a string");
    return str_;
}
double Json::asNumber() const {
    if (type_ != Type::Number) throw std::logic_error("Json: not a number");
    return num_;
}
bool Json::asBool() const {
    if (type_ != Type::Bool) throw std::logic_error("Json: not a bool");
    return bool_;
}
std::string Json::stringOr(const std::string& fallback) const { return type_ == Type::String ? str_ : fallback; }
long long Json::intOr(long long fallback) const {
    // Converting NaN or a huge double to an integer is undefined behaviour.
    const bool usable = type_ == Type::Number && std::fabs(num_) < 9e15;
    return usable ? static_cast<long long>(num_) : fallback;
}
bool Json::boolOr(bool fallback) const { return type_ == Type::Bool ? bool_ : fallback; }

bool Json::contains(const std::string& key) const {
    for (const auto& m : obj_)
        if (m.first == key) return true;
    return false;
}
const Json& Json::at(const std::string& key) const {
    for (const auto& m : obj_)
        if (m.first == key) return m.second;
    return kNull;
}
Json& Json::set(const std::string& key, Json value) {
    if (type_ != Type::Object) throw std::logic_error("Json: not an object");
    for (auto& m : obj_) {
        if (m.first == key) {
            m.second = std::move(value);
            return m.second;
        }
    }
    obj_.emplace_back(key, std::move(value));
    return obj_.back().second;
}
Json& Json::push(Json value) {
    if (type_ != Type::Array) throw std::logic_error("Json: not an array");
    arr_.push_back(std::move(value));
    return arr_.back();
}
const Json::Array& Json::items() const { return arr_; }
const Json::Object& Json::members() const { return obj_; }
std::size_t Json::size() const { return type_ == Type::Array ? arr_.size() : obj_.size(); }

std::string Json::dump(int indent) const {
    std::string out;
    dumpTo(out, indent, 0);
    return out;
}

void Json::dumpTo(std::string& out, int indent, int depth) const {
    auto newline = [&](int d) {
        if (indent < 0) return;
        out += '\n';
        out.append(static_cast<std::size_t>(indent * d), ' ');
    };
    switch (type_) {
        case Type::Null: out += "null"; break;
        case Type::Bool: out += bool_ ? "true" : "false"; break;
        case Type::Number: {
            if (!std::isfinite(num_)) {
                out += "null";  // NaN / Infinity are not valid JSON
            } else if (std::floor(num_) == num_ && std::fabs(num_) < 1e15) {
                out += std::to_string(static_cast<long long>(num_));
            } else {
                char buf[40];
                std::snprintf(buf, sizeof buf, "%.17g", num_);
                out += buf;
            }
            break;
        }
        case Type::String: escapeTo(out, str_); break;
        case Type::Array: {
            if (arr_.empty()) { out += "[]"; break; }
            out += '[';
            for (std::size_t i = 0; i < arr_.size(); ++i) {
                if (i) out += ',';
                newline(depth + 1);
                arr_[i].dumpTo(out, indent, depth + 1);
            }
            newline(depth);
            out += ']';
            break;
        }
        case Type::Object: {
            if (obj_.empty()) { out += "{}"; break; }
            out += '{';
            for (std::size_t i = 0; i < obj_.size(); ++i) {
                if (i) out += ',';
                newline(depth + 1);
                escapeTo(out, obj_[i].first);
                out += indent < 0 ? ":" : ": ";
                obj_[i].second.dumpTo(out, indent, depth + 1);
            }
            newline(depth);
            out += '}';
            break;
        }
    }
}

}  // namespace branch

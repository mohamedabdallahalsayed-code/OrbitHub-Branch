#pragma once
// Minimal JSON value + parser + serializer (no third-party dependency).
#include <cstddef>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace branch {

class JsonParseError : public std::runtime_error {
public:
    explicit JsonParseError(const std::string& m) : std::runtime_error(m) {}
};

class Json {
public:
    enum class Type { Null, Bool, Number, String, Array, Object };
    using Array = std::vector<Json>;
    using Member = std::pair<std::string, Json>;
    using Object = std::vector<Member>;  // keeps insertion order

    Json() = default;
    Json(std::nullptr_t) {}
    Json(bool v) : type_(Type::Bool), bool_(v) {}
    Json(int v) : type_(Type::Number), num_(v) {}
    Json(long long v) : type_(Type::Number), num_(static_cast<double>(v)) {}
    Json(std::size_t v) : type_(Type::Number), num_(static_cast<double>(v)) {}
    Json(double v) : type_(Type::Number), num_(v) {}
    Json(const char* v) : type_(Type::String), str_(v) {}
    Json(std::string v) : type_(Type::String), str_(std::move(v)) {}

    static Json array();
    static Json object();
    static Json parse(const std::string& text);

    Type type() const { return type_; }
    bool isNull() const { return type_ == Type::Null; }
    bool isString() const { return type_ == Type::String; }
    bool isNumber() const { return type_ == Type::Number; }
    bool isBool() const { return type_ == Type::Bool; }
    bool isArray() const { return type_ == Type::Array; }
    bool isObject() const { return type_ == Type::Object; }

    const std::string& asString() const;
    double asNumber() const;
    bool asBool() const;
    // Lenient accessors used when reading API responses.
    std::string stringOr(const std::string& fallback = "") const;
    long long intOr(long long fallback = 0) const;
    bool boolOr(bool fallback = false) const;

    bool contains(const std::string& key) const;
    const Json& at(const std::string& key) const;  // returns a shared null when missing
    Json& set(const std::string& key, Json value);  // object only
    Json& push(Json value);                          // array only
    const Array& items() const;
    const Object& members() const;
    std::size_t size() const;

    // indent < 0 => compact.
    std::string dump(int indent = -1) const;

private:
    void dumpTo(std::string& out, int indent, int depth) const;

    Type type_ = Type::Null;
    bool bool_ = false;
    double num_ = 0;
    std::string str_;
    Array arr_;
    Object obj_;
};

}  // namespace branch

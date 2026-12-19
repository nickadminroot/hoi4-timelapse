#pragma once
#include <bit>
#include <cstdint>
#include <cstring>
#include <functional>
#include <stdexcept>
#include <string>
#include <string_view>
namespace hoi4 {
using namespace std::literals;
using View = std::string_view;
using Bytes = const char *;
static_assert(std::endian::native == std::endian::little);
template <class T> inline T read(Bytes p) {
  T v;
  memcpy(&v, p, sizeof v);
  return v;
}
struct Token {
  uint16_t code;
  Bytes data;
  bool object() const { return code == 3; }
  bool text() const { return code == 15 || code == 23; }
  View str() const {
    if (!text())
      throw std::runtime_error("Expected string, found token " +
                               std::to_string(code));
    return {data + 2, read<uint16_t>(data)};
  }
  int64_t num() const {
    switch (code) {
    case 12:
      return read<int32_t>(data);
    case 20:
      return read<uint32_t>(data);
    case 13:
    case 359:
    case 668:
    case 791:
      return read<int64_t>(data);
    case 14:
      return *data != 0;
    default:
      throw std::runtime_error("Expected number, found token " +
                               std::to_string(code));
    }
  }
  std::string raw() const {
    if (text())
      return std::string(str());
    switch (code) {
    case 12:
    case 13:
    case 14:
    case 20:
    case 359:
    case 668:
    case 791:
      return std::to_string(num());
    default:
      return "#" + std::to_string(code);
    }
  }
};
struct Reader {
  Bytes base, p, end;
  explicit Reader(View b) : base(b.data()), p(base), end(base + b.size()) {
    if (!b.starts_with("HOI4bin"))
      fail("Expected HOI4bin");
    p += 7;
  }
  [[noreturn]] void fail(const std::string &what) const {
    throw std::runtime_error(what + " at byte " + std::to_string(p - base));
  }
  Token take() {
    if (end - p < 2)
      fail("Missing token");
    auto c = read<uint16_t>(p);
    p += 2;
    Bytes v = p;
    int n = 0;
    switch (c) {
    case 12:
    case 20:
      n = 4;
      break;
    case 14:
      n = 1;
      break;
    case 15:
    case 23:
      if (end - p < 2)
        fail("Missing string length");
      n = 2 + read<uint16_t>(p);
      break;
    case 13:
    case 359:
    case 668:
    case 791:
      n = 8;
      break;
    }
    if (end - p < n)
      fail("Truncated token");
    p += n;
    return {c, v};
  }
  void skip() {
    int depth = 1;
    while (depth) {
      auto c = take().code;
      depth += (c == 3) - (c == 4);
    }
  }
  // A callback can consume a child block by calling each again. Unvisited
  // blocks are skipped.
  template <class F> void each(F &&f, bool root = false) {
    while (p < end) {
      Token k = take();
      if (k.code == 4) {
        if (root)
          fail("Stray closing brace");
        return;
      }
      if (k.code == 1)
        fail("Unexpected equals");
      Token v = k;
      if (!k.object() && end - p >= 2 && read<uint16_t>(p) == 1) {
        p += 2;
        v = take();
        if (v.code == 1 || v.code == 4)
          fail("Missing value");
      } else
        k = {0, nullptr};
      f(k, v);
      if (v.object() && p == v.data)
        skip();
    }
    if (!root)
      fail("Unclosed block");
  }
};
} // namespace hoi4

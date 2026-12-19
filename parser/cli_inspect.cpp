#include "binary.hpp"
#include "hoi4.hpp"
#include <iomanip>
#include <iostream>
#include <sstream>

using namespace hoi4;
namespace {
// Keep repeated keys and their order, including anonymous list entries.
struct Inspector {
  Names names;
  vector<string> path;
  int depth = 1, limit = 20, matches = 0;
  string label(Token k) const {
    if (k.text() || k.code == 359 || k.code == 668 || k.code == 791)
      return k.raw();
    auto it = names.find(k.code);
    return it == names.end() ? k.raw() : it->second;
  }
  void walk(Reader &r, int level = 0) {
    int i = 0;
    if (level > 128)
      r.fail("Depth limit exceeded");
    int d = level - int(path.size());
    r.each(
        [&](Token k, Token v) {
          int idx = i++;
          if (idx >= limit && d >= 0) {
            if (idx == limit)
              std::cout << string((d + !path.empty()) * 2, ' ') << "...\n";
            return;
          }
          if (d < 0) {
            const auto &s = path[level];
            if (s != "*" && s != label(k) && s != k.raw() &&
                s != "@" + std::to_string(idx))
              return;
            if (d < -1) {
              if (v.object())
                walk(r, level + 1);
              return;
            }
            if (++matches > limit) {
              if (matches == limit + 1)
                std::cout << "...\n";
              return;
            }
          }
          string indent(2 * (d + !path.empty()), ' ');
          std::cout << indent;
          if (k.code)
            std::cout << label(k) << " = ";
          if (v.object()) {
            if (d < depth) {
              std::cout << "{\n";
              walk(r, level + 1);
              std::cout << indent << "}";
            } else
              std::cout << "{...}";
          } else if (v.text())
            std::cout << std::quoted(label(v));
          else if (v.code == 13)
            std::cout << std::fixed << std::setprecision(5)
                      << double(v.num()) / scale;
          else
            std::cout << label(v);
          std::cout << '\n';
        },
        level == 0);
  }
};
} // namespace
int main(int argc, char **argv) try {
  if (argc < 2 || string(argv[1]) == "--help") {
    std::cout << "hoi4-inspect INPUT [path/with/*/@0] [--frame 1] [--depth 1] "
                 "[--limit 20] [--tokens TSV]\n";
    return argc < 2;
  }
  Inspector inspector;
  Path dict = DICTIONARY;
  int frame = 1, index = 0, i = 2;
  if (i < argc && !View(argv[i]).starts_with("--")) {
    std::istringstream path(argv[i++]);
    for (string part; getline(path, part, '/');)
      if (!part.empty())
        inspector.path.push_back(part);
  }
  for (; i < argc; i += 2) {
    string flag = argv[i];
    if (i + 1 >= argc)
      throw std::runtime_error("Missing value for " + flag);
    string val = argv[i + 1];
    if (flag == "--tokens")
      dict = val;
    else if (flag == "--frame")
      frame = std::stoi(val);
    else if (flag == "--depth")
      inspector.depth = std::stoi(val);
    else if (flag == "--limit")
      inspector.limit = std::stoi(val);
    else
      throw std::runtime_error("Unknown option " + flag);
  }
  if (frame < 1 || inspector.depth < 0 || inspector.limit < 1)
    throw std::runtime_error("Invalid frame, depth or limit");
  inspector.names = load_tokens(dict);
  read_saves(argv[1], [&](string name, string bytes) {
    if (++index != frame)
      return true;
    std::cerr << name << '\n';
    Reader r(bytes);
    inspector.walk(r);
    return false;
  });
  if (index != frame)
    throw std::runtime_error("Frame not found");
  if (!inspector.path.empty() && !inspector.matches)
    throw std::runtime_error("Path not found");
} catch (std::exception &e) {
  std::cerr << "Error: " << e.what() << "\n";
  return 1;
}

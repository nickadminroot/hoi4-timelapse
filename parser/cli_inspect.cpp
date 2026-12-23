#include "binary.hpp"
#include "hoi4.hpp"
#include <deque>
#include <iomanip>
#include <iostream>
#include <map>
#include <sstream>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#endif

using namespace hoi4;
namespace {
// Keep repeated keys and their order, including anonymous list entries.
struct Inspector {
  const Names &names;
  std::ostream &out;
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
              out << string((d + !path.empty()) * 2, ' ') << "...\n";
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
          }
          show(r, k, v, level, d);
        },
        level == 0);
  }
  void show(Reader &r, Token k, Token v, int level, int d) {
    if (d < 0) {
      if (++matches > limit) {
        if (matches == limit + 1)
          out << "...\n";
        return;
      }
    }
    string indent(2 * (d + !path.empty()), ' ');
    out << indent;
    if (k.code)
      out << label(k) << " = ";
    if (v.object()) {
      if (d < depth) {
        out << "{\n";
        walk(r, level + 1);
        out << indent << "}";
      } else
        out << "{...}";
    } else if (v.text())
      out << std::quoted(label(v));
    else if (v.code == 13)
      out << std::fixed << std::setprecision(5) << double(v.num()) / scale;
    else
      out << label(v);
    out << '\n';
  }
};

// A design report has hundreds of selectors for the same snapshot. Share
// traversal of common prefixes and format matches just like single queries.
struct Branch {
  std::map<string, Branch> children;
  int result = -1;
};
struct Batch {
  const Names &names;
  Branch root;
  std::deque<std::ostringstream> results;
  vector<Inspector> queries;
  void add(const string &line) {
    std::istringstream row(line);
    int depth, limit;
    if (!(row >> depth >> limit) || row.get() != '\t' || depth < 0 || limit < 1)
      throw std::runtime_error("Invalid inspection request");
    Inspector q{names, results.emplace_back()};
    q.depth = depth;
    q.limit = limit;
    auto *node = &root;
    for (string part; getline(row, part, '/');) {
      if (part.empty() || q.path.size() >= 128)
        throw std::runtime_error("Invalid inspection path");
      q.path.push_back(part);
      node = &node->children[part];
    }
    if (q.path.empty() || node->result >= 0)
      throw std::runtime_error("Expected unique non-empty paths");
    node->result = queries.size();
    queries.push_back(std::move(q));
  }
  void walk(Reader &r, const Branch &node) {
    r.each(
        [&](Token k, Token v) {
          auto label = queries.front().label(k);
          for (auto key : {label, string("*")}) {
            auto found = node.children.find(key);
            if (found == node.children.end())
              continue;
            auto &child = found->second;
            if (child.result >= 0) {
              auto &query = queries[child.result];
              Reader copy = r;
              query.show(copy, k, v, int(query.path.size()) - 1, -1);
              if (child.children.empty() && node.children.size() == 1)
                r = copy;
            }
            if (v.object() && !child.children.empty()) {
              Reader copy = r;
              walk(copy, child);
              if (key == "*" || !node.children.contains("*"))
                r = copy;
            }
            if (label == "*")
              break;
          }
        },
        &node == &root);
  }
  void run(Reader &r) {
    for (string line; getline(std::cin, line);)
      add(line);
    if (queries.empty())
      throw std::runtime_error("Missing selectors");
    walk(r, root);
#ifdef _WIN32
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    for (auto &out : results)
      std::cout << out.view().size() << '\n' << out.view();
  }
};
} // namespace
int main(int argc, char **argv) try {
  if (argc < 2 || string(argv[1]) == "--help") {
    std::cout << "hoi4-inspect INPUT [path/with/*/@0 | --batch] [--frame 1] "
                 "[--depth 1] "
                 "[--limit 20] [--tokens TSV]\n";
    return argc < 2;
  }
  Names names;
  Inspector inspector{names, std::cout};
  bool batch = argc > 2 && View(argv[2]) == "--batch";
  Path dict = DICTIONARY;
  int frame = 1, index = 0, i = 2;
  if (batch)
    ++i;
  else if (i < argc && !View(argv[i]).starts_with("--")) {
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
  names = load_tokens(dict);
  read_saves(argv[1], [&](string name, string bytes) {
    if (++index != frame)
      return true;
    std::cerr << name << '\n';
    Reader r(bytes);
    if (batch)
      Batch{names}.run(r);
    else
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

#pragma once
#include "hoi4.hpp"
#include <algorithm>
#include <numeric>
namespace hoi4::geo {
struct Dsu {
  vector<int> parent;
  explicit Dsu(int n) : parent(n) {
    std::iota(parent.begin(), parent.end(), 0);
  }
  int find(int x) {
    while (x != parent[x])
      x = parent[x] = parent[parent[x]];
    return x;
  }
  void join(int a, int b) {
    a = find(a);
    b = find(b);
    if (a != b)
      parent[std::max(a, b)] = std::min(a, b);
  }
};
// A pixel edge may run through the international date line.
template <class F> void ends(const Segment &s, int width, F f) {
  f(s.y * width + s.x % width);
  f((s.y + s.dy) * width + (s.x + s.dx) % width);
}
inline Tags sorted(string a, string b) {
  if (b < a)
    std::swap(a, b);
  return {a, b};
}
} // namespace hoi4::geo

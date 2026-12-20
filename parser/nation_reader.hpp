#pragma once
#include "binary.hpp"
#include "hoi4.hpp"
namespace hoi4 {
struct NationReader {
  Reader &r;
  const Names &names;
  map<int, Character> people{};
  string label(Token v) const;
  int id(Token v, int *type = nullptr);
  void characters();
  void finalize(Frame &frame) const;
  void field(Nation &n, Token k, Token v);
  void diplomacy(Nation &n, Token k, Token v);
  void stock(Nation &n, bool market);
  void energy(Nation &n);
  void resources(Nation &n, Token k);
  void politics(Nation &n);
  void technology(Nation &n);
  void fuel(Nation &n);
  void programs(Nation &n);
};
} // namespace hoi4

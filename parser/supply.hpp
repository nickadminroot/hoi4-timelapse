#pragma once
#include "binary.hpp"
#include "keys.hpp"
#include <ostream>
#include <vector>

namespace hoi4 {
// Read the archived 1.20 save without a token dictionary. The templates can
// include regimental support that is absent from earlier SQLite imports.
inline void division_supply(View data, std::ostream &out) {
  enum : unsigned short {
    max_supply = 14915,
    regimental = 16871,
    current = 19693
  };
  Reader r(data);
  auto read_id = [&](Token v, int &type) {
    if (!v.object())
      return v.num();
    int64_t id = 0;
    r.each([&](Token k, Token n) {
      if (k.code == key::id)
        id = n.num();
      if (k.code == key::type)
        type = n.num();
    });
    return id;
  };
  auto formation = [&](Token t, Token obj) {
    if (t.code != key::division_template || !obj.object())
      return;
    int type = 0;
    int64_t id = 0;
    std::vector<View> units;
    r.each([&](Token k, Token v) {
      if (k.code == key::id)
        id = read_id(v, type);
      if (k.code == regimental && v.object()) {
        r.each([&](Token name, Token) {
          const auto key = name.text() ? name.str() : View{};
          units.push_back(key.find_first_of("\r\n\t") == View::npos ? key
                                                                    : View{});
        });
      }
    });
    out << 'T' << '\t' << id;
    for (auto name : units)
      out << '\t' << name;
    out << '\n';
  };
  auto division = [&](Token d, Token obj) {
    if (d.code != key::division || !obj.object())
      return;
    int type = 0;
    int64_t id = 0, have = -1, capacity = -1;
    r.each([&](Token k, Token v) {
      if (k.code == key::id)
        id = read_id(v, type);
      if (k.code == current && v.code == 13)
        have = v.num();
      if (k.code == max_supply && v.code == 13)
        capacity = v.num();
    });
    out << 'D' << '\t' << type << '\t' << id << '\t' << have << '\t' << capacity
        << '\n';
  };
  r.each(
      [&](Token k, Token v) {
        if (!v.object())
          return;
        if (k.code == key::division_templates)
          r.each(formation);
        if (k.code == key::countries)
          r.each([&](Token, Token country) {
            if (country.object())
              r.each([&](Token f, Token block) {
                if (f.code == key::units && block.object())
                  r.each(division);
              });
          });
      },
      true);
}
} // namespace hoi4

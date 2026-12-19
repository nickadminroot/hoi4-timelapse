#include "binary.hpp"
#include "hoi4.hpp"
#include <cmath>
#include <iostream>

using namespace hoi4;
namespace {
void check(bool ok, const char *what) {
  if (!ok)
    throw std::runtime_error(what);
}
template <class F> void rejects(F fn) {
  try {
    fn();
  } catch (const std::runtime_error &) {
    return;
  }
  throw std::runtime_error("Expected rejection");
}
void tokens() {
  rejects([] { Reader r("HOI4txt"); });
  auto walk = [](View data) {
    int seen = 0;
    Reader r(data);
    r.each(
        [&](Token k, Token v) {
          if (k.code == 11 && !v.object() && v.num() == 42)
            ++seen;
        },
        true);
    return seen;
  };
  // Embedded zeroes, an opaque block and a signed integer.
  check(
      walk(
          "HOI4bin\x0b\0\1\0\3\0\17\0\2\0\0\0\4\0\x0b\0\1\0\14\0\x2a\0\0\0"sv) ==
          1,
      "binary alignment");
  for (auto bad : {"HOI4bin\1"sv, "HOI4bin\17\0\4\0ab"sv, "HOI4bin\3\0"sv,
                   "HOI4bin\4\0"sv, "HOI4bin\14\0\1"sv})
    rejects([&] { walk(bad); });
  int jan = (1937 + 5000) * 365 * 24;
  check(game_date(jan) == "1937-01-01 00:00" &&
            game_date(jan - 24) == "1936-12-31 00:00" &&
            game_date(jan - (365 - 59) * 24) == "1936-03-01 00:00",
        "365-day calendar");
}
void geography() {
  Map m;
  m.width = 200;
  m.height = 80;
  Frame f;
  for (int i = 1; i <= 6; ++i) {
    auto &p = m.provinces[i];
    p.id = p.state = i;
    p.continent = 1;
    p.landmass = i == 6 ? 2 : 1;
    p.land = true;
    m.states.insert(i);
    f.province_ids.push_back(i);
    f.states[i].owner = i == 1   ? "A"
                        : i == 2 ? "B"
                        : i == 3 ? "C"
                        : i == 4 ? "D"
                                 : "N";
  }
  for (auto tag : {"A", "B", "C", "D", "N"}) {
    auto &c = f.countries[tag];
    c.fighting = string(tag) != "N";
    c.faction = string(tag) == "A" || string(tag) == "C" ? 1 : 2;
  }
  f.wars = {{"A", "B"}, {"D", "C"}};
  // Two countries on each side. The first two edges meet; the third is
  // detached.
  m.borders = {{1, 2, {{20, 0, 0, 10}}},
               {3, 4, {{20, 10, 0, 10}}},
               {1, 2, {{80, 0, 0, 20}}},
               {1, 5, {{10, 0, 0, 10}}}};
  m.provinces[1].center = {75, 7};
  m.provinces[6].center = {10, 15};
  m.airports[6] = {10, 15};
  m.airport_province[6] = 6;
  f.bases[30].state = 6;
  Unit u;
  u.country = "N";
  u.logical = "A";
  u.province = 1;
  u.people = 3300;
  u.required = 4000;
  f.units.push_back(u);
  u.province = 6;
  f.units.push_back(u);
  u.kind = 'W';
  u.country = "C";
  u.base = 30;
  u.capacity = 100;
  u.stock = {{1, 12 * scale}};
  f.units.push_back(u);
  assign_fronts(m, f);
  check(f.fronts.size() == 2 && f.fronts[0].edges.size() == 2,
        "front components / neutral member");
  check(f.units[0].front == 2 && f.units[0].distance == 5 &&
            f.units[0].nearest_y == 7,
        "nearest point, not endpoint");
  check(f.units[1].front == 0 && f.units[2].front == 1,
        "island and aircraft rules");
  check(f.front_totals.at({2, "F:1"}).people == 3300 &&
            f.front_totals.at({1, "F:1"}).planes == 12,
        "actual personnel and planes");
  assign_fronts(m, f, Land::Continent);
  check(f.units[1].front == 1, "configurable land filter");
  f.overrides[2] = "A";
  assign_fronts(m, f);
  check(f.fronts.size() == 1 && f.controller(2, m) == "A", "province override");
  m.states.erase(1);
  rejects([&] { assign_fronts(m, f); });
}
void economics() {
  Frame f;
  auto &a = f.countries["A"];
  auto &b = f.countries["B"];
  a.faction = b.faction = 1;
  Trade t;
  t.buyer = "B";
  t.required = 5;
  t.lent = 3;
  a.industry.exports = {t};
  b.industry.licenses.push_back({"B", "A", 1, 1, 3, 1});
  b.industry.offsite.push_back({"industrial_complex", 10, 9});
  auto &x = a.industry.lines.emplace_back();
  x.speed = 6 * scale;
  x.active = 2;
  x.efficiency = {10 * 32768, 20 * 32768};
  check(x.estimated_factory_ic() == vector<double>{2, 4}, "per-slot IC shares");
  summarize(f);
  check(f.stats.at("B").civ_after_trade == 5 &&
            f.sides.at("F:1").civ_after_trade == 9,
        "net trade, licenses and damage");
  check(f.sides.at("F:1").mil_ic == 6,
        "line speed already includes efficiency");
}
void history() {
  Timeline timeline;
  auto snapshot = [&](int h, int side, int lost, int item, int model) {
    Frame f;
    f.date = h;
    f.countries["A"].faction = side;
    f.countries["B"] = {};
    f.wars = {{"A", "B", 90, lost, 0}};
    auto &line = f.countries.at("A").industry.lines.emplace_back();
    line.speed = 10 * scale;
    auto &ship = f.navy.ships.emplace_back();
    ship.country = "A";
    ship.id = 7;
    ship.model = model;
    if (item) {
      auto &g = f.losses.logs.emplace_back();
      g.tag = "A";
      g.group = 4;
      g.equipment.push_back({"equipment", 0, 90, {{1, item * scale}}});
    }
    summarize(f);
    timeline.step(f);
    return f;
  };
  snapshot(100, 0, 100, 2, 1);
  auto f = snapshot(160, 1, 112, 6, 2);
  auto &s = f.stats.at("A");
  check(s.est_mil_ic == 25 && f.sides.at("F:1").est_mil_ic == 0,
        "gap / new alliance baseline");
  check(s.observed_equipment == 4 && s.observed_casualties == 12 &&
            s.observed_refits == 1 && s.observed_hulls == 0,
        "changes since first snapshot");
  f = snapshot(184, 1, 112, 5, 2);
  check(f.sides.at("F:1").est_mil_ic == 10 &&
            f.stats.at("A").observed_equipment == 3,
        "signed correction");
  check(snapshot(208, 1, 112, 0, 2).stats.at("A").observed_equipment == 3,
        "expired log");
  f = snapshot(100, 0, 100, 2, 1);
  check(f.run == 2 && f.delta_hours == 0 && f.stats.at("A").est_mil_ic == 0,
        "rewind");
}
} // namespace
int main() try {
  tokens();
  geography();
  economics();
  history();
} catch (std::exception &e) {
  std::cerr << e.what() << '\n';
  return 1;
}

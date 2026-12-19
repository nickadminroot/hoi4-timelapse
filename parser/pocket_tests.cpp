#include "pockets.hpp"
#include <algorithm>
#include <cmath>
#include <iostream>
#include <set>
#include <stdexcept>
#include <tuple>

namespace {
using namespace hoi4;
void check(bool ok, const char *message) {
  if (!ok)
    throw std::runtime_error(message);
}

struct Fixture {
  Map m;
  vector<Front> fronts;
  Fixture() {
    m.width = 1000;
    m.height = 1000;
  }
  void province(int id, double x, double y, int continent = 1, int mass = 1) {
    auto &p = m.provinces[id];
    p.id = id;
    p.continent = continent;
    p.landmass = mass;
    p.center = {x, y};
  }
  void front(string a = "A", string b = "B") {
    fronts.push_back({int(fronts.size() + 1), a, b, {}});
  }
  void edge(int a, int b, vector<Segment> segments) {
    fronts.back().edges.emplace_back(m.borders.size(), a);
    m.borders.push_back({std::min(a, b), std::max(a, b), std::move(segments)});
  }
  void box(int x, int y, int w, int h, int a, int b) {
    edge(a, b,
         {{x, y, w, 0},
          {x, y + h, w, 0},
          {x, y, 0, h},
          {(x + w) % m.width, y, 0, h}});
  }
  vector<Pocket> run(double km = 1, double area = 40000, double gap = 450) {
    auto all = [&] {
      int id = 0;
      std::multiset<std::tuple<string, string, Pair>> result;
      for (auto &f : fronts) {
        check(f.id == ++id, "non-contiguous front numbers");
        for (auto &edge : f.edges)
          result.emplace(f.a, f.b, edge);
      }
      return result;
    };
    auto before = all();
    auto result = group_pockets(m, fronts, km, area, gap);
    check(before == all(), "changed border or province assignment");
    for (auto &p : result) {
      auto &f = fronts.at(p.front - 1);
      check(p.side == f.a || p.side == f.b, "invalid inside side");
      for (int border : p.borders)
        check(std::any_of(f.edges.begin(), f.edges.end(),
                          [&](Pair e) { return e.first == border; }),
              "pocket points to wrong front");
    }
    return result;
  }
};

// Disconnected section IDs must keep their real edges even when assigned one
// front. These cases also exercise the land-component and coast indices.
void regional() {
  auto nation = [](Fixture &f, Frame &frame, int id, string tag, int area) {
    f.province(id, 2, 2);
    auto &p = f.m.provinces[id];
    p.state = id;
    p.land = true;
    p.pixels = area;
    frame.states[id].owner = tag;
    frame.countries[tag].fighting = true;
  };
  {
    Fixture f;
    Frame r;
    nation(f, r, 1, "A", 100000);
    nation(f, r, 2, "B", 160000);
    f.province(3, 50, 1);
    f.m.provinces[3].lake = true;
    f.m.shores[1 * f.m.width + 20] = {3};
    f.m.shores[1 * f.m.width + 80] = {3};
    f.front();
    f.edge(1, 2, {{5, 1, 15, 0}});
    f.front();
    f.edge(1, 2, {{80, 1, 10, 0}});
    auto narrow = f.fronts, distinct = f.fronts;
    auto p = group_pockets(f.m, f.fronts, 1, 40000, 60, &r);
    check(p.size() == 1 && p[0].kind == "lake" && p[0].gap_km == 60 &&
              p[0].joined && f.fronts.size() == 1 &&
              f.fronts[0].edges.size() == 2,
          "a lake should interrupt one continuous front");
    group_pockets(f.m, narrow, 1, 40000, 59, &r);
    check(narrow.size() == 2, "lake join beyond gap threshold");
    f.province(4, 80, 2);
    f.m.provinces[4].lake = true;
    f.m.shores[f.m.width + 80] = {4};
    group_pockets(f.m, distinct, 1, 40000, 1000, &r);
    check(distinct.size() == 2, "separate lakes should break the line");
  }
  {
    Fixture f;
    Frame r;
    nation(f, r, 1, "A", 500000);
    nation(f, r, 2, "B", 500000);
    nation(f, r, 3, "C", 500000);
    f.front();
    f.edge(1, 2, {{5, 1, 35, 0}});
    f.front();
    f.edge(1, 2, {{60, 1, 30, 0}});
    auto neutral = f.fronts;
    f.front("A", "C");
    f.edge(1, 3, {{40, 1, 20, 0}});
    auto p = group_pockets(f.m, f.fronts, 1, 40000, 20, &r);
    check(p.size() == 1 && p[0].kind == "third" && p[0].gap_km == 20 &&
              f.fronts.size() == 2 && f.fronts[0].edges.size() == 2 &&
              f.fronts[1].edges.size() == 1 && f.fronts[1].b == "C",
          "mixed or missing belligerents at third-party interruption");
    group_pockets(f.m, neutral, 1, 40000, 1000, &r);
    check(neutral.size() == 2, "bridged a neutral country");
  }
  {
    Fixture f;
    Frame r;
    nation(f, r, 1, "A", 100000);
    for (int k : {2, 3, 4}) {
      nation(f, r, k, "B", 5 - k);
      f.front();
      f.edge(1, k, {{100 * k, 200, 0, 40}});
    }
    auto p = group_pockets(f.m, f.fronts, 1, 40000, 100, &r);
    check(p.size() == 3 && !p[0].joined && p[0].area_km2 == 3 && p[1].joined &&
              p[1].gap_km == 100 && p[1].front == p[0].front && !p[2].joined &&
              p[2].front != p[1].front && f.fronts.size() == 2,
          "orphaned pockets chained beyond the radius");
  }
}

void thresholds() {
  Fixture f;
  f.province(1, 10, 10);
  f.province(2, 45, 45);
  f.front();
  f.box(30, 30, 20, 20, 2, 1);
  f.front("A", "C");
  f.edge(2, 1, {{51, 1, 0, 100}});
  f.front();
  f.edge(2, 1, {{95, 1, 0, 100}});
  auto far = f, large = f;
  auto p = f.run(10);
  check(p.size() == 1 && p[0].area_km2 == 40000 && p[0].gap_km == 450 &&
            p[0].joined && p[0].front == 2 && f.fronts.size() == 2,
        "inclusive thresholds, side pair or renumbering");
  check(f.fronts[1].edges == vector<Pair>{{0, 2}, {2, 2}},
        "changed nearest-point tie order");
  check(!far.run(10, 40000, 449).at(0).joined && far.fronts.size() == 3,
        "gap over limit");
  auto big = large.run(10, 39999).at(0);
  check(!big.joined && big.gap_km == 450 && large.fronts.size() == 3,
        "large pocket lost or joined");
}

void seam() {
  Fixture f;
  f.m.width = 100;
  f.province(1, 45, 3);
  f.province(2, 0, 12);
  f.front();
  // Same ring crosses the date line twice with differently compressed runs.
  f.edge(1, 2,
         {{98, 10, 2, 0},
          {0, 10, 4, 0},
          {98, 15, 6, 0},
          {98, 10, 0, 5},
          {4, 10, 0, 5}});
  f.front();
  f.edge(1, 2, {{95, 19, 0, 60}});
  auto p = f.run(3);
  check(p.size() == 1 && p[0].side == "B" && p[0].area_km2 == 270 &&
            p[0].gap_km == 15 && p[0].joined,
        "date-line area or diagonal gap");

  Fixture g;
  g.m.width = 100;
  g.province(1, 6, 20);
  g.province(2, 90, 20);
  g.front();
  g.box(5, 15, 3, 8, 1, 2);
  g.front();
  g.edge(1, 2, {{98, 1, 0, 80}});
  check(g.run().at(0).gap_km == 7, "distance across seam");
}

void open_lines() {
  Fixture f;
  f.m.width = 100;
  f.front();
  f.edge(1, 2, {{10, 0, 0, 20}, {10, 20, 10, 0}, {20, 0, 0, 20}});
  f.front();
  f.edge(1, 2, {{0, 34, 100, 0}});
  f.front();
  f.edge(1, 2, {{2, 50, 0, 4}, {2, 50, 5, 0}, {7, 50, 0, 4}, {2, 54, 4, 0}});
  check(f.run().empty() && f.fronts.size() == 3,
        "coast, circumglobal line or one-pixel opening became a pocket");
}

void touching() {
  Fixture f;
  f.province(1, 11, 11);
  f.province(2, 70, 70);
  f.province(3, 19, 19);
  f.front();
  f.box(10, 10, 5, 5, 1, 2);
  f.box(15, 15, 10, 6, 3, 2);
  // Open branch starts in the middle of a run. Neither it nor a spur inside
  // the ring counts towards the contour or its area.
  f.edge(1, 2, {{5, 12, 5, 0}});
  f.edge(1, 2, {{12, 10, 0, 2}});
  auto p = f.run();
  check(p.size() == 2 && p[0].area_km2 == 25 && p[1].area_km2 == 60 &&
            p[0].borders == vector<int>{0} && p[1].borders == vector<int>{1},
        "point contact, interior or exterior spur");
}

void several() {
  Fixture f;
  f.province(1, 22, 22);
  f.province(2, 80, 80);
  f.province(3, 32, 32);
  f.front();
  f.edge(1, 2, {{2, 0, 0, 120}});
  f.front();
  f.box(20, 20, 5, 5, 1, 2);
  f.front();
  f.edge(1, 2, {{37, 0, 0, 100}});
  f.front();
  f.box(30, 30, 4, 4, 3, 2);
  auto p = f.run();
  check(p.size() == 2 && f.fronts.size() == 2 && p[0].joined && p[1].joined &&
            p[0].front == 2 && p[1].front == 2 && p[0].gap_km == 12 &&
            p[1].gap_km == 3 && f.fronts[1].edges.size() == 3,
        "several pockets should join the nearest eligible host");
}

void nested() {
  Fixture f;
  f.province(1, 12, 12);
  f.province(2, 80, 80);
  f.province(3, 23, 23);
  f.front();
  f.box(10, 10, 40, 40, 1, 2);
  f.front();
  f.box(20, 20, 8, 8, 1, 3);
  auto p = f.run(10);
  check(p.size() == 2 && p[0].area_km2 == 160000 && p[0].side == "A" &&
            !p[0].joined && p[1].area_km2 == 6400 && p[1].side == "B" &&
            p[1].joined && p[1].gap_km == 100 && p[1].front == p[0].front,
        "nested and inverted contours");
}

void regions_and_chains() {
  Fixture f;
  f.province(1, 51, 51);
  f.province(2, 20, 20);
  f.province(3, 25, 1, 5, 1); // same landmass, other continent
  f.province(4, 30, 5, 1, 4); // same continent, island
  f.province(5, 65, 52);
  f.front();
  f.box(50, 50, 4, 4, 1, 2);
  f.front();
  f.box(63, 50, 6, 6, 5, 2);
  f.front();
  f.edge(3, 2, {{45, 1, 0, 100}});
  f.front();
  f.edge(4, 2, {{47, 1, 0, 100}});
  f.front();
  f.edge(1, 2, {{48, 50, 0, 10}}); // too short
  auto separate = f;
  auto p = separate.run();
  check(p.size() == 2 && !p[0].joined && !p[1].joined && p[0].gap_km == -1 &&
            p[1].gap_km == -1,
        "joined across continents, islands or to a minor line");
  f.front();
  f.edge(1, 2, {{80, 1, 0, 100}});
  auto q = f.run(1, 100, 15);
  check(q[0].gap_km == 26 && !q[0].joined && q[1].gap_km == 11 && q[1].joined,
        "chain of small pockets bypassed gap threshold");
}

template <class S> void raster_orientation() {
  // If the map keeps raster witnesses, they must prevail even over a
  // misleading centroid, e.g. for a province consisting of several islands.
  if constexpr (requires(S &s) { s.positive; }) {
    Fixture f;
    f.province(1, 50, 50);
    f.province(2, 12, 12);
    f.front();
    f.box(10, 10, 10, 10, 1, 2);
    for (S &s : f.m.borders[0].segments)
      s.positive = s.x == 10 && s.y == 10 ? 1 : 2;
    check(f.run().at(0).side == "A", "raster witness overridden by centroid");
  }
}

void concavity() {
  Fixture f;
  f.front();
  // L shape with the stored centre outside. The corners identify the
  // common inner province, regardless of the sorted order of the border IDs.
  f.province(2, 45, 45);
  f.edge(2, 1, {{40, 40, 8, 0}, {48, 40, 0, 2}});
  f.edge(2, 3,
         {{43, 42, 5, 0}, {43, 42, 0, 6}, {40, 48, 3, 0}, {40, 40, 0, 8}});
  auto p = f.run(7.114);
  check(p.size() == 1 && p[0].side == "A" &&
            std::abs(p[0].area_km2 - 34 * 7.114 * 7.114) < 1e-9 &&
            p[0].borders == vector<int>{0, 1},
        "nonconvex polygon or fractional map scale");
}
} // namespace

int main() {
  try {
    thresholds();
    regional();
    seam();
    open_lines();
    touching();
    nested();
    several();
    regions_and_chains();
    concavity();
    raster_orientation<Segment>();
  } catch (const std::exception &e) {
    std::cerr << e.what() << '\n';
    return 1;
  }
}

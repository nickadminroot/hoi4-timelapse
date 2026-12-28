#include "geo.hpp"
#include "pockets.hpp"
#include <cmath>
#include <limits>
#include <stdexcept>
#include <unordered_map>
namespace hoi4 {
namespace {
using namespace geo;
// Only direct hostile relations generate a line. A neutral faction member
// cannot implicitly open a front by bordering a country at war with its allies.
void build_fronts(const Map &m, Frame &f) {
  std::set<Tags> hostile;
  for (auto &w : f.wars)
    hostile.insert(sorted(w.a, w.b));
  vector<string> controller(m.provinces.rbegin()->first + 1);
  f.overrides.clear();
  for (auto &[id, p] : m.provinces)
    if (p.state) {
      auto &tag = f.controller(id, m);
      if (!tag.empty() && !f.countries.contains(tag))
        throw std::runtime_error("Unknown controller " + tag + " at province " +
                                 std::to_string(id));
      controller[id] = tag;
      if (tag != f.states.at(p.state).control())
        f.overrides.emplace_hint(f.overrides.end(), id, tag);
    }
  map<Tags, vector<Pair>> by_pair;
  for (size_t i = 0; i < m.borders.size(); ++i) {
    auto &edge = m.borders[i];
    auto &a = controller[edge.a];
    auto &b = controller[edge.b];
    if (a.empty() || b.empty() || a == b || !hostile.contains(sorted(a, b)))
      continue;
    auto sa = f.countries.at(a).side(a), sb = f.countries.at(b).side(b);
    if (sa == sb)
      continue;
    by_pair[sorted(sa, sb)].emplace_back(i, sa < sb ? edge.a : edge.b);
  }
  for (auto &[sides, edges] : by_pair) {
    Dsu groups(edges.size());
    std::unordered_map<int, int> vertex;
    for (size_t i = 0; i < edges.size(); ++i)
      for (auto s : m.borders[edges[i].first].segments)
        ends(s, m.width, [&](int v) {
          auto [it, fresh] = vertex.emplace(v, i);
          if (!fresh)
            groups.join(i, it->second);
        });
    map<int, int> ids;
    for (size_t i = 0; i < edges.size(); ++i) {
      auto [it, fresh] = ids.emplace(groups.find(i), f.fronts.size());
      if (fresh)
        f.fronts.push_back(
            {int(f.fronts.size() + 1), sides.first, sides.second, {}});
      f.fronts[it->second].edges.push_back(edges[i]);
    }
  }
}
Point position(const Map &m, const Frame &f, Unit &u) {
  if (u.kind == 'W') {
    if (!f.bases.contains(u.base)) {
      u.reason = "no_base";
      return {};
    }
    auto &b = f.bases.at(u.base);
    if (!b.carrier) {
      if (!m.airports.contains(b.state)) {
        u.reason = "no_airport";
        return {};
      }
      u.province = m.airport_province.at(b.state);
      return m.airports.at(b.state);
    }
    u.province = b.province;
  }
  if (!m.provinces.contains(u.province)) {
    u.reason = "no_location";
    return {};
  }
  auto &p = m.provinces.at(u.province);
  if (u.kind == 'D' && (!p.land || p.blocked))
    u.reason = p.land ? "impassable" : "at_sea";
  return p.center;
}
struct Match {
  int id = 0;
  Point point;
  double squared = std::numeric_limits<double>::infinity();
};
Match nearest(const Map &m, const Frame &f, const Unit &u, Land mode) {
  auto &province = m.provinces.at(u.province);
  Match best;
  for (auto &front : f.fronts) {
    bool left = u.side == front.a;
    if (!left && u.side != front.b)
      continue;
    for (auto [index, a] : front.edges) {
      auto &e = m.borders[index];
      auto &near = m.provinces.at(left ? a : (a == e.a ? e.b : e.a));
      if (u.kind == 'D') {
        if (mode != Land::Continent && province.landmass != near.landmass)
          continue;
        if (mode != Land::Landmass && province.continent != near.continent)
          continue;
      }
      for (auto s : e.segments) {
        double y = std::clamp(u.y, double(s.y), double(s.y + s.dy));
        double dy = y - u.y;
        if (dy * dy >= best.squared)
          continue;
        double x0 = u.x;
        if (x0 < s.x - m.width * .5)
          x0 += m.width;
        else if (x0 > s.x + s.dx + m.width * .5)
          x0 -= m.width;
        double x = std::clamp(x0, double(s.x), double(s.x + s.dx)), dx = x - x0;
        double d = dx * dx + dy * dy;
        if (d < best.squared)
          best = {front.id, {x, y}, d};
      }
    }
  }
  return best;
}
} // namespace
const string &Frame::controller(int province, const Map &world) const {
  auto it = province_controllers.find(province);
  if (it != province_controllers.end())
    return it->second;
  // An occupier can control a state while its owner still holds provinces.
  // Their province records have no controller, even across an active front.
  return states.at(world.provinces.at(province).state).owner;
}
map<string, int> Frame::palette(const Map &world) const {
  map<int, int> faction_colors;
  for (auto &a : factions)
    faction_colors[a.id] = a.rgb;
  map<string, int> colors;
  for (auto &[tag, c] : countries) {
    if (!c.fighting)
      colors[tag] = 0xb8b8b8;
    else if (c.faction)
      colors[tag] = faction_colors.at(c.faction);
    else {
      colors[tag] = 0x997755;
      for (auto &t : {c.cosmetic, tag, c.original})
        if (world.colors.contains(t)) {
          colors[tag] = world.colors.at(t);
          break;
        }
    }
  }
  return colors;
}
void assign_fronts(const Map &m, Frame &f, Land mode, Geography limits) {
  // A sparse save omits provinces without data, including owner-held land.
  // Still require the full state list and a unique map ID for every entry.
  if (f.states.size() != m.states.size() || f.province_ids.empty() ||
      (f.has_empty_province && f.province_ids.size() != m.provinces.size()))
    throw std::runtime_error(
        "Wrong map: save has " + std::to_string(f.province_ids.size()) +
        " provinces and " + std::to_string(f.states.size()) +
        " states, map has " + std::to_string(m.provinces.size()) + " and " +
        std::to_string(m.states.size()));
  auto next = f.province_ids.begin();
  for (auto &[id, province] : m.provinces)
    if (next != f.province_ids.end() && *next == id)
      ++next;
  if (next != f.province_ids.end())
    throw std::runtime_error("Wrong map: unknown or duplicate province " +
                             std::to_string(*next));
  for (auto id : m.states)
    if (!f.states.contains(id))
      throw std::runtime_error("Map state not in save: " + std::to_string(id));
  for (auto &[id, tag] : f.province_controllers)
    if (!m.provinces.contains(id))
      throw std::runtime_error("Missing province " + std::to_string(id));
  f.fronts.clear();
  build_fronts(m, f);
  f.pockets = group_pockets(m, f.fronts, limits.km_per_px, limits.max_area,
                            limits.max_gap, &f);
  f.front_totals.clear();
  for (auto &front : f.fronts) {
    f.front_totals[{front.id, front.a}] = {};
    f.front_totals[{front.id, front.b}] = {};
  }
  std::unordered_map<int, bool> tanks;
  for (auto &model : f.models)
    tanks[model.id] = category(model.type) == "tank";

  // Divisions in the same province and wings sharing an airfield have the same
  // answer.
  map<std::tuple<string, char, int>, Match> cache;
  for (auto &u : f.units) {
    u.front = 0;
    u.distance = u.nearest_x = u.nearest_y = 0;
    u.reason.clear();
    if (u.kind == 'W')
      u.province = 0;
    const auto &tag = u.combat_tag();
    if (!f.countries.contains(tag))
      throw std::runtime_error("Unknown combat country " + tag);
    auto &country = f.countries.at(tag);
    u.side = country.side(tag);
    auto p = position(m, f, u);
    u.x = p.x;
    u.y = p.y;
    if (!u.reason.empty())
      continue;
    if (!country.fighting) {
      u.reason = "neutral";
      continue;
    }
    auto [it, fresh] = cache.try_emplace(
        {u.side, u.kind, u.kind == 'D' ? u.province : u.base});
    if (fresh)
      it->second = nearest(m, f, u, mode);
    auto &match = it->second;
    if (!match.id) {
      u.reason = "no_eligible_front";
      continue;
    }
    u.front = match.id;
    u.nearest_x = match.point.x;
    u.nearest_y = match.point.y;
    u.distance = sqrt(match.squared);
    u.reason = "assigned";
    auto &s = f.front_totals.at({u.front, u.side});
    if (u.kind == 'D') {
      ++s.divisions;
      s.people += u.people;
      s.required += u.required;
    } else
      ++s.wings;
    for (auto &item : u.stock) {
      if (u.kind == 'W')
        s.planes += double(item.amount) / scale;
      else if (tanks.at(item.model))
        s.tanks += double(item.amount) / scale;
    }
  }
}
} // namespace hoi4

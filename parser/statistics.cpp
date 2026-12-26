#include "hoi4.hpp"
#include <unordered_map>
namespace hoi4 {
string category(const string &type) {
  if (type.starts_with("anti_tank_"))
    return "anti_tank";
  for (string s : {"tank_destroyer", "tank_artillery", "tank_aa", "tank_flame",
                   "tank_amphibious"})
    if (type.find(s + "_") != string::npos)
      return s;
  if (type.find("tank_chassis_") != string::npos ||
      type.find("tank_equipment_") != string::npos ||
      type.starts_with("modern_tank_chassis"))
    return "tank";
  if (type.find("artillery") != string::npos)
    return "artillery";
  if (type.find("airframe") != string::npos ||
      type.find("fighter") != string::npos ||
      type.find("bomber") != string::npos ||
      type.find("plane") != string::npos || type.find("CAS_") != string::npos)
    return "aircraft";
  return type;
}
Stats &Stats::operator+=(const Stats &v) {
#define SUM(x) x += v.x
  SUM(civilian);
  SUM(military);
  SUM(dockyards);
  SUM(healthy_civ);
  SUM(healthy_mil);
  SUM(healthy_dock);
  SUM(trade_in);
  SUM(trade_out);
  SUM(civ_after_trade);
  SUM(active_civ);
  SUM(active_mil);
  SUM(active_dock);
  SUM(civ_ic);
  SUM(mil_ic);
  SUM(naval_ic);
  SUM(repair_ic);
  SUM(divisions);
  SUM(soldiers);
  SUM(required);
  SUM(tanks);
  SUM(wings);
  SUM(planes);
  SUM(air_crew);
  SUM(ships);
  SUM(submarines);
  SUM(sailors);
  SUM(convoys);
  SUM(ships_built);
  SUM(convoys_built);
  SUM(ships_sunk);
  SUM(ships_lost);
  SUM(convoys_lost);
  SUM(war_casualties);
  SUM(unknown_casualties);
  SUM(logged_equipment);
  SUM(offsite_civ);
  SUM(offsite_mil);
  SUM(offsite_dock);
  SUM(license_in);
  SUM(license_out);
  SUM(market_in_ic);
  SUM(market_out_ic);
  SUM(cic_bank);
#undef SUM
  return *this;
}
void summarize(Frame &f) {
  f.stats.clear();
  f.sides.clear();
  for (auto &[tag, c] : f.countries) {
    auto &s = f.stats[tag];
    s.cic_bank = double(c.industry.bank) / scale;
    for (auto &x : c.industry.licenses) {
      if (x.owner != tag || !f.countries.contains(x.giver))
        throw std::runtime_error("Unexpected license parties: " + tag);
      s.license_out += x.lent;
      f.stats[x.giver].license_in += x.lent;
    }
    for (auto &b : c.industry.offsite) {
      if (b.type == "industrial_complex") {
        s.civilian += b.level;
        s.healthy_civ += b.healthy;
        s.offsite_civ += b.level;
      }
      if (b.type == "arms_factory") {
        s.military += b.level;
        s.healthy_mil += b.healthy;
        s.offsite_mil += b.level;
      }
      if (b.type == "dockyard") {
        s.dockyards += b.level;
        s.healthy_dock += b.healthy;
        s.offsite_dock += b.level;
      }
    }
    for (auto &l : c.industry.lines) {
      double rate = double(l.speed) / scale;
      if (l.kind == 'M') {
        s.active_mil += l.active;
        s.mil_ic += rate;
      }
      if (l.kind == 'N') {
        s.active_dock += l.active;
        s.naval_ic += rate;
      }
      if (l.kind == 'C') {
        s.active_civ += l.active;
        s.civ_ic += rate;
        if (l.repair)
          s.repair_ic += rate;
      }
    }
    for (auto &t : c.industry.exports) {
      if (!f.countries.contains(t.buyer))
        throw std::runtime_error("Unknown resource buyer: " + t.buyer);
      s.trade_in += t.lent;
      f.stats[t.buyer].trade_out += t.lent;
    }
    if (f.navy.countries.contains(tag)) {
      auto &n = f.navy.countries.at(tag);
      s.ships = n.ships;
      s.submarines = n.submarines;
      s.convoys = double(n.convoys) / scale;
      s.ships_built = double(n.ships_built()) / scale;
      s.convoys_built = double(n.convoys_built) / scale;
      s.ships_sunk = n.ships_sunk;
      s.ships_lost = n.ships_lost;
      s.convoys_lost = n.convoys_lost;
    }
  }
  for (auto &p : f.purchases) {
    f.stats.at(p.buyer).market_out_ic += double(p.cic) / scale;
    f.stats.at(p.seller).market_in_ic += double(p.cic) / scale;
  }
  for (auto &[id, state] : f.states) {
    // Mods can leave wasteland unclaimed. It has no national production.
    const auto tag = state.control();
    if (tag.empty())
      continue;
    auto &s = f.stats.at(tag);
    for (auto &b : state.buildings) {
      if (b.type == "industrial_complex") {
        s.civilian += b.level;
        s.healthy_civ += b.healthy;
      }
      if (b.type == "arms_factory") {
        s.military += b.level;
        s.healthy_mil += b.healthy;
      }
      if (b.type == "dockyard") {
        s.dockyards += b.level;
        s.healthy_dock += b.healthy;
      }
    }
  }
  std::unordered_map<int, bool> tanks;
  for (auto &m : f.models)
    tanks[m.id] = category(m.type) == "tank";
  for (auto &u : f.units) {
    for (auto &item : u.stock)
      if (!tanks.contains(item.model))
        throw std::runtime_error("Unknown model " + std::to_string(item.model));
    auto &s = f.stats.at(u.country);
    if (u.kind == 'D') {
      ++s.divisions;
      s.soldiers += u.people;
      s.required += u.required;
      for (auto &e : u.stock)
        if (tanks.at(e.model))
          s.tanks += double(e.amount) / scale;
    } else {
      ++s.wings;
      s.air_crew += u.people;
      for (auto &e : u.stock)
        s.planes += double(e.amount) / scale;
    }
  }
  for (auto &ship : f.navy.ships)
    f.stats.at(ship.country).sailors += ship.manpower;
  for (auto &w : f.wars) {
    f.stats.at(w.a).war_casualties += w.losses_a;
    f.stats.at(w.b).war_casualties += w.losses_b;
    f.stats.at(w.a).unknown_casualties += w.unknown_a;
    f.stats.at(w.b).unknown_casualties += w.unknown_b;
  }
  for (auto &log : f.losses.logs)
    for (auto &e : log.equipment)
      if (e.kind == "equipment")
        for (auto &item : e.items)
          f.stats.at(log.tag).logged_equipment += double(item.amount) / scale;
  for (auto &[tag, s] : f.stats) {
    s.civ_after_trade =
        s.healthy_civ + s.trade_in - s.trade_out + s.license_in - s.license_out;
    f.sides[f.countries.at(tag).side(tag)] += s;
  }
}
void Timeline::Acc::update(Stats &s, double days) {
  total_civ += civ * days;
  total_mil += mil * days;
  total_naval += naval * days;
  s.est_civ_ic = total_civ;
  s.est_mil_ic = total_mil;
  s.est_naval_ic = total_naval;
  civ = s.civ_ic;
  mil = s.mil_ic;
  naval = s.naval_ic;
}
void Timeline::step(Frame &f) {
  if (previous && (game != f.game_id || f.date < previous)) {
    previous = 0;
    ++run;
    nations.clear();
    sides.clear();
    last_war.clear();
    ship_models.clear();
    last_loss.clear();
  }
  f.run = run;
  f.delta_hours = previous ? f.date - previous : 0;
  // Count each directed relation once. Preserve the maximum when a war ends.
  auto track = [&](const string &a, const string &b, int started,
                   int64_t value) {
    auto [it, fresh] = last_war.try_emplace({a, b, started});
    auto &last = it->second;
    auto delta = std::max<int64_t>(value - last, 0);
    if (previous && (!fresh || started >= previous)) {
      nations[a].lost += delta;
      sides[f.countries.at(a).side(a)].lost += delta;
    }
    last = std::max(last, value);
  };
  for (auto &w : f.wars) {
    track(w.a, w.b, w.start, w.losses_a);
    track(w.b, w.a, w.start, w.losses_b);
  }
  for (auto &ship : f.navy.ships) {
    auto [it, fresh] = ship_models.try_emplace(ship.id, ship.model);
    if (previous && (fresh || it->second != ship.model)) {
      f.ship_changes.push_back(
          {ship.country, ship.id, fresh ? 0 : it->second, ship.model});
      auto metric = fresh ? &Acc::hulls : &Acc::refits;
      nations[ship.country].*metric += 1;
      sides[f.countries.at(ship.country).side(ship.country)].*metric += 1;
    }
    it->second = ship.model;
  }
  // The game edits old buckets and eventually drops them. Do not turn a
  // disappearance into a refund. Coalesce duplicates before differencing.
  std::map<LossKey, int64_t> current;
  for (auto &g : f.losses.logs)
    for (auto &e : g.equipment)
      if (e.kind == "equipment")
        for (auto &item : e.items)
          current[{g.tag, g.group, e.reason, e.date, item.model}] +=
              item.amount;
  for (auto &[key, value] : current) {
    auto &[tag, group, reason, date, model] = key;
    auto it = last_loss.try_emplace(key, 0).first;
    auto delta = value - it->second;
    if (previous && delta) {
      f.loss_changes.push_back({tag, group, reason, date, model, delta});
      nations[tag].equipment += delta;
      sides[f.countries.at(tag).side(tag)].equipment += delta;
    }
    it->second = value;
  }
  // Retain at most the game's rolling year plus a margin for delayed updates.
  std::erase_if(last_loss, [&](const auto &row) {
    return std::get<3>(row.first) < f.date - 370 * 24 &&
           !current.contains(row.first);
  });
  auto integrate = [&](auto &history, auto &now) {
    for (auto &[key, s] : now)
      history.try_emplace(key);
    for (auto &[key, h] : history) {
      Stats empty;
      auto &s = now.contains(key) ? now.at(key) : empty;
      h.update(s, f.delta_hours / 24.0);
      s.observed_casualties = h.lost;
      s.observed_equipment = double(h.equipment) / scale;
      s.observed_hulls = h.hulls;
      s.observed_refits = h.refits;
    }
  };
  integrate(nations, f.stats);
  integrate(sides, f.sides);
  previous = f.date;
  game = f.game_id;
}
} // namespace hoi4

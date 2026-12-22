#include "navy.hpp"
#include "binary.hpp"
#include "hoi4.hpp"
#include "industry.hpp"

namespace hoi4 {
namespace navy_key {
enum : unsigned short {
  id = 11,
  name = 27,
  sprite = 61,
  group = 63,
  duration = 109,
  state = 439,
  attacker = 10485,
  defender = 10486,
  combat = 10518,
  land_combat = 10521,
  naval_combat = 10522,
  tag = 10754,
  member = 11025,
  convoy = 11923,
  sunk_by = 11986,
  unique_id = 12458,
  cached_info = 12779,
  hours_to_arrive = 15348,
  month = 123,
  type = 225,
  amount = 417,
  home_base = 10241,
  history = 10293,
  manpower = 10300,
  owner = 10302,
  date = 10314,
  location = 10349,
  country = 10394,
  ship = 10400,
  strength = 10406,
  battle = 10480,
  max_manpower = 10608,
  mission = 11450,
  sunk_ship = 11928,
  experience = 11930,
  organisation = 11979,
  fuel = 12003,
  equipment = 12110,
  definition = 12259,
  convoys = 12386,
  sunk_convoys = 12418,
  logical_country = 13328,
  killer_name = 13554,
  killer_country = 13555,
  killer_definition = 13556,
  repair_target = 13597,
  num_ships_in_combat = 13758,
  num_ships = 13759,
  equipment_variant = 14323,
  sunk_convoys_history = 14369,
  sunk_convoy = 14370,
  override = 14561,
  name_order = 14563,
  government_in_exile_tag = 15034,
  requested = 15132,
  task_force = 15157,
  detached_activity = 15225,
  critical_damage = 15357,
  ship_name = 15500,
  convoys_destroyed = 17435,
};
} // namespace navy_key
namespace {
namespace nk = navy_key;

string navy_label(Token v, const Names &names) {
  if (v.text())
    return string(v.str());
  auto it = names.find(v.code);
  return it == names.end() ? v.raw() : it->second;
}

int navy_id(Reader &r, Token v, int *type = nullptr) {
  if (!v.object())
    return v.num();
  int id = 0;
  r.each([&](Token k, Token x) {
    if (k.code == nk::id)
      id = x.num();
    if (type && k.code == nk::type)
      *type = x.num();
  });
  return id;
}

void naval_member(Reader &r, NavalCombat &battle, bool attack,
                  const Names &names) {
  NavalMember u;
  u.attacker = attack;
  r.each([&](Token k, Token v) {
    switch (k.code) {
    case nk::unique_id:
      u.number = v.num();
      break;
    case nk::ship:
      u.ship = navy_id(r, v);
      break;
    case nk::convoy:
      u.convoy = true;
      break;
    case nk::state:
      u.state = v.num();
      break;
    case nk::hours_to_arrive:
      u.arrival = v.num();
      break;
    case nk::cached_info:
      if (v.object())
        r.each([&](Token a, Token b) {
          if (b.object())
            return;
          switch (a.code) {
          case nk::tag:
            u.tag = navy_label(b, names);
            break;
          case nk::sprite:
            u.definition = navy_label(b, names);
            break;
          case nk::ship:
            u.name = navy_label(b, names);
            break;
          case nk::sunk_by:
            u.sunk_by = navy_label(b, names);
            break;
          }
        });
    }
  });
  if (!u.convoy && u.definition != "convoy" && (u.ship || !u.name.empty()))
    battle.members.push_back(std::move(u));
}

void naval_combat(Reader &r, Navy &out, const Names &names) {
  NavalCombat battle;
  r.each([&](Token k, Token v) {
    switch (k.code) {
    case nk::id:
      battle.id = navy_id(r, v);
      break;
    case nk::duration:
      battle.duration = v.num();
      break;
    case nk::location:
      battle.province = v.num();
      break;
    case nk::attacker:
    case nk::defender:
      if (!v.object())
        break;
      r.each([&](Token a, Token b) {
        if (a.code != nk::group || !b.object())
          return;
        r.each([&](Token m, Token n) {
          if (m.code == nk::member && n.object())
            naval_member(r, battle, k.code == nk::attacker, names);
        });
      });
    }
  });
  if (battle.id && battle.province)
    out.combats.push_back(std::move(battle));
}

// Ship and convoy inventories have the same nested equipment list.
template <class F> void inventory(Reader &r, F consume) {
  r.each([&](Token key, Token entry) {
    if (key.code != nk::equipment || !entry.object())
      return;
    int model = 0;
    std::int64_t amount = 0;
    r.each([&](Token k, Token v) {
      if (k.code == nk::id)
        model = navy_id(r, v);
      if (k.code == nk::amount)
        amount = v.num();
    });
    consume(model, amount);
  });
}

void read_ship(Reader &r, Ship &s, const Names &names) {
  r.each([&](Token k, Token v) {
    switch (k.code) {
    case nk::id:
      s.id = navy_id(r, v);
      break;
    case nk::definition:
      s.definition = navy_label(v, names);
      break;
    case nk::manpower:
      s.manpower = v.num();
      break;
    case nk::max_manpower:
      s.max_manpower = v.num();
      break;
    case nk::strength:
      s.strength = v.num();
      break;
    case nk::organisation:
      s.organisation = v.num();
      break;
    case nk::experience:
      s.experience = v.num();
      break;
    case nk::sunk_convoys:
      s.sunk_convoys = v.num();
      break;
    case nk::government_in_exile_tag:
      s.exile_tag = v.str();
      break;
    case nk::critical_damage:
      r.each([&](Token, Token damage) {
        if (damage.num())
          s.critical_damage = true;
      });
      break;
    case nk::equipment:
      inventory(r, [&](int model, std::int64_t amount) {
        if (amount > 0)
          s.model = model;
      });
      break;
    case nk::ship_name:
      r.each([&](Token a, Token b) {
        if (a.code == nk::override)
          s.name = b.str();
        if (a.code == nk::type)
          s.name_type = b.num();
        if (a.code == nk::name_order)
          s.name_order = b.num();
      });
      break;
    }
  });
  if (!s.id)
    r.fail("Ship without ID");
}

void read_task_force(Reader &r, const string &tag, Navy &out,
                     const Names &names) {
  auto &t = out.task_forces.emplace_back();
  t.country = tag;
  const auto start = out.ships.size();
  r.each([&](Token k, Token v) {
    switch (k.code) {
    case nk::id:
      t.id = navy_id(r, v, &t.type);
      break;
    case nk::name:
      t.name = v.str();
      break;
    case nk::logical_country:
      t.logical_country = v.str();
      break;
    case nk::location:
      t.province = v.num();
      break;
    case nk::fuel:
      t.fuel = v.num();
      break;
    case nk::requested:
      t.requested = v.num();
      break;
    case nk::repair_target:
      t.repair_target = v.num();
      break;
    case nk::detached_activity:
      t.detached_activity = navy_label(v, names);
      break;
    case nk::mission:
      r.each([&](Token a, Token b) {
        if (a.code == nk::mission)
          t.mission = b.num();
      });
      break;
    case nk::ship:
      read_ship(r, out.ships.emplace_back(), names);
      break;
    }
  });
  auto &stats = out.countries[tag];
  for (auto i = start; i < out.ships.size(); ++i) {
    auto &s = out.ships[i];
    s.country = tag;
    ++stats.ships;
    stats.submarines += s.definition == "submarine";
    s.task_force = t.id;
    s.task_force_type = t.type;
    s.province = t.province;
    if (!out.ship_position.emplace(s.id, s.province).second)
      r.fail("Duplicate ship ID " + std::to_string(s.id));
  }
}

void read_sinking(Reader &r, Navy &out, const Names &names) {
  auto &s = out.sunk_ships.emplace_back();
  r.each([&](Token k, Token v) {
    switch (k.code) {
    case nk::name:
      s.name = v.str();
      break;
    case nk::country:
      s.country = v.str();
      break;
    case nk::killer_country:
      s.killer_country = v.str();
      break;
    case nk::killer_name:
      s.killer_name = v.str();
      break;
    case nk::definition:
      s.definition = navy_label(v, names);
      break;
    case nk::killer_definition:
      s.killer_definition = navy_label(v, names);
      break;
    case nk::equipment_variant:
      s.model = navy_id(r, v);
      break;
    case nk::battle:
      s.battle = navy_id(r, v);
      break;
    case nk::location:
      s.province = v.num();
      break;
    case nk::date:
      s.date = v.num();
      break;
    }
  });
  // Even destroyers lost in training can have convoy=yes here. Actual
  // convoy losses come from sunk_convoys_history exclusively.
  auto &owner = out.countries[s.country];
  ++owner.ships_lost;
  owner.submarines_lost += s.definition == "submarine";
  if (!s.killer_country.empty() && s.killer_country != "---") {
    auto &killer = out.countries[s.killer_country];
    ++killer.ships_sunk;
    killer.submarines_sunk += s.definition == "submarine";
  }
}
} // namespace

void NavyStats::set_report(const Report &report) {
  report_date = report.date;
  report_days = report.days;
  capital_built = screen_built = submarines_built = support_built =
      convoys_built = 0;
  for (const auto &[kind, amount] : report.output) {
    if (kind == "convoy")
      convoys_built += amount;
    else if (kind == "submarine")
      submarines_built += amount;
    else if (kind == "capital_ship")
      capital_built += amount;
    else if (kind == "screen_ship")
      screen_built += amount;
    else if (kind == "support_ship")
      support_built += amount;
  }
}

void read_fleet(Reader &r, const string &tag, Navy &out, const Names &names) {
  int id = 0, home = 0;
  string name;
  const auto forces = out.task_forces.size(), ships = out.ships.size();
  r.each([&](Token k, Token v) {
    switch (k.code) {
    case nk::id:
      id = navy_id(r, v);
      break;
    case nk::name:
      name = v.str();
      break;
    case nk::home_base:
      home = v.num();
      break;
    case nk::task_force:
      read_task_force(r, tag, out, names);
      break;
    }
  });
  // Fleet metadata (notably home_base) may follow all its task forces.
  for (auto i = forces; i < out.task_forces.size(); ++i) {
    auto &t = out.task_forces[i];
    t.fleet = id;
    t.fleet_name = name;
    t.home_base = home;
  }
  for (auto i = ships; i < out.ships.size(); ++i)
    out.ships[i].fleet = id;
}

bool read_navy_field(Reader &r, Token k, Token v, const string &tag, Navy &out,
                     const Names &) {
  switch (k.code) {
  case nk::num_ships:
    out.countries[tag].num_ships = v.num();
    break;
  case nk::num_ships_in_combat:
    out.countries[tag].num_ships_in_combat = v.num();
    break;
  case nk::convoys_destroyed:
    out.countries[tag].convoys_destroyed = v.num();
    break;
  case nk::convoys: {
    auto &s = out.countries[tag];
    r.each([&](Token a, Token) {
      if (a.code == nk::equipment)
        inventory(r, [&](int, std::int64_t amount) { s.convoys += amount; });
    });
    break;
  }
  default:
    return false;
  }
  return true;
}

bool read_navy_root_field(Reader &r, Token k, Token v, Navy &out,
                          Losses &losses, const Names &names) {
  if (!v.object())
    return false;
  if (k.code == nk::combat) {
    r.each([&](Token a, Token b) {
      if (a.code == nk::land_combat && b.object())
        read_land_combat(r, losses.active.emplace_back());
      if (a.code == nk::naval_combat && b.object())
        naval_combat(r, out, names);
    });
  } else if (k.code == nk::history) {
    r.each([&](Token a, Token b) {
      if (a.code == nk::sunk_ship && b.object())
        read_sinking(r, out, names);
    });
  } else if (k.code == nk::sunk_convoys_history) {
    r.each([&](Token a, Token b) {
      if (a.code != nk::sunk_convoy || !b.object())
        return;
      auto &s = out.sunk_convoys.emplace_back();
      r.each([&](Token key, Token x) {
        switch (key.code) {
        case nk::month:
          s.month = x.num();
          break;
        case nk::owner:
          s.owner = x.str();
          break;
        case nk::killer_country:
          s.killer_country = x.str();
          break;
        case nk::convoys:
          s.convoys = x.num();
          break;
        }
      });
      out.countries[s.owner].convoys_lost += s.convoys;
    });
  } else
    return false;
  return true;
}
} // namespace hoi4

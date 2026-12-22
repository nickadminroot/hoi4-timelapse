#include "losses.hpp"
#include "binary.hpp"
#include <utility>

namespace hoi4 {
namespace {
namespace loss_key {
enum : unsigned short {
  id = 11,
  group = 63,
  duration = 109,
  type = 225,
  location = 10349,
  front = 10720,
  weighted_participants = 10755,
  air_damage_str = 13622,
  air_damage_org = 13623,
  ground_damage_str = 14153,
  ground_damage_org = 14154,
  combat_side_data = 14164,
  win = 227,
  amount = 417,
  tags = 463,
  division = 471,
  manpower = 10300,
  province = 10304,
  date = 10314,
  leader = 10423,
  attacker = 10485,
  defender = 10486,
  log = 10676,
  tag = 10754,
  total = 10770,
  countries = 11593,
  snow = 12036,
  equipment = 12110,
  division_template = 12112,
  reason = 13902,
  combat_log = 14037,
  mp_losses = 14155,
  manpower_lost = 14160,
  manpower_lost_air_factor = 14161,
  equipment_lost = 14163,
  defensive_victory = 14166,
  combat_data = 14167,
  combat_data_index = 14168,
  combat_data_entry = 14169,
  ref_count = 14170,
  enemy_equipment = 14181,
  equipment_recovered = 19634,
  supply_system_2 = 19687,
  daily_losses_index = 19875,
  lost_railways = 19876,
  lost_trains = 19877,
  lost_trucks_attrition = 19878,
  lost_trucks_killed = 19879,
  last_lost_train_province = 19880,
  player_is_attacker = 19900,
  overrun = 19902,
};
}
namespace lk = loss_key;

int object_id(Reader &r, Token v) {
  if (!v.object())
    return v.num();
  int result = 0;
  r.each([&](Token k, Token x) {
    if (k.code == lk::id)
      result = x.num();
  });
  return result;
}

void items(Reader &r, std::vector<LossItem> &out) {
  r.each([&](Token k, Token v) {
    if (k.code != lk::equipment || !v.object())
      return;
    auto &item = out.emplace_back();
    r.each([&](Token a, Token b) {
      if (a.code == lk::id)
        item.model = object_id(r, b);
      if (a.code == lk::amount)
        item.amount = b.num();
    });
  });
}

void group_log(Reader &r, LossLog &log) {
  r.each([&](Token k, Token v) {
    switch (k.code) {
    case lk::group:
      log.group = object_id(r, v);
      break;
    case lk::equipment:
    case lk::enemy_equipment:
    case lk::equipment_recovered: {
      if (!v.object())
        r.fail("Expected combat log equipment block");
      auto &e = log.equipment.emplace_back();
      e.kind = k.code == lk::equipment         ? "equipment"
               : k.code == lk::enemy_equipment ? "enemy_equipment"
                                               : "equipment_recovered";
      r.each([&](Token a, Token b) {
        if (a.code == lk::date)
          e.date = b.num();
        if (a.code == lk::reason)
          e.reason = b.num();
        if (a.code == lk::equipment && b.object())
          items(r, e.items);
      });
      break;
    }
    case lk::manpower: {
      if (!v.object())
        r.fail("Expected combat log manpower block");
      auto &m = log.manpower.emplace_back();
      std::size_t index = 0;
      r.each([&](Token a, Token b) {
        if (a.code == lk::date)
          m.date = b.num();
        if (a.code == lk::reason)
          m.reason = b.num();
        if (a.code == lk::mp_losses && b.object())
          r.each([&](Token, Token x) {
            if (index >= m.mp_losses.size())
              r.fail("Unexpected mp_losses length");
            m.mp_losses[index++] = x.num();
          });
      });
      break;
    }
    case lk::division_template: {
      if (!v.object())
        return;
      auto &t = log.templates.emplace_back();
      r.each([&](Token a, Token b) {
        if (a.code == lk::division)
          t.division = object_id(r, b);
        if (a.code == lk::date)
          t.date = b.num();
        if (a.code == lk::win)
          t.win = b.num();
        if (a.code == lk::total)
          t.total = b.num();
      });
      break;
    }
    case lk::combat_data_index: {
      if (!v.object())
        return;
      auto &ref = log.refs.emplace_back();
      r.each([&](Token a, Token b) {
        if (a.code == lk::id)
          ref.id = b.num();
        if (a.code == lk::attacker)
          ref.attacker = b.num();
      });
      break;
    }
    }
  });
}

void battle_side(Reader &r, BattleSide &side) {
  r.each([&](Token k, Token v) {
    switch (k.code) {
    case lk::leader:
      side.leader = object_id(r, v);
      break;
    case lk::tags:
      if (v.object())
        r.each([&](Token, Token x) { side.tags.emplace_back(x.str()); });
      break;
    case lk::manpower_lost:
      side.manpower_lost = v.num();
      break;
    case lk::manpower_lost_air_factor:
      side.manpower_lost_air_factor = v.num();
      break;
    case lk::equipment_lost:
    case lk::equipment_recovered:
      if (v.object())
        items(r, k.code == lk::equipment_lost ? side.lost : side.recovered);
      break;
    }
  });
}

void battle(Reader &r, BattleReport &report) {
  r.each([&](Token k, Token v) {
    if (k.code == lk::id)
      report.id = v.num();
    if (k.code == lk::ref_count)
      report.ref_count = v.num();
    if (k.code != lk::combat_data || !v.object())
      return;
    r.each([&](Token a, Token b) {
      switch (a.code) {
      case lk::date:
        report.date = b.num();
        break;
      case lk::province:
        report.province = b.num();
        break;
      case lk::defensive_victory:
        report.defensive_victory = b.num();
        break;
      case lk::player_is_attacker:
        report.player_is_attacker = b.num();
        break;
      case lk::overrun:
        report.overrun = b.num();
        break;
      case lk::snow:
        report.snow = b.num();
        break;
      case lk::attacker:
      case lk::defender:
        if (b.object())
          battle_side(r, a.code == lk::attacker ? report.attacker
                                                : report.defender);
        break;
      }
    });
  });
}

void supply_country(Reader &r, Token country, Losses &out) {
  SupplyLosses s;
  auto buffer = [&](Token v, std::vector<std::int64_t> &data) {
    if (v.object())
      r.each([&](Token, Token x) { data.push_back(x.num()); });
  };
  r.each([&](Token k, Token v) {
    switch (k.code) {
    case lk::daily_losses_index:
      s.daily_losses_index = v.num();
      break;
    case lk::last_lost_train_province:
      s.last_lost_train_province = v.num();
      break;
    case lk::lost_railways:
      buffer(v, s.railways);
      break;
    case lk::lost_trains:
      buffer(v, s.trains);
      break;
    case lk::lost_trucks_attrition:
      buffer(v, s.trucks_attrition);
      break;
    case lk::lost_trucks_killed:
      buffer(v, s.trucks_killed);
      break;
    }
  });
  if (s.daily_losses_index >= 0 || !s.railways.empty() || !s.trains.empty() ||
      !s.trucks_attrition.empty() || !s.trucks_killed.empty()) {
    s.tag = country.str();
    out.supply.push_back(std::move(s));
  }
}
} // namespace

void read_land_combat(Reader &r, LandCombat &battle) {
  r.each([&](Token k, Token v) {
    if (k.code == lk::id)
      battle.id = object_id(r, v);
    if (k.code == lk::location)
      battle.province = v.num();
    if (k.code == lk::duration)
      battle.duration = v.num();
    if ((k.code != lk::attacker && k.code != lk::defender) || !v.object())
      return;
    auto &s = k.code == lk::attacker ? battle.attacker : battle.defender;
    BattleSide log;
    r.each([&](Token a, Token b) {
      if (a.code == lk::ground_damage_str)
        s.ground_str = b.num();
      if (a.code == lk::ground_damage_org)
        s.ground_org = b.num();
      if (a.code == lk::air_damage_str)
        s.air_str = b.num();
      if (a.code == lk::air_damage_org)
        s.air_org = b.num();
      if (!b.object())
        return;
      if (a.code == lk::front) {
        auto &unit = s.front.emplace_back();
        r.each([&](Token c, Token x) {
          if (c.code == lk::type)
            unit[0] = x.num();
          if (c.code == lk::id)
            unit[1] = x.num();
        });
      }
      if (a.code == lk::weighted_participants)
        r.each([&](Token, Token participant) {
          if (participant.object())
            r.each([&](Token, Token t) {
              if (t.text())
                s.tags.emplace_back(t.str());
            });
        });
      if (a.code == lk::log)
        r.each([&](Token c, Token x) {
          if (c.code == lk::combat_side_data && x.object())
            battle_side(r, log);
        });
    });
    s.people = log.manpower_lost;
    if (s.tags.empty())
      s.tags = std::move(log.tags);
  });
}

bool read_losses(Reader &r, Token k, Token v, Losses &out) {
  if (!v.object())
    return false;
  switch (k.code) {
  case lk::combat_log: {
    std::string tag;
    auto start = out.logs.size();
    r.each([&](Token a, Token b) {
      if (a.code == lk::tag)
        tag = b.str();
      if (a.code == lk::log && b.object())
        group_log(r, out.logs.emplace_back());
    });
    if (tag.empty() && start != out.logs.size())
      r.fail("Combat log without country");
    for (; start < out.logs.size(); ++start)
      out.logs[start].tag = tag;
    return true;
  }
  case lk::combat_data_entry:
    battle(r, out.battles.emplace_back());
    return true;
  case lk::supply_system_2:
    r.each([&](Token a, Token b) {
      if (a.code == lk::countries && b.object())
        r.each([&](Token country, Token c) {
          if (country.text() && c.object())
            supply_country(r, country, out);
        });
    });
    return true;
  default:
    return false;
  }
}
} // namespace hoi4

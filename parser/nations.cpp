#include "keys.hpp"
#include "nation_reader.hpp"
#include <algorithm>
#include <cctype>
#include <charconv>
#include <cmath>
#include <set>

namespace hoi4 {
namespace {
// long_float (e.g. fuel or XP) is binary fixed point. Ordinary floats
// (e.g. popularity and research points) are decimal fixed point.
double number(Token v) {
  return double(v.num()) / (v.code == 359 ? 32768 : v.code == 13 ? scale : 1);
}
} // namespace
// Read only direct attributes of national definitions. Nested rewards,
// modifiers and triggers often contain unrelated keys named cost or id.
void read_national_script(NationalRules &rules, const vector<string> &w) {
  struct Block {
    string key, id;
    double cost = 0;
  };
  vector<Block> path;
  map<string, double> variables;
  auto value = [&](const string &s) -> double {
    if (variables.contains(s))
      return variables.at(s);
    double x;
    auto end = s.data() + s.size();
    auto [ptr, ec] = std::from_chars(s.data(), end, x);
    return ec == std::errc{} && ptr == end && std::isfinite(x) ? x : 0;
  };
  // DLC variants can reuse identifiers. Suppress conflicting definitions.
  auto put = [](auto &index, const string &key, const auto &v) {
    auto [it, inserted] = index.emplace(key, v);
    if (!inserted && it->second != v)
      it->second = {};
  };
  for (size_t i = 0; i < w.size(); ++i) {
    if (w[i] == "{") {
      path.push_back({i >= 2 && w[i - 1] == "=" ? w[i - 2] : "", {}, 0});
    } else if (w[i] == "}") {
      if (path.empty())
        return;
      auto &b = path.back();
      if (path.size() == 3 && path.front().key == "ideas" && !b.key.empty())
        put(rules.idea_groups, b.key, path[1].key);
      if (path.size() == 2 && path.front().key == "technologies" &&
          !b.key.empty())
        put(rules.research_costs, b.key, b.cost);
      if ((b.key == "focus" || b.key == "shared_focus" ||
           b.key == "joint_focus") &&
          !b.id.empty())
        put(rules.focus_costs, b.id, b.cost);
      path.pop_back();
    } else if (i + 2 < w.size() && w[i + 1] == "=" && w[i + 2] != "{") {
      // Retain only the script variables referenced by factory modifiers.
      if (w[i] == "local_factories" || w[i] == "cic_to_overlord_factor" ||
          w[i] == "mic_to_overlord_factor" ||
          w[i] == "industrial_factory_donations" ||
          w[i] == "military_factory_donations" ||
          w[i] == "dockyard_donations") {
        auto name = w[i + 2];
        if (auto pos = name.rfind('.'); pos != string::npos)
          name.erase(0, pos + 1);
        if (!name.empty() &&
            std::isalpha(static_cast<unsigned char>(name[0]))) {
          for (char &c : name)
            c = std::tolower(static_cast<unsigned char>(c));
          rules.industry_variables.insert(name);
        }
      }
      if (w[i].starts_with('@'))
        variables[w[i]] = value(w[i + 2]);
      if (path.empty())
        continue;
      auto &b = path.back();
      if (w[i] == "id")
        b.id = w[i + 2];
      if (w[i] == "cost" || w[i] == "research_cost")
        b.cost = value(w[i + 2]);
    }
  }
}
string NationReader::label(Token v) const {
  if (v.text())
    return string(v.str());
  auto i = names.find(v.code);
  return i == names.end() ? v.raw() : i->second;
}
int NationReader::id(Token v, int *type) {
  if (type)
    *type = 0;
  if (!v.object())
    return v.num();
  int n = 0;
  r.each([&](Token k, Token x) {
    if (k.code == key::id)
      n = x.num();
    if (type && k.code == key::type)
      *type = x.num();
  });
  return n;
}
void NationReader::characters() {
  r.each([&](Token k, Token) {
    if (k.code != key::historical && k.code != key::dynamic)
      return;
    r.each([&](Token a, Token) {
      if (a.code != key::character)
        return;
      Character c;
      r.each([&](Token b, Token x) {
        if (b.code == key::id)
          c.id = id(x);
        if (b.code == key::token)
          c.token = label(x);
        if (b.code == key::name)
          c.name = label(x);
      });
      if (c.id)
        people.emplace(c.id, std::move(c));
    });
  });
}
void NationReader::stock(Nation &n, bool market) {
  r.each([&](Token k, Token) {
    if (k.code != key::equipment)
      return;
    int model = 0;
    int64_t amount = 0;
    r.each([&](Token a, Token b) {
      if (a.code == key::id)
        model = id(b);
      if (a.code == key::amount)
        amount = b.num();
    });
    if (model && amount) {
      auto &w = n.stockpiles[model];
      (market ? w.market : w.amount) += amount;
    }
  });
}
void NationReader::energy(Nation &n) {
  Input input;
  r.each([&](Token k, Token v) {
    if (k.code == key::resource)
      input.resource = label(v);
    if (k.code == key::amount)
      input.amount = v.num();
    if (k.code == key::need)
      input.need = v.num();
  });
  if (!input.resource.empty() && (input.amount || input.need)) {
    auto &b = n.resources[input.resource];
    b.energy_amount = input.amount;
    b.energy_need = input.need;
  }
}
void NationReader::resources(Nation &n, Token k) {
  using B = ResourceBalance;
  auto read = [&](int64_t B::*field, int sign = 1) {
    r.each([&](Token a, Token b) {
      if (auto amount = b.num())
        n.resources[label(a)].*field += sign * amount;
    });
  };
  switch (k.code) {
  case key::produced:
    read(&B::produced);
    break;
  case key::imported:
    read(&B::imported);
    break;
  case key::exported:
    read(&B::exported);
    break;
  case key::to_export:
    read(&B::to_export);
    break;
  case key::base_export:
    read(&B::base_export);
    break;
  case key::transfer_overlord_subject:
    read(&B::subject_transfer);
    break;
  case key::to_use: {
    // Fixed positions, including empty maps. The first map already reflects
    // trade and transfers. The third already includes energy production.
    int seq = 0;
    r.each([&](Token, Token v) {
      if (!v.object())
        return;
      switch (seq++) {
      case 0:
        read(&B::available);
        break;
      case 1:
        read(&B::projects, -1);
        break;
      case 2:
        read(&B::production, -1);
        break;
      }
    });
    break;
  }
  }
}
void NationReader::fuel(Nation &n) {
  r.each([&](Token k, Token v) {
    if (k.code == key::fuel)
      n.fuel = number(v);
    if (k.code == key::max_fuel)
      n.max_fuel = number(v);
    if (k.code != key::history)
      return;
    // The history ring has one additional record with index -1.
    int index = -1;
    double gain = 0, consumed = 0;
    r.each([&](Token a, Token b) {
      if (a.code == key::index)
        index = b.num();
      if (a.code == key::fuel_gain)
        gain = number(b);
      if (a.code == key::consumed)
        consumed = number(b);
    });
    if (index >= 0 && index < 24 && !n.fuel_hours[index]) {
      n.fuel_hours.set(index);
      n.fuel_gain_24h += gain;
      n.fuel_consumed_24h += consumed;
    }
  });
}
void NationReader::diplomacy(Nation &n, Token k, Token v) {
  switch (k.code) {
  case key::capitulated:
    n.capitulated = v.num();
    break;
  case key::capitulated_date:
    n.capitulated_hours = v.num();
    break;
  case key::legitimacy:
    n.legitimacy = number(v);
    break;
  case key::hosting_our_government_in_exile:
    n.exile_host = label(v);
    break;
  case key::autonomy_state:
    r.each([&](Token a, Token b) {
      if (a.code == key::current_state)
        n.autonomy = label(b);
    });
    break;
  }
}
void NationReader::politics(Nation &n) {
  r.each([&](Token k, Token v) {
    switch (k.code) {
    case key::ruling_party:
      n.ruling_party = label(v);
      break;
    case key::political_power:
      n.political_power = number(v);
      break;
    case key::last_election:
      n.last_election = v.num();
      break;
    case key::election_frequency:
      n.election_frequency = v.num();
      break;
    case key::elections_allowed:
      n.elections_allowed = v.num();
      break;
    case key::parties:
      r.each([&](Token party, Token) {
        auto &entry = n.parties[label(party)];
        auto &p = entry.profile;
        r.each([&](Token a, Token b) {
          if (a.code == key::name)
            p.name = label(b);
          if (a.code == key::long_name)
            p.long_name = label(b);
          if (a.code == key::popularity)
            entry.popularity = number(b);
          if (a.code == key::country_leader)
            r.each([&](Token, Token leader) {
              // Several candidates may be serialized. Keep only the first
              // entry, with its own sub-ideology and character reference.
              if (!leader.object() || p.leader.id)
                return;
              r.each([&](Token x, Token y) {
                if (x.code == key::ideology)
                  p.ideology = label(y);
                if (x.code == key::character)
                  p.leader.id = id(y);
              });
            });
        });
      });
      break;
    case key::ideas:
      r.each([&](Token, Token x) { n.ideas.push_back(label(x)); });
      break;
    case key::timed_idea: {
      string idea;
      int days = 0;
      r.each([&](Token a, Token b) {
        if (a.code == key::idea)
          idea = label(b);
        if (a.code == key::days)
          days = b.num();
      });
      if (!idea.empty())
        n.timed_ideas[idea] = days;
      break;
    }
    }
  });
}
void NationReader::technology(Nation &n) {
  // Technologies include completed and suspended work. Only membership in
  // slots proves a technology is being researched at this snapshot.
  map<string, Research> progress;
  r.each([&](Token k, Token) {
    if (k.code == key::slots)
      r.each([&](Token tech, Token) {
        auto &slot = n.research.emplace_back();
        if (tech.code != key::empty)
          slot.technology = label(tech);
        r.each([&](Token a, Token b) {
          if (a.code == key::points_factor)
            slot.factor = number(b);
        });
      });
    if (k.code != key::technologies)
      return;
    r.each([&](Token tech, Token) {
      Technology t;
      Research w;
      r.each([&](Token a, Token b) {
        switch (a.code) {
        case key::level:
          t.level = b.num();
          break;
        case key::date:
          t.hours = b.num();
          break;
        case key::research_points:
          w.points = number(b);
          break;
        case key::locked_design_team:
          w.design_team = label(b);
          break;
        case key::bonus:
          w.bonus = number(b);
          break;
        case key::ahead_reduction:
          w.ahead_reduction = number(b);
          break;
        }
      });
      if (t.level > 0)
        n.technologies[label(tech)] = t;
      else
        progress[label(tech)] = std::move(w);
    });
  });
  for (auto &slot : n.research) {
    auto i = progress.find(slot.technology);
    if (i == progress.end())
      continue;
    auto &w = i->second;
    slot.points = w.points;
    slot.bonus = w.bonus;
    slot.ahead_reduction = w.ahead_reduction;
    if (w.design_team != "none")
      slot.design_team = std::move(w.design_team);
  }
}
void NationReader::programs(Nation &n) {
  map<string, SpecialProject> pool;
  r.each([&](Token k, Token) {
    if (k.code == key::program) {
      string project;
      SpecialProject p;
      r.each([&](Token a, Token b) {
        if (a.code == key::project)
          project = label(b);
        if (a.code == key::province)
          p.province = b.num();
        if (a.code == key::building)
          p.building = label(b);
      });
      if (!project.empty())
        n.projects[project] = std::move(p);
    }
    if (k.code == key::project_pool)
      r.each([&](Token a, Token) {
        if (a.code != key::project)
          return;
        r.each([&](Token project, Token) {
          r.each([&](Token b, Token) {
            if (b.code != key::progress)
              return;
            r.each([&](Token c, Token) {
              if (c.code != key::prototype_state)
                return;
              r.each([&](Token x, Token y) {
                if (x.code == key::project_progress)
                  pool[label(project)].progress = y.num();
                if (x.code == key::iterations)
                  pool[label(project)].iterations = y.num();
              });
            });
          });
        });
      });
  });
  for (auto &[name, p] : n.projects) {
    auto i = pool.find(name);
    if (i != pool.end()) {
      p.progress = i->second.progress;
      p.iterations = i->second.iterations;
    }
  }
}
void NationReader::field(Nation &n, Token k, Token v) {
  switch (k.code) {
  case key::major:
    n.major = v.num();
    break;
  case key::command_power:
    n.command_power = number(v);
    break;
  case key::stability:
    n.stability = number(v);
    break;
  case key::war_support:
    n.war_support = number(v);
    break;
  case key::research_slot:
    n.research_slots = v.num();
    break;
  case key::politics:
    politics(n);
    break;
  case key::technology:
    technology(n);
    break;
  case key::program_status:
    programs(n);
    break;
  case key::fuel_status:
    fuel(n);
    break;
  case key::manpower:
    r.each([&](Token a, Token b) {
      if (a.code == key::current)
        n.manpower_current = b.num();
      if (a.code == key::exile_manpower)
        n.exile_manpower = b.num();
      if (a.code == key::max_exile_manpower)
        n.max_exile_manpower = b.num();
    });
    break;
  case key::experience_status:
    r.each([&](Token a, Token b) {
      if (a.code == key::army_experience)
        n.army_experience = number(b);
      if (a.code == key::navy_experience)
        n.navy_experience = number(b);
      if (a.code == key::air_experience)
        n.air_experience = number(b);
    });
    break;
  case key::equipment_market:
    r.each([&](Token a, Token) {
      if (a.code == key::market_stockpile)
        r.each([&](Token b, Token) {
          if (b.code == key::equipments)
            stock(n, true);
        });
    });
    break;
  case key::focus_tree:
    n.focus_tree = label(v);
    break;
  case key::focus:
    r.each([&](Token a, Token b) {
      switch (a.code) {
      case key::progress:
        n.focus_progress = number(b);
        break;
      case key::current:
      case key::current_continuous:
        n.current_focus = label(b);
        n.continuous_focus = a.code == key::current_continuous;
        break;
      case key::paused:
        n.focus_paused = b.num();
        break;
      case key::completed:
        n.completed_focuses.push_back(label(b));
        break;
      }
    });
    break;
  case key::dynamic_modifier:
    r.each([&](Token a, Token) {
      if (a.code != key::modifier)
        return;
      DynamicModifier m;
      r.each([&](Token x, Token y) {
        if (x.code == key::modifier)
          m.name = label(y);
        if (x.code == key::tag)
          m.tag = label(y);
        if (x.code == key::enabled)
          m.enabled = y.num();
      });
      if (!m.name.empty())
        n.modifiers.push_back(std::move(m));
    });
    break;
  case key::characters:
    r.each([&](Token a, Token) {
      if (a.code == key::appointed_advisors)
        r.each([&](Token, Token) {
          auto &p = n.advisors.emplace_back();
          r.each([&](Token x, Token y) {
            if (x.code == key::slot)
              p.slot = label(y);
            if (x.code == key::character)
              p.person.id = id(y);
          });
        });
    });
    break;
  }
}
void NationReader::finalize(Frame &f) const {
  // Unreleased tags also have politics, capital and default technology. Use
  // actual territory, governments in exile and live forces, not those defaults.
  std::set<string> active{f.player};
  for (auto &[id, state] : f.states) {
    active.insert(state.owner);
    auto controller = state.control();
    active.insert(controller);
    auto i = f.nations.find(controller);
    if (i == f.nations.end())
      continue;
    if (state.available_manpower)
      i->second.manpower_states += *state.available_manpower;
    else
      i->second.complete_pools = false;
  }
  for (auto &u : f.units)
    active.insert(u.country);
  for (auto &s : f.navy.ships)
    active.insert(s.country);
  std::erase_if(f.nations, [&](auto &entry) {
    auto &[tag, n] = entry;
    return !active.contains(tag) && n.exile_host.empty() &&
           !f.countries.at(tag).fighting;
  });
  // The global character list may follow countries. Resolve IDs only after
  // reading the complete save, retaining names of active officeholders only.
  auto resolve = [&](Character &person) {
    auto it = people.find(person.id);
    if (it != people.end())
      person = it->second;
  };
  for (auto &[tag, n] : f.nations) {
    for (auto &[name, p] : n.parties)
      resolve(p.profile.leader);
    for (auto &a : n.advisors)
      resolve(a.person);
  }
}
} // namespace hoi4

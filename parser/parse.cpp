#include "binary.hpp"
#include "hoi4.hpp"
#include "keys.hpp"
#include "nation_reader.hpp"
#include "roster.hpp"
#include <algorithm>
#include <cstdio>
#include <fstream>
namespace hoi4 {
Names load_tokens(const Path &file) {
  std::ifstream stream(file);
  Names names;
  string s;
  int n;
  while (stream >> n && getline(stream, s)) {
    if (!s.empty() && s.back() == '\r')
      s.pop_back();
    if (n < 0 || n > 65535 || s.size() < 2 || s.front() != '\t' ||
        !names.emplace(n, s.substr(1)).second)
      throw std::runtime_error("Invalid dictionary row for " +
                               std::to_string(n));
  }
  if (stream.is_open() && !stream.eof())
    throw std::runtime_error("Invalid dictionary");
  if (names.empty())
    throw std::runtime_error("Missing dictionary: " + file.string());
  return names;
}
string game_date(int hours) {
  if (hours <= 0)
    throw std::runtime_error("Invalid game clock");
  int days = hours / 24, year = days / 365 - 5000, day = days % 365, month = 1;
  for (int len : {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31}) {
    if (day < len)
      break;
    day -= len;
    ++month;
  }
  char buf[40];
  snprintf(buf, sizeof buf, "%04d-%02d-%02d %02d:00", year, month, day + 1,
           hours % 24);
  return buf;
}
string Country::side(const string &tag) const {
  return faction ? "F:" + std::to_string(faction) : tag;
}
namespace {
struct Decoder {
  Reader r;
  const Names &names;
  Frame frame;
  NationReader nation{r, names};
  Decoder(View bytes, const Names &n) : r(bytes), names(n) {}
  string label(Token v) { return nation.label(v); }
  int id(Token v) { return nation.id(v); }
  void models() {
    r.each([&](Token k, Token v) {
      if (!v.object())
        return;
      Model m;
      m.type = label(k);
      r.each([&](Token a, Token b) {
        switch (a.code) {
        case key::id:
          m.id = id(b);
          break;
        case key::parent_id:
          m.parent = id(b);
          break;
        case key::name:
          m.name = label(b);
          break;
        case key::creator:
          m.creator = b.str();
          break;
        case key::modules:
          r.each([&](Token slot, Token module) {
            m.modules.emplace_back(label(slot), label(module));
          });
          break;
        }
      });
      if (m.id)
        frame.models.push_back(std::move(m));
    });
  }
  void templates() {
    r.each([&](Token k, Token) {
      if (k.code != key::division_template)
        return;
      Template t;
      r.each([&](Token a, Token b) {
        switch (a.code) {
        case key::id:
          t.id = id(b);
          break;
        case key::name:
          t.name = label(b);
          break;
        case key::country:
          t.country = b.str();
          break;
        case key::division_names_group:
          t.name_group = label(b);
          break;
        case key::regiments:
        case key::support:
          r.each([&](Token battalion, Token) {
            t.battalions.emplace_back(
                a.code == key::support ? "support" : "line", label(battalion));
          });
          break;
        }
      });
      frame.templates.push_back(std::move(t));
    });
  }
  void faction() {
    Faction f;
    r.each([&](Token k, Token v) {
      switch (k.code) {
      case key::id:
        f.id = id(v);
        break;
      case key::icon:
        f.icon = label(v);
        break;
      case key::faction_template:
        if (f.name.empty())
          f.name = label(v);
        break;
      case key::name:
        f.name = label(v);
        break;
      case key::color:
        r.each([&](Token, Token c) {
          f.rgb = ((f.rgb & 65535) << 8) | (c.num() & 255);
        });
        break;
      case key::members:
        r.each([&](Token, Token tag) { f.members.emplace_back(tag.str()); });
        break;
      }
    });
    frame.factions.push_back(std::move(f));
  }
  void war() {
    War w;
    r.each([&](Token k, Token v) {
      switch (k.code) {
      case key::first:
        w.a = v.str();
        break;
      case key::second:
        w.b = v.str();
        break;
      case key::start_date:
        w.start = v.num();
        break;
      case key::first_casualties:
        w.losses_a = v.num();
        break;
      case key::second_casualties:
        w.losses_b = v.num();
        break;
      case key::first_unknown_casualties:
        w.unknown_a = v.num();
        break;
      case key::second_unknown_casualties:
        w.unknown_b = v.num();
        break;
      case key::first_was_instigator:
        w.a_started = v.num();
        break;
      }
    });
    if (w.a.empty() || w.b.empty())
      r.fail("Incomplete war relation");
    frame.wars.push_back(std::move(w));
  }
  // Text imports can encode whole IC as integers even when another frame
  // has a fixed-point value for exactly the same field.
  static int64_t scaled(Token v) {
    return v.code == 12 || v.code == 20 ? v.num() * scale : v.num();
  }
  void history(const string &tag, const string &partner) {
    r.each([&](Token k, Token v) {
      if (k.code == key::ic_given || k.code == key::ic_received)
        frame.leases.push_back({k.code == key::ic_given ? "given" : "received",
                                tag, partner, 0, 0, 0, scaled(v)});
    });
  }
  void agreement(const string &tag) {
    string receiver;
    int contract = 0, since = 0;
    vector<Stock> delivered;
    r.each([&](Token k, Token v) {
      if (k.code == key::id)
        contract = id(v);
      if (k.code == key::active_since && !v.text())
        since = v.num();
      if (k.code == key::receiver && v.text())
        receiver = v.str();
      if (k.code == key::total_delivered && v.object())
        stock(delivered);
    });
    for (auto [model, amount] : delivered)
      if (model && amount > 0 && !receiver.empty())
        frame.leases.push_back(
            {"delivered", tag, receiver, contract, since, model, amount});
  }
  void script_ledger(const string &tag, const ScriptValues &vars) {
    // Origion keeps a shared ledger. Never interpret arbitrary *_sent
    // variables from other mods as deliveries.
    if (tag != "ENG" || !vars.contains("lend_lease_side_progress"))
      return;
    for (auto &[name, value] : vars)
      if (name.ends_with("_sent") || name == "lend_lease_side_progress")
        frame.leases.push_back({name, tag, "", 0, 0, 0, value});
  }
  void diplomacy(Nation &n, const string &tag) {
    r.each([&](Token k, Token v) {
      nation.diplomacy(n, k, v);
      if (k.code == key::active_relations)
        r.each([&](Token other, Token v) {
          if (v.object())
            r.each([&](Token a, Token b) {
              if (a.code == key::lend_lease_to_allies_history && b.object() &&
                  other.text())
                history(tag, string(other.str()));
              if (a.code == key::war_relation)
                war();
              if (a.code == key::puppet) {
                string master, subject;
                r.each([&](Token k, Token v) {
                  if (k.code == key::first)
                    master = label(v);
                  if (k.code == key::second)
                    subject = label(v);
                });
                if (!master.empty() && !subject.empty() && master != subject)
                  frame.overlords[subject] = master;
              }
            });
        });
    });
  }
  void stock(vector<Stock> &items) {
    r.each([&](Token k, Token) {
      if (k.code != key::equipment)
        return;
      Stock item;
      r.each([&](Token a, Token b) {
        if (a.code == key::id)
          item.model = id(b);
        if (a.code == key::amount)
          item.amount = scaled(b);
      });
      items.push_back(item);
    });
  }
  void deployment(const string &tag) {
    // Each active line holds actual model counts. Neither a conveyor's
    // repeats nor the line's requested amount represent further equipment.
    r.each([&](Token conveyor, Token) {
      if (conveyor.code != key::military_deployment_conveyor)
        return;
      r.each([&](Token line, Token) {
        if (line.code != key::military_deployment_line)
          return;
        r.each([&](Token group, Token) {
          if (group.code != key::military_deployment)
            return;
          r.each([&](Token field, Token v) {
            if (field.code != key::equipment || !v.object())
              return;
            vector<Stock> items;
            stock(items);
            for (const auto &item : items)
              if (item.amount > 0)
                frame.deploying[tag][item.model] += item.amount;
          });
        });
      });
    });
  }
  void personnel(Unit &u) {
    map<string, Personnel> by_tag;
    r.each([&](Token k, Token) {
      if (k.code != key::army_manpower_value &&
          k.code != key::army_manpower_need)
        return;
      r.each([&](Token a, Token) {
        if (a.code != key::value)
          return;
        string tag;
        int n = 0;
        r.each([&](Token b, Token v) {
          if (b.code == key::tag)
            tag = v.str();
          if (b.code == key::value)
            n = v.num();
        });
        auto &src = by_tag[tag];
        src.tag = tag;
        if (k.code == key::army_manpower_value)
          src.actual += n;
        else
          src.required += n;
      });
    });
    for (auto &[tag, src] : by_tag) {
      u.people += src.actual;
      u.required += src.required;
      u.sources.push_back(src);
    }
  }
  void unit(Unit &u, AirWing *wing = nullptr) {
    r.each([&](Token k, Token v) {
      if (wing && read_air_wing(r, k, v, *wing, names))
        return;
      switch (k.code) {
      case key::id:
        u.id = nation.id(v, &u.id_type);
        break;
      case key::logical_country:
      case key::tag:
        u.logical = v.str();
        break;
      case key::location:
        u.province = v.num();
        break;
      case key::division_template_id:
        u.design = id(v);
        break;
      case key::name:
        u.name = label(v);
        break;
      case key::division_name:
        r.each([&](Token a, Token b) {
          if (a.code == key::name || a.code == key::override)
            u.name = label(b);
          if (a.code == key::name_order)
            u.name_order = b.num();
          if (a.code == key::type)
            u.name_type = b.num();
        });
        break;
      case key::strength:
        u.strength = v.num();
        break;
      case key::organisation:
        u.organisation = v.num();
        break;
      case key::fuel:
        u.fuel = v.num();
        break;
      case key::experience:
        u.experience = v.num();
        break;
      case key::army_manpower:
        personnel(u);
        break;
      case key::equipment:
        stock(u.stock);
        break;
      case key::count:
        u.capacity = v.num();
        break;
      case key::manpower:
        u.people = v.num();
        break;
      case key::transferring_to:
        u.transfer = v.num();
        break;
      case key::deployment:
        u.deployment = v.num();
        break;
      }
    });
    if (!u.id)
      r.fail("Unit without ID");
  }
  void buildings(vector<Building> &list) {
    r.each([&](Token k, Token v) {
      if (!v.object())
        return;
      auto &b = list.emplace_back();
      b.type = label(k);
      r.each([&](Token field, Token val) {
        if (field.code == key::level)
          b.level = val.num();
        if (field.code == key::healthy_levels)
          b.healthy = val.num();
        if (field.code == key::partial_health)
          b.partial = val.num();
      });
    });
  }
  void line_inputs(vector<Input> &inputs) {
    r.each([&](Token, Token resource) {
      if (!resource.object())
        return;
      Input input;
      r.each([&](Token a, Token b) {
        if (a.code == key::resource)
          input.resource = label(b);
        if (a.code == key::amount)
          input.amount = b.num();
        if (a.code == key::need)
          input.need = b.num();
      });
      if (!input.resource.empty())
        inputs.push_back(std::move(input));
    });
  }
  void extra_line(Industry &ind, char kind) {
    auto &line = ind.extra_lines[kind].emplace_back();
    r.each([&](Token k, Token v) {
      if (k.code == key::active_factories)
        line.active = v.num();
      if (k.code == key::resources)
        line_inputs(line.inputs);
    });
    if (line.active < 0)
      r.fail("Invalid extra production line");
  }
  void production_line(Industry &ind, char kind) {
    auto &line = ind.lines.emplace_back();
    line.kind = kind;
    r.each([&](Token k, Token v) {
      switch (k.code) {
      case key::id:
        line.id = id(v);
        break;
      case key::priority:
        line.priority = v.num();
        break;
      case key::equipment_variant_index:
        line.model = id(v);
        break;
      case key::industrial_manufacturer:
        line.manufacturer = id(v);
        break;
      case key::active_factories:
        line.active = v.num();
        break;
      case key::requested_factories:
        line.requested = v.num();
        break;
      case key::queued_factories:
        line.queued = v.num();
        break;
      case key::amount:
        line.amount = v.num();
        break;
      case key::speed:
        line.speed = v.num();
        break;
      case key::produced:
        line.progress = v.num();
        break;
      case key::cost:
        line.cost = v.num();
        break;
      case key::to_repair:
        line.repair = v.num();
        break;
      case key::conversion:
      case key::is_converting:
        line.conversion |= v.num() != 0;
        break;
      case key::allied_build:
        line.allied = v.num();
        break;
      case key::building:
        r.each([&](Token a, Token b) {
          if (a.code == key::faction_template)
            line.building = label(b);
          if (a.code == key::location)
            line.location = b.num();
        });
        break;
      case key::rail_way:
        line.building = "rail_way";
        break;
      case key::factory_efficiencies:
        if (kind == 'M')
          r.each([&](Token, Token b) { line.efficiency.push_back(b.num()); });
        break;
      case key::resources:
        line_inputs(line.inputs);
        break;
      }
    });
    if (line.active < 0 || !line.id)
      r.fail("Invalid production line");
    if (line.efficiency.size() > size_t(line.active))
      line.efficiency.resize(line.active);
  }
  void production(Industry &ind, Nation &n) {
    r.each([&](Token k, Token) {
      if (k.code == key::equipments)
        nation.stock(n, false);
      if (k.code == key::energy_production_cost)
        nation.energy(n);
      if (k.code == key::cic_bank)
        r.each([&](Token a, Token b) {
          if (a.code == key::value)
            ind.bank = b.num();
        });
      if (k.code == key::production_licenses)
        r.each([&](Token a, Token) {
          if (a.code != key::owned_license)
            return;
          auto &x = ind.licenses.emplace_back();
          r.each([&](Token k, Token v) {
            switch (k.code) {
            case key::owner:
              x.owner = v.str();
              break;
            case key::giver:
              x.giver = v.str();
              break;
            case key::equipment:
              x.model = id(v);
              break;
            case key::required_cic:
              x.required = v.num();
              break;
            case key::lended_cic:
              x.lent = v.num();
              break;
            case key::start_date:
              x.start = v.num();
              break;
            }
          });
        });
      if (k.code == key::military_lines)
        production_line(ind, 'M');
      if (k.code == key::naval_lines)
        production_line(ind, 'N');
      if (k.code == key::railway_gun_lines)
        extra_line(ind, 'M');
      if (k.code == key::ship_refit_lines)
        extra_line(ind, 'N');
      if (k.code == key::general_lines)
        r.each([&](Token a, Token v) {
          if (v.object() &&
              (a.code == key::building || a.code == key::rail_way))
            production_line(ind, 'C');
        });
    });
  }
  void resources(Industry &ind, Nation &n, const string &tag) {
    r.each([&](Token k, Token v) {
      if (k.code == key::lend_lease && v.object()) {
        agreement(tag);
        return;
      }
      if (k.code != key::trade_export) {
        nation.resources(n, k);
        return;
      }
      auto &trade = ind.exports.emplace_back();
      r.each([&](Token a, Token b) {
        switch (a.code) {
        case key::id:
          trade.id = id(b);
          break;
        case key::country:
          trade.buyer = b.str();
          break;
        case key::receiver:
          trade.receiver = b.str();
          break;
        case key::resource:
          trade.resource = label(b);
          break;
        case key::delivered:
          trade.delivered = b.num();
          break;
        case key::efficiency:
          trade.efficiency = b.num();
          break;
        case key::efficiency_due_to_lost_convoys:
          trade.convoy_efficiency = b.num();
          break;
        case key::required_cic:
          trade.required = b.num();
          break;
        case key::lended_cic:
          trade.lent = b.num();
          break;
        case key::start_date:
          trade.start = b.num();
          break;
        }
      });
    });
  }
  void variables(ScriptValues &values) {
    r.each([&](Token k, Token v) {
      if (k.text() && v.code == 13)
        values[k.raw()] = v.num();
    });
  }
  void effects(vector<string> &effects) {
    r.each([&](Token, Token v) {
      if (!v.object())
        effects.push_back(label(v));
    });
  }
  void local_industry(LocalIndustry &s, Token k) {
    if (k.code == key::variables)
      variables(s.variables);
    if (k.code == key::resistance)
      r.each([&](Token a, Token b) {
        if (a.code == key::operational_status)
          s.occupied = b.num() != 0;
        if (a.code == key::occupied_country_tag)
          s.occupied_tag = label(b);
        if (a.code == key::compliance)
          s.compliance = b.num();
        if (a.code == key::resistance_modifiers ||
            a.code == key::compliance_modifiers)
          effects(s.modifiers);
      });
    if (k.code == key::dynamic_modifier)
      r.each([&](Token, Token entry) {
        if (!entry.object())
          return;
        string name;
        bool enabled = true;
        r.each([&](Token a, Token b) {
          if (a.code == key::modifier)
            name = label(b);
          if (a.code == key::enabled)
            enabled = b.num();
        });
        if (enabled && !name.empty())
          s.modifiers.push_back(name);
      });
  }
  void decisions(Industry &s) {
    // One completed, unexpired decision per target. An available decision or
    // its cooldown does not grant any factories.
    r.each([&](Token k, Token v) {
      if (!v.object() || (k.code != key::active_timed_decision &&
                          k.code != key::active_targeted_decision &&
                          k.code != key::active_targeted_timed_decision))
        return;
      string name;
      bool completed = false;
      int days = 0;
      r.each([&](Token a, Token b) {
        if (a.code == key::decision)
          name = label(b);
        if (a.code == key::state)
          completed = b.code == key::completed;
        if (a.code == key::days)
          days = b.num();
      });
      if (completed && days > 0 && !name.empty())
        s.decisions.push_back(name);
    });
  }
  void occupation(Industry &s) {
    r.each([&](Token k, Token v) {
      if (k.code == key::default_law)
        s.default_law = label(v);
      if (k.code != key::occupation || !v.object())
        return;
      r.each([&](Token country, Token entry) {
        if (!entry.object())
          return;
        auto &o = s.occupations[label(country)];
        r.each([&](Token a, Token b) {
          if (a.code == key::occupation_law)
            o.law = label(b);
          if (a.code == key::resistance_modifiers ||
              a.code == key::compliance_modifiers)
            effects(o.modifiers);
          if (a.code == key::occupation_law_list && b.object())
            r.each([&](Token state, Token law) {
              if (state.code == 12 || state.code == 20)
                o.overrides[state.num()] = label(law);
            });
        });
      });
    });
  }
  void reports(Report &report) {
    vector<int64_t> totals;
    bool valid = true;
    int64_t remaining = 0;
    bool first = false;
    r.each([&](Token k, Token v) {
      if (k.code == key::date)
        report.date = v.num();
      if (k.code == key::days)
        report.days = v.num();
      if (k.code == key::index)
        report.index = v.num();
      if (k.code == key::log && v.object()) {
        // Each entry is length-prefixed. Countries can have shorter
        // entries and the index can wrap around in a long campaign.
        r.each([&](Token, Token x) {
          if (x.code != 12 && x.code != 20) {
            valid = false;
          } else if (!remaining) {
            remaining = x.num();
            if (remaining < 1)
              valid = false;
            first = true;
          } else {
            if (first)
              totals.push_back(x.num());
            first = false;
            --remaining;
          }
        });
      }
      if (k.code == key::equipment_production || k.code == key::construction) {
        auto &items =
            k.code == key::construction ? report.construction : report.output;
        r.each([&](Token a, Token b) {
          if (auto value = b.num())
            items.emplace_back(label(a), value);
        });
      }
    });
    if (valid && !remaining && report.index >= 0 &&
        size_t(report.index) < totals.size())
      report.factory_days = totals[report.index];
  }
  void country(string tag) {
    auto &c = frame.countries[tag];
    auto &n = frame.nations[tag];
    r.each([&](Token a, Token b) {
      switch (a.code) {
      case key::cores:
        if (b.object())
          r.each([&](Token, Token v) { c.industry.cores.insert(v.num()); });
        break;
      case key::decision_status:
        if (b.object())
          decisions(c.industry);
        break;
      case key::occupation_status:
        if (b.object())
          occupation(c.industry);
        break;
      case key::variables:
        if (b.object())
          variables(c.industry.variables);
        script_ledger(tag, c.industry.variables);
        break;
      case key::buildings:
        buildings(c.industry.offsite);
        break;
      case key::production:
        production(c.industry, n);
        break;
      case key::deployment:
        if (b.object())
          deployment(tag);
        break;
      case key::resources:
        resources(c.industry, n, tag);
        break;
      case key::country_reports:
        reports(c.industry.report);
        frame.navy.countries[tag].set_report(c.industry.report);
        break;
      case key::original_tag:
        c.original = b.str();
        break;
      case key::cosmetic_tag:
        c.cosmetic = b.str();
        break;
      case key::capital:
        c.capital = b.num();
        break;
      case key::diplomacy:
        diplomacy(n, tag);
        break;
      case key::theatres:
        if (b.object())
          read_theatres(r, c.army);
        break;
      case key::units:
        r.each([&](Token k, Token) {
          if (k.code == key::division) {
            auto &u = frame.units.emplace_back();
            u.country = tag;
            unit(u);
          } else if (k.code == key::fleet)
            read_fleet(r, tag, frame.navy, names);
        });
        break;
      default:
        nation.field(n, a, b);
        read_navy_field(r, a, b, tag, frame.navy, names);
      }
    });
  }
  void air() {
    r.each([&](Token k, Token) {
      if (k.code == key::air_base) {
        Base b;
        r.each([&](Token a, Token v) {
          switch (a.code) {
          case key::id:
            b.id = id(v);
            break;
          case key::carrier:
            b.carrier = id(v);
            break;
          case key::state:
            b.state = v.num();
            break;
          case key::capacity:
            b.capacity = v.num();
            break;
          }
        });
        frame.bases[b.id] = b;
      } else if (k.text())
        r.each([&](Token a, Token value) {
          if (read_air_history(r, a, value, string(k.str()), frame.air_history))
            return;
          if (a.code != key::air_wing_pool)
            return;
          int base = 0, pool = 0;
          string role;
          size_t start = frame.units.size();
          r.each([&](Token b, Token v) {
            switch (b.code) {
            case key::id:
              pool = id(v);
              break;
            case key::definition:
              role = label(v);
              break;
            case key::air_base:
              base = id(v);
              break;
            case key::air_wings: {
              auto &u = frame.units.emplace_back();
              u.kind = 'W';
              u.country = k.str();
              auto &wing = frame.air_history.wings.emplace_back();
              unit(u, &wing);
              wing.tag = u.country;
              wing.unit = u.id;
              break;
            }
            }
          });
          for (size_t i = start; i < frame.units.size(); ++i) {
            auto &u = frame.units[i];
            u.role = role;
            u.base = base;
            u.pool = pool;
          }
        });
    });
  }
  void market() {
    r.each([&](Token k, Token) {
      if (k.code != key::contracts)
        return;
      r.each([&](Token a, Token) {
        if (a.code != key::purchase_contract)
          return;
        auto &x = frame.purchases.emplace_back();
        r.each([&](Token key, Token val) {
          switch (key.code) {
          case key::id:
            x.id = id(val);
            break;
          case key::days:
            x.days = val.num();
            break;
          case key::contract_definition:
            r.each([&](Token k, Token) {
              if (k.code != key::contract_draft)
                return;
              r.each([&](Token k, Token v) {
                if (k.code == key::buyer)
                  x.buyer = v.str();
                if (k.code == key::seller)
                  x.seller = v.str();
                if (k.code == key::speed)
                  x.speed = v.num();
              });
            });
            break;
          case key::contract_delivery_state:
            r.each([&](Token k, Token v) {
              if (k.code == key::factory_cic_progress)
                x.progress = v.num();
              if (k.code == key::equipment_transfer_progress)
                x.transfer = v.num();
              if (k.code == key::collected)
                x.collected = v.num();
            });
            break;
          case key::contract_meta:
            r.each([&](Token k, Token v) {
              if (k.code == key::cic)
                x.cic = v.num();
              if (k.code == key::completed)
                x.completed = v.num();
            });
            break;
          }
        });
      });
    });
  }
  void raid_location(Raid &raid, bool source) {
    int &province = source ? raid.source_province : raid.province;
    r.each([&](Token k, Token v) {
      if (k.code == key::province || k.code == key::leader_province)
        province = v.num();
      else if (k.code == key::building && v.object())
        r.each([&](Token field, Token value) {
          if (field.code == key::location)
            province = value.num();
        });
      else if (!source && k.code == key::state)
        raid.state = v.num();
      else if (source && k.code == key::tag)
        raid.source_tag = label(v);
      else if (source && k.code == key::type)
        raid.source_type = label(v);
    });
  }
  void raid_instance() {
    Raid raid;
    bool ended = false;
    r.each([&](Token k, Token v) {
      switch (k.code) {
      case key::id:
        raid.id = id(v);
        break;
      case key::type:
        raid.type = label(v);
        break;
      case key::victim_country:
        raid.victim = label(v);
        break;
      case key::end_date:
        raid.hours = v.num();
        break;
      case key::phase:
        ended = label(v) == "ENDED";
        break;
      case key::outcome: {
        auto result = label(v);
        if (result == "SUCCESS")
          raid.result = "success";
        else if (result == "LIMITED_SUCCESS")
          raid.result = "limited_success";
        else if (result == "CRITICAL_SUCCESS")
          raid.result = "critical_success";
        else if (result == "FAILURE")
          raid.result = "failure";
        break;
      }
      case key::target:
      case key::raid_source:
        if (v.object())
          raid_location(raid, k.code == key::raid_source);
        break;
      }
    });
    // Canceled plans also have ENDED, end_date and often a victim.
    if (ended && raid.id && raid.hours > 0 && !raid.type.empty() &&
        !raid.result.empty())
      frame.raids.push_back(std::move(raid));
  }
  void raids() {
    // Only the root registry has the outcome. Ignore AI plans, target
    // catalogues, cooldowns and the raid references on individual units.
    r.each([&](Token k, Token v) {
      if (k.code != key::countries || !v.object())
        return;
      r.each([&](Token, Token country) {
        if (!country.object())
          return;
        auto start = frame.raids.size();
        string tag;
        r.each([&](Token field, Token value) {
          if (field.code == key::tag)
            tag = label(value);
          else if (field.code == key::raid_instance && value.object())
            r.each([&](Token, Token instance) {
              if (instance.object())
                raid_instance();
            });
        });
        // The source base may belong to an ally. The enclosing country
        // identifies the attacker regardless of field order.
        if (tag.empty())
          frame.raids.resize(start);
        for (auto i = start; i < frame.raids.size(); ++i)
          frame.raids[i].attacker = tag;
      });
    });
  }
  Frame parse() {
    r.each(
        [&](Token k, Token v) {
          switch (k.code) {
          case key::date:
            frame.date = v.num();
            break;
          case key::version:
            frame.version = v.str();
            break;
          case key::game_unique_id:
            frame.game_id = v.str();
            break;
          case key::checksum:
            frame.checksum = v.str();
            break;
          case key::save_version:
            frame.save_version = v.num();
            break;
          case key::player_countries:
            if (v.object())
              read_seats(r, [&](const Seat &s) {
                if (!s.user.empty())
                  frame.lobby.emplace_back(s.tag, s.user);
              });
            break;
          case key::player:
            frame.player = v.str();
            break;
          case key::provinces:
            r.each([&](Token p, Token) {
              int province = p.text() ? std::stoi(p.raw()) : p.num();
              frame.province_ids.push_back(province);
              bool empty = true;
              r.each([&](Token a, Token b) {
                empty = false;
                if (a.code == key::controller)
                  frame.province_controllers[province] = b.str();
              });
              frame.has_empty_province |= empty;
            });
            break;
          case key::states:
            r.each([&](Token s, Token) {
              auto &state = frame.states[s.num()];
              r.each([&](Token a, Token b) {
                if (b.object())
                  local_industry(state.industry, a);
                if (a.code == key::manpower_pool)
                  r.each([&](Token k, Token v) {
                    if (k.code == key::available)
                      state.available_manpower = v.num();
                  });
                if (a.code == key::buildings)
                  buildings(state.buildings);
                if (a.code == key::owner)
                  state.owner = b.str();
                if (a.code == key::controller)
                  state.controller = b.str();
              });
            });
            break;
          case key::equipments:
            models();
            break;
          case key::division_templates:
            templates();
            break;
          case key::faction:
            faction();
            break;
          case key::character_manager:
            nation.characters();
            break;
          case key::countries:
            r.each([&](Token tag, Token) { country(string(tag.str())); });
            break;
          case key::equipment_market:
            market();
            break;
          case key::raids:
            if (v.object())
              raids();
            break;
          case key::strategic_air:
            air();
            break;
          default:
            if (!read_losses(r, k, v, frame.losses))
              read_navy_root_field(r, k, v, frame.navy, frame.losses, names);
          }
        },
        true);
    if (!frame.date || frame.countries.empty() || frame.states.empty() ||
        frame.checksum.empty())
      r.fail("Incomplete or unsupported save");
    if (!std::is_sorted(frame.province_ids.begin(), frame.province_ids.end()))
      std::sort(frame.province_ids.begin(), frame.province_ids.end());
    for (auto &f : frame.factions)
      for (auto &tag : f.members)
        frame.countries.at(tag).faction = f.id;
    for (auto &w : frame.wars)
      frame.countries.at(w.a).fighting = frame.countries.at(w.b).fighting =
          true;
    for (auto &[i, b] : frame.bases)
      if (b.carrier && frame.navy.ship_position.contains(b.carrier))
        b.province = frame.navy.ship_position.at(b.carrier);
    nation.finalize(frame);
    summarize(frame);
    return std::move(frame);
  }
};
} // namespace
Frame parse_save(View bytes, const Names &names) {
  return Decoder(bytes, names).parse();
}
// Backfill pre-v7 indexes directly from archived saves. This path needs
// neither the original mod files nor a machine-local token dictionary.
DeploymentStock deployment_stock(View bytes) {
  const Names names;
  Decoder d(bytes, names);
  d.r.each(
      [&](Token root, Token) {
        if (root.code != key::countries)
          return;
        d.r.each([&](Token tag, Token) {
          d.r.each([&](Token k, Token v) {
            if (k.code == key::deployment && v.object())
              d.deployment(string(tag.str()));
          });
        });
      },
      true);
  return std::move(d.frame.deploying);
}
// Supplement old indexes from the verified recording. Use the same decoders
// as a fresh import without needing the original profile or dictionary.
vector<LeaseReading> lend_lease(View bytes) {
  const Names names;
  Decoder d(bytes, names);
  d.r.each(
      [&](Token root, Token) {
        if (root.code != key::countries)
          return;
        d.r.each([&](Token country, Token) {
          const string tag(country.str());
          d.r.each([&](Token k, Token v) {
            if (!v.object())
              return;
            if (k.code == key::diplomacy) {
              Nation n;
              d.diplomacy(n, tag);
            } else if (k.code == key::resources) {
              d.r.each([&](Token field, Token block) {
                if (field.code == key::lend_lease && block.object())
                  d.agreement(tag);
              });
            } else if (k.code == key::variables && tag == "ENG") {
              ScriptValues vars;
              d.variables(vars);
              d.script_ledger(tag, vars);
            }
          });
        });
      },
      true);
  return std::move(d.frame.leases);
}
// Older imports recorded building conversions but missed is_converting on
// military lines. Reuse the import decoder without requiring the mod profile.
map<string, vector<Pair>> equipment_conversions(View bytes) {
  const Names names;
  Decoder d(bytes, names);
  map<string, vector<Pair>> result;
  d.r.each(
      [&](Token root, Token) {
        if (root.code != key::countries)
          return;
        d.r.each([&](Token tag, Token) {
          d.r.each([&](Token k, Token v) {
            if (k.code != key::production || !v.object())
              return;
            Industry ind;
            d.r.each([&](Token field, Token block) {
              if (field.code == key::military_lines && block.object())
                d.production_line(ind, 'M');
            });
            for (const auto &line : ind.lines)
              if (line.conversion)
                result[string(tag.str())].emplace_back(line.id, line.model);
          });
        });
      },
      true);
  return result;
}
} // namespace hoi4

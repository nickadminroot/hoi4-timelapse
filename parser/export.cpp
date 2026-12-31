#include "export.hpp"
#include "schema.hpp"
#include <iostream>
#include <numeric>
#include <optional>
#include <set>
#include <sqlite3.h>
#include <tuple>
namespace hoi4 {
namespace fs = std::filesystem;
namespace {
// Prepared statements are scoped to one import. Write to a scratch database,
// publish by a no-clobber link only after every frame has been checked.
class DB {
  sqlite3 *db = nullptr;
  map<string, sqlite3_stmt *> statements;
  void check(int rc) const {
    if (rc != SQLITE_OK)
      throw std::runtime_error(sqlite3_errmsg(db));
  }
  static int bind(sqlite3_stmt *s, int i, const string &v) {
    return sqlite3_bind_text(s, i, v.data(), v.size(), SQLITE_TRANSIENT);
  }
  static int bind(sqlite3_stmt *s, int i, double v) {
    return sqlite3_bind_double(s, i, v);
  }
  template <std::integral T> static int bind(sqlite3_stmt *s, int i, T v) {
    return sqlite3_bind_int64(s, i, v);
  }
  template <class T>
  static int bind(sqlite3_stmt *s, int i, std::optional<T> v) {
    return v ? bind(s, i, *v) : sqlite3_bind_null(s, i);
  }

public:
  explicit DB(const Path &file) {
    if (sqlite3_open(file.c_str(), &db) != SQLITE_OK) {
      string error = sqlite3_errmsg(db);
      sqlite3_close(db);
      throw std::runtime_error(error);
    }
  }
  DB(const DB &) = delete;
  ~DB() {
    for (auto &[name, s] : statements)
      sqlite3_finalize(s);
    sqlite3_close(db);
  }
  void sql(const char *q) {
    check(sqlite3_exec(db, q, nullptr, nullptr, nullptr));
  }
  template <class... Args>
  void row(const string &table, const Args &...values) {
    auto &s = statements[table];
    if (!s) {
      string q = "INSERT INTO " + table + " VALUES (?";
      for (size_t i = 1; i < sizeof...(Args); ++i)
        q += ",?";
      q += ")";
      check(sqlite3_prepare_v2(db, q.c_str(), -1, &s, nullptr));
    }
    int i = 0;
    (check(bind(s, ++i, values)), ...);
    if (sqlite3_step(s) != SQLITE_DONE)
      throw std::runtime_error(table + ": " + sqlite3_errmsg(db));
    check(sqlite3_reset(s));
  }
};
std::optional<int> ref(int n) { return n ? std::optional(n) : std::nullopt; }
std::optional<string> text(const string &v) {
  return v.empty() ? std::nullopt : std::optional(v);
}
std::optional<double> cost(const map<string, double> &costs, const string &id) {
  auto i = costs.find(id);
  if (i == costs.end() || i->second <= 0)
    return std::nullopt;
  return i->second;
}
// Compare the complete ordered list with the last snapshot of this country.
// No append-only assumption: technologies, ideas or focuses can disappear.
template <class T> struct Revisions {
  int sequence = 0;
  map<string, std::pair<int, T>> snapshots;
  template <class F> int put(const string &tag, const T &items, F write) {
    auto &[revision, previous] = snapshots[tag];
    if (!revision || previous != items) {
      previous = items;
      revision = ++sequence;
      int seq = 0;
      for (auto &v : items)
        write(revision, ++seq, v);
    }
    return revision;
  }
};
struct Writer {
  DB db;
  AirTimeline air;
  const Map &m;
  map<string, int> aliases;
  map<int, std::pair<int, Model>> models;
  map<int, std::pair<int, Template>> designs;
  int model_seq = 0, template_seq = 0, last_run = 0;
  int run_start = 0;
  std::set<std::tuple<string, int, int>> seen_raids;
  vector<int> lengths;
  // The same numeric division ID can coexist in different type namespaces.
  // Keep the first key unchanged. Allocate aliases outside the 32-bit save
  // range once per campaign, so routes survive changes in roster order.
  map<int, map<int, int64_t>> division_keys;
  int64_t next_alias = int64_t{1} << 32;
  int64_t unit_key(const Unit &u) {
    if (u.kind != 'D')
      return u.id;
    auto &types = division_keys[u.id];
    auto [it, added] = types.try_emplace(u.id_type, u.id);
    if (added) {
      if (types.size() > 1)
        it->second = next_alias++;
      db.row("division_ids", it->second, u.id_type, u.id);
    }
    return it->second;
  }
  Revisions<vector<string>> idea_sets, focus_sets;
  Revisions<map<string, Technology>> tech_sets;
  Revisions<vector<DynamicModifier>> modifier_sets;
  Revisions<vector<Advisor>> advisor_sets;
  map<PartyProfile, int> party_profiles;
  Writer(const Path &file, const Map &world, const Options &opt)
      : db(file), m(world) {
    db.sql("PRAGMA synchronous=OFF; PRAGMA journal_mode=OFF; PRAGMA "
           "cache_size=-65536; BEGIN;");
    db.sql(schema);
    auto mode = opt.mode;
    db.row("metadata", "equipment_conversions", "1");
    db.row("metadata", "km_per_pixel", std::to_string(opt.geography.km_per_px));
    db.row("metadata", "pocket_distance",
           std::to_string(opt.geography.max_gap));
    db.row("metadata", "pocket_area", std::to_string(opt.geography.max_area));
    db.row("metadata", "width", std::to_string(m.width));
    db.row("metadata", "height", std::to_string(m.height));
    db.row("metadata", "land",
           mode == Land::Both        ? "both"
           : mode == Land::Continent ? "continent"
                                     : "landmass");
    for (auto &[id, p] : m.provinces)
      db.row("provinces", id, ref(p.state), p.rgb, p.continent, ref(p.landmass),
             p.land, p.blocked, p.center.x, p.center.y);
    for (auto &[id, p] : m.airports)
      db.row("airports", id, m.airport_province.at(id), p.x, p.y);
    for (auto &[tag, col] : m.colors)
      db.row("colors", tag, col);
    for (auto &e : m.borders) {
      int id = lengths.size(), len = 0, seq = 0;
      for (auto s : e.segments) {
        db.row("segments", id, ++seq, s.x, s.y, s.dx, s.dy);
        len += s.dx + s.dy;
      }
      db.row("borders", id, e.a, e.b, len);
      lengths.push_back(len);
    }
  }
  void equipment(int n, const Frame &f) {
    for (auto &v : f.models) {
      auto &[rev, last] = models[v.id];
      if (!rev || last != v) {
        last = v;
        rev = ++model_seq;
        db.row("designs", rev, v.id, ref(v.parent), v.type, v.name, v.creator,
               category(v.type));
        for (auto &[slot, module] : v.modules)
          db.row("modules", rev, slot, module);
      }
      db.row("models", n, v.id, rev);
    }
    for (auto &v : f.templates) {
      auto &[rev, last] = designs[v.id];
      if (!rev || last != v) {
        last = v;
        rev = ++template_seq;
        db.row("templates", rev, v.id, v.name, v.country, v.name_group);
        for (auto &[k, b] : v.battalions)
          db.row("battalions", rev, k, b);
      }
      db.row("division_templates", n, v.id, rev);
    }
  }
  static double fixed(int64_t x) { return double(x) / scale; }
  void industry_access(int n, const Frame &f) {
    auto variables = [&](const string &tag, int state,
                         const ScriptValues &values) {
      for (const auto &[name, v] : values)
        if (m.national_rules.industry_variables.contains(name))
          db.row("industry_variables", n, tag, state, name, fixed(v));
    };
    for (const auto &[tag, c] : f.countries) {
      variables(tag, 0, c.industry.variables);
      int seq = 0;
      for (const auto &decision : c.industry.decisions)
        db.row("industry_decisions", n, tag, ++seq, decision);
      auto &r = c.industry.report;
      const auto master = f.overlords.find(tag);
      auto country = f.nations.find(tag);
      auto legitimacy = country != f.nations.end() ? country->second.legitimacy
                                                   : std::nullopt;
      if (master != f.overlords.end() || r.factory_days || legitimacy)
        db.row("industry_accounts", n, tag,
               master != f.overlords.end() ? text(master->second)
                                           : std::nullopt,
               r.date, r.index, r.days, r.factory_days, legitimacy);
    }
    for (const auto &[id, s] : f.states) {
      bool plants = false;
      for (const auto &b : s.buildings)
        if (b.type == "industrial_complex" || b.type == "arms_factory" ||
            b.type == "dockyard") {
          db.row("industry_buildings", n, id, b.type, b.level, b.healthy,
                 fixed(b.partial));
          plants |= b.level > 0;
        }
      if (!plants || !f.countries.contains(s.control()))
        continue;
      const auto &local = s.industry;
      const auto tag = s.control();
      const auto &c = f.countries.at(tag).industry;
      bool core = c.cores.contains(id);
      bool owner_core = f.countries.contains(s.owner) &&
                        f.countries.at(s.owner).industry.cores.contains(id);
      variables(tag, id, local.variables);
      int seq = 0;
      auto effects = [&](const vector<string> &list) {
        for (const auto &v : list)
          db.row("industry_effects", n, id, ++seq, v);
      };
      effects(local.modifiers);
      string law;
      if (local.occupied) {
        law = c.default_law;
        auto entry = c.occupations.find(local.occupied_tag);
        if (entry != c.occupations.end()) {
          const auto &o = entry->second;
          if (!o.law.empty())
            law = o.law;
          if (o.overrides.contains(id))
            law = o.overrides.at(id);
          effects(o.modifiers);
        }
      }
      db.row("industry_access", n, id, core, owner_core,
             local.occupied ? text(local.occupied_tag) : std::nullopt,
             fixed(local.compliance), text(law));
    }
  }
  void nations(int frame, const Frame &f) {
    auto &rules = m.national_rules;
    auto group = [&](const string &id) -> string {
      auto i = rules.idea_groups.find(id);
      return i == rules.idea_groups.end() ? string{} : i->second;
    };
    for (auto &[tag, n] : f.nations) {
      int ideas = idea_sets.put(tag, n.ideas, [&](int rev, int seq, auto &id) {
        db.row("idea_sets", rev, seq, id, text(group(id)));
      });
      int focuses = focus_sets.put(tag, n.completed_focuses,
                                   [&](int rev, int seq, auto &id) {
                                     db.row("focus_sets", rev, seq, id);
                                   });
      int techs =
          tech_sets.put(tag, n.technologies, [&](int rev, int, auto &t) {
            db.row("tech_sets", rev, t.first, t.second.level,
                   ref(t.second.hours));
          });
      int modifiers =
          modifier_sets.put(tag, n.modifiers, [&](int rev, int seq, auto &mod) {
            db.row("modifier_sets", rev, seq, mod.name, text(mod.tag),
                   mod.enabled);
          });
      string economy, trade, conscription;
      for (auto &idea : n.ideas) {
        auto category = group(idea);
        if (category == "economy")
          economy = idea;
        if (category == "trade_laws")
          trade = idea;
        if (category == "mobilization_laws")
          conscription = idea;
      }
      string ideology;
      for (auto &[key, party] : n.parties) {
        auto &p = party.profile;
        if (key == n.ruling_party)
          ideology = p.ideology;
        // Popularity changes daily. Names and leaders change independently
        // and even the same character ID can acquire a different name.
        auto [it, added] =
            party_profiles.try_emplace(p, party_profiles.size() + 1);
        if (added)
          db.row("party_profiles", it->second, p.name, p.long_name,
                 text(p.ideology), ref(p.leader.id), p.leader.token,
                 p.leader.name);
        db.row("party_popularity", frame, tag, key, party.popularity,
               it->second);
      }
      int advisors =
          advisor_sets.put(tag, n.advisors, [&](int rev, int seq, auto &a) {
            db.row("advisor_sets", rev, seq, a.slot, ref(a.person.id),
                   a.person.token, a.person.name);
          });
      auto history = [&](double value) -> std::optional<double> {
        if (!n.fuel_hours.all())
          return std::nullopt;
        return value;
      };
      db.row("nations", frame, tag, n.major, n.capitulated,
             ref(n.capitulated_hours), text(n.exile_host), text(n.autonomy),
             text(n.ruling_party), text(ideology), n.political_power,
             n.stability, n.war_support, n.elections_allowed,
             ref(n.last_election), n.election_frequency, n.command_power,
             n.army_experience, n.navy_experience, n.air_experience,
             n.manpower(), n.manpower_states, n.manpower_current,
             n.exile_manpower, n.max_exile_manpower, n.fuel, n.max_fuel,
             history(n.fuel_gain_24h), history(n.fuel_consumed_24h),
             text(economy), text(trade), text(conscription), text(n.focus_tree),
             text(n.current_focus), n.focus_progress,
             cost(rules.focus_costs, n.current_focus), n.focus_paused,
             n.continuous_focus, n.completed_focuses.size(), n.research_slots,
             n.technologies.size(), ideas, focuses, techs, modifiers, advisors);
      for (auto &[model, s] : n.stockpiles)
        if (s.amount || s.market)
          db.row("stockpiles", frame, tag, model, s.amount, s.market);
      for (auto &[resource, b] : n.resources)
        db.row("national_resources", frame, tag, resource, fixed(b.produced),
               fixed(b.imported), fixed(b.exported), fixed(b.to_export),
               fixed(b.base_export), fixed(b.subject_transfer),
               fixed(b.available), fixed(b.projects), fixed(b.production),
               fixed(b.balance()), fixed(b.energy_amount),
               fixed(b.energy_need));
      for (auto &[key, days] : n.timed_ideas)
        db.row("timed_ideas", frame, tag, key, days);
      int slot = 0;
      for (auto &r : n.research)
        db.row("research", frame, tag, ++slot, text(r.technology), r.points,
               cost(rules.research_costs, r.technology), r.factor, r.bonus,
               r.ahead_reduction, text(r.design_team));
      for (auto &[name, p] : n.projects)
        db.row("special_projects", frame, tag, name, p.building,
               ref(p.province), p.progress, p.iterations);
    }
  }
  void statistics(int n, const Frame &f) {
    auto put = [&](const string &scope, const string &tag, const Stats &s) {
      db.row("metrics", n, scope, tag, s.civilian, s.military, s.dockyards,
             s.healthy_civ, s.healthy_mil, s.healthy_dock, s.trade_in,
             s.trade_out, s.civ_after_trade, s.active_civ, s.active_mil,
             s.active_dock, s.civ_ic, s.mil_ic, s.naval_ic, s.repair_ic,
             s.divisions, s.soldiers, s.required, s.tanks, s.wings, s.planes,
             s.air_crew, s.ships, s.submarines, s.sailors, s.convoys,
             s.ships_built, s.convoys_built, s.ships_sunk, s.ships_lost,
             s.convoys_lost, s.war_casualties, s.unknown_casualties,
             s.est_civ_ic, s.est_mil_ic, s.est_naval_ic, s.observed_casualties,
             s.observed_hulls, s.observed_refits, s.logged_equipment,
             s.observed_equipment, s.offsite_civ, s.offsite_mil, s.offsite_dock,
             s.license_in, s.license_out, s.market_in_ic, s.market_out_ic,
             s.cic_bank);
    };
    for (auto &[tag, s] : f.stats)
      put("country", tag, s);
    for (auto &[side, s] : f.sides)
      put("side", side, s);
    industry_access(n, f);
    for (auto &[tag, c] : f.countries) {
      auto &ind = c.industry;
      for (auto &t : ind.licenses)
        db.row("licenses", n, t.owner, t.giver, t.model, t.start, t.required,
               t.lent);
      for (auto &t : ind.exports)
        db.row("trade", n, tag, t.buyer, t.receiver, t.id, t.resource, t.start,
               fixed(t.delivered), t.required, t.lent, fixed(t.efficiency),
               fixed(t.convoy_efficiency));
      for (auto &l : ind.lines) {
        string kind(1, l.kind);
        db.row("production", n, tag, kind, l.id, l.priority, ref(l.model),
               ref(l.manufacturer), l.active, l.requested, l.queued, l.amount,
               fixed(l.speed), fixed(l.progress), fixed(l.cost), l.building,
               ref(l.location), l.repair, l.conversion, l.allied);
        int slot = 0;
        for (auto x : l.efficiency)
          db.row("factory_slots", n, tag, l.id, ++slot, x);
        for (auto &x : l.inputs)
          db.row("line_resources", n, tag, kind, l.id, x.resource,
                 fixed(x.amount), fixed(x.need));
      }
      for (auto &[kind, lines] : ind.extra_lines) {
        int index = 0;
        for (auto &line : lines) {
          ++index;
          for (auto &x : line.inputs)
            db.row("extra_line_resources", n, tag, string(1, kind), index,
                   line.active, x.resource, fixed(x.amount), fixed(x.need));
        }
      }
      auto &r = ind.report;
      for (auto &[k, v] : r.output)
        db.row("reports", n, tag, r.date, r.days, r.index, "equipment", k,
               fixed(v));
      for (auto &[k, v] : r.construction)
        db.row("reports", n, tag, r.date, r.days, r.index, "construction", k,
               v);
    }
    for (auto &x : f.purchases)
      db.row("market", n, x.id, x.buyer, x.seller, x.speed, fixed(x.cic),
             x.days, x.completed, fixed(x.progress), fixed(x.transfer),
             fixed(x.collected));
    for (auto &s : f.navy.ships)
      db.row("ships", n, s.id, s.country, s.model, s.definition, s.fleet,
             s.task_force_type, s.task_force, s.province, s.name, s.name_type,
             s.name_order, s.manpower, s.max_manpower, fixed(s.strength),
             fixed(s.organisation), fixed(s.experience), s.critical_damage,
             s.sunk_convoys, s.exile_tag);
    for (auto &t : f.navy.task_forces)
      db.row("task_forces", n, t.type, t.id, t.country, t.logical_country,
             t.fleet, t.fleet_name, t.name, t.province, t.home_base, t.mission,
             t.detached_activity, t.repair_target, fixed(t.fuel),
             fixed(t.requested));
    for (auto &s : f.ship_changes)
      db.row("ship_changes", n, s.tag, s.ship, ref(s.old_model), s.model);
    for (auto &b : f.navy.combats) {
      db.row("naval_combats", n, b.id, b.province, b.duration);
      for (auto &u : b.members)
        db.row("naval_members", n, b.id, u.attacker, u.number, ref(u.ship), u.tag,
               u.definition, u.name, u.state, u.arrival, u.sunk_by);
    }
    for (auto &s : f.navy.sunk_ships)
      db.row("sunk_ships", n, s.country, s.model, s.name, s.definition, s.date,
             s.province, s.battle, s.killer_country, s.killer_name,
             s.killer_definition);
    for (auto &s : f.navy.sunk_convoys)
      db.row("sunk_convoys", n, s.owner, s.killer_country, s.month, s.convoys);
    for (auto &g : f.losses.logs) {
      for (auto &e : g.equipment)
        for (auto &i : e.items)
          db.row("equipment_log", n, g.tag, g.group, e.kind, e.reason, e.date,
                 i.model, i.amount);
      for (auto &e : g.manpower)
        db.row("manpower_log", n, g.tag, g.group, e.reason, e.date,
               e.mp_losses[0], e.mp_losses[1], e.mp_losses[2]);
    }
    for (auto &d : f.loss_changes)
      db.row("loss_changes", n, d.tag, d.group, d.reason, d.date, d.model,
             d.amount);
    for (const auto &b : f.losses.active) {
      for (bool attacker : {false, true}) {
        const auto &s = attacker ? b.attacker : b.defender;
        string tags;
        for (const auto &t : s.tags)
          tags += (tags.empty() ? "" : " ") + t;
        db.row("land_combat", n, b.id, b.province, b.duration, attacker, tags,
               s.people, fixed(s.ground_org), fixed(s.ground_str),
               fixed(s.air_org), fixed(s.air_str));
        for (auto [type, id] : s.front)
          db.row("land_participants", n, b.id, attacker, type, id);
      }
    }
    for (auto &b : f.losses.battles) {
      db.row("battles", n, b.id, b.date, b.province, b.defensive_victory,
             b.player_is_attacker, b.snow, b.overrun);
      for (bool attacker : {false, true}) {
        auto &s = attacker ? b.attacker : b.defender;
        db.row("battle_sides", n, b.id, attacker, s.leader, s.manpower_lost,
               fixed(s.manpower_lost_air_factor));
        for (auto &tag : s.tags)
          db.row("battle_countries", n, b.id, attacker, tag);
        for (bool recovered : {false, true})
          for (auto &e : recovered ? s.recovered : s.lost)
            db.row("battle_equipment", n, b.id, attacker, recovered, e.model,
                   e.amount);
      }
    }
    for (auto &g : f.losses.supply) {
      auto buffer = [&](const string &kind, const auto &entries) {
        for (size_t j = 0; j < entries.size(); ++j)
          if (entries[j])
            db.row("supply_log", n, g.tag, kind, g.daily_losses_index, j,
                   entries[j], g.last_lost_train_province);
      };
      buffer("railways", g.railways);
      buffer("trains", g.trains);
      buffer("trucks_attrition", g.trucks_attrition);
      buffer("trucks_killed", g.trucks_killed);
    }
  }
  void raids(int n, const Frame &f) {
    // Ended raids persist across saves. On rollback, the restored history
    // predating the new run must not become a burst of new events.
    if (last_run != f.run) {
      run_start = f.date;
      seen_raids.clear();
    }
    for (const auto &raid : f.raids) {
      if (raid.hours < run_start || raid.hours > f.date ||
          !seen_raids.emplace(raid.attacker, raid.id, raid.hours).second)
        continue;
      int state = raid.state;
      if (auto it = m.provinces.find(raid.province);
          !state && it != m.provinces.end())
        state = it->second.state;
      db.row("raids", n, raid.id, raid.hours, raid.attacker, raid.victim,
             raid.province, state, raid.type, raid.result, raid.source_province,
             raid.source_tag, raid.source_type);
    }
  }
  void save(const Source &src, const Frame &f) {
    int n = src.index;
    db.row("frames", n, src.name, src.sha256, src.bytes, f.game_id, f.player,
           f.version, f.save_version, f.checksum, f.date, game_date(f.date),
           last_run == f.run ? std::optional(f.delta_hours) : std::nullopt,
           f.run);
    // Match hoi4-roster, including people initially sitting in observer slots.
    // The per-recording number is the only identifier written to the database.
    map<string, int> seats;
    for (const auto &[tag, user] : f.lobby) {
      int alias = aliases.try_emplace(user, aliases.size() + 1).first->second;
      if (tag != "---" && !tag.empty()) {
        db.row("player_assignments", n, tag, alias);
        ++seats[tag];
      }
    }
    for (const auto &[tag, count] : seats)
      db.row("player_seats", n, tag, count);
    raids(n, f);
    air.write(db, n, f.run, f.date, f.air_history);
    statistics(n, f);
    nations(n, f);
    last_run = f.run;
    for (auto &[id, s] : f.states)
      db.row("states", n, id, s.owner, s.control());
    for (auto &[id, s] : f.overrides)
      db.row("overrides", n, id, s);
    auto colors = f.palette(m);
    for (auto &a : f.factions) {
      db.row("factions", n, a.id, a.name, a.icon, a.rgb);
      // The save lists the leader first. Sorting the members loses this.
      if (!a.members.empty())
        db.row("faction_leaders", n, a.id, a.members.front());
    }
    for (auto &[tag, c] : f.countries) {
      db.row("countries", n, tag, c.original, c.cosmetic, c.capital,
             ref(c.faction), c.side(tag), c.fighting, colors.at(tag));
      if (c.army.groups || seats.contains(tag))
        db.row("army_orders", n, tag, c.army.groups, c.army.orders);
    }
    for (const auto &[tag, equipment] : f.deploying)
      for (const auto &[model, amount] : equipment)
        db.row("deployment_stock", n, tag, model, amount);
    for (auto &l : f.leases)
      db.row("lend_lease", n, l.field, l.tag, l.partner, l.agreement, l.since,
             l.model, l.raw);
    for (auto &w : f.wars)
      db.row("wars", n, w.a, w.b, w.start, w.losses_a, w.losses_b, w.a_started,
             w.unknown_a, w.unknown_b);
    for (auto &[id, b] : f.bases)
      db.row("bases", n, id, ref(b.state), ref(b.carrier), ref(b.province),
             b.capacity);
    equipment(n, f);
    int pocket = 0;
    for (auto &p : f.pockets) {
      db.row("pockets", n, ++pocket, p.front, p.kind, text(p.side), p.area_km2,
             p.gap_km, p.joined);
      for (int edge : p.borders)
        db.row("pocket_edges", n, pocket, edge);
    }
    for (auto &front : f.fronts) {
      int len = 0;
      for (auto [i, a] : front.edges) {
        auto &e = m.borders[i];
        db.row("front_edges", n, front.id, i, a, a == e.a ? e.b : e.a);
        len += lengths[i];
      }
      db.row("fronts", n, front.id, front.a, front.b, len);
    }
    for (auto &u : f.units) {
      string kind(1, u.kind);
      auto match = [&](double x) {
        return u.front ? std::optional(x) : std::nullopt;
      };
      auto key = unit_key(u);
      db.row("units", n, kind, key, u.country, u.logical, u.name,
             ref(u.province), ref(u.design), u.people, u.required,
             fixed(u.strength), fixed(u.organisation), fixed(u.experience),
             fixed(u.fuel), ref(u.pool), ref(u.base), u.capacity,
             ref(u.transfer), u.deployment, u.role, u.side, ref(u.front),
             u.reason, u.x, u.y, match(u.nearest_x), match(u.nearest_y),
             match(u.distance), u.combat_tag(),
             u.name_type < 0 ? std::nullopt : std::optional(u.name_type),
             u.name_order < 0 ? std::nullopt : std::optional(u.name_order));
      for (auto &s : u.sources)
        db.row("personnel", n, key, s.tag, s.actual, s.required);
      int seq = 0;
      for (auto &i : u.stock)
        db.row("stock", n, kind, key, ++seq, i.model, i.amount);
    }
    for (auto &[key, t] : f.front_totals)
      db.row("front_totals", n, key.first, key.second, t.divisions, t.people,
             t.required, t.tanks, t.wings, t.planes);
  }
};
} // namespace
void export_sqlite(const Path &input, const Path &output, const Names &names,
                   const Map &m, const Options &options) {
  if (fs::exists(output))
    throw std::runtime_error("Output already exists: " + output.string());
  Path scratch = output.string() + ".partial";
  if (!fs::create_directory(scratch))
    throw std::runtime_error("Existing temporary directory: " +
                             scratch.string());
  Path file = scratch / "import.sqlite";
  try {
    {
      Writer w(file, m, options);
      analyze(input, names, m, options, [&](auto &s, const auto &f) {
        try {
          w.save(s, f);
        } catch (std::exception &e) {
          throw std::runtime_error(s.name + ": " + e.what());
        }
        if (s.index % 25 == 0 || s.index == 1)
          std::cerr << s.index << "  " << game_date(f.date) << "  "
                    << f.units.size() << " units  " << f.fronts.size()
                    << " fronts\n";
      });
      w.db.sql("COMMIT;");
    }
    fs::create_hard_link(file, output);
  } catch (...) {
    fs::remove(file);
    fs::remove(scratch);
    throw;
  }
  fs::remove(file);
  fs::remove(scratch);
}
} // namespace hoi4

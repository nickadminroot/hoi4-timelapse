#include "export.hpp"
#include "schema.hpp"
#include <iostream>
#include <numeric>
#include <optional>
#include <sqlite3.h>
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
struct Writer {
  DB db;
  const Map &m;
  map<int, std::pair<int, Model>> models;
  map<int, std::pair<int, Template>> designs;
  int model_seq = 0, template_seq = 0, last_run = 0;
  vector<int> lengths;
  Writer(const Path &file, const Map &world, Land mode) : db(file), m(world) {
    db.sql("PRAGMA synchronous=OFF; PRAGMA journal_mode=OFF; PRAGMA "
           "cache_size=-65536; BEGIN;");
    db.sql(schema);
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
    for (auto &[state, s] : f.states)
      for (auto &b : s.buildings)
        if (b.type == "industrial_complex" || b.type == "arms_factory" ||
            b.type == "dockyard")
          db.row("industry_buildings", n, state, b.type, b.level, b.healthy,
                 fixed(b.partial));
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
    for (auto &b : f.losses.battles) {
      db.row("battles", n, b.id, b.date, b.province, b.defensive_victory,
             b.player_is_attacker, b.snow);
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
  void save(const Source &src, const Frame &f) {
    int n = src.index;
    db.row("frames", n, src.name, src.sha256, src.bytes, f.game_id, f.player,
           f.version, f.save_version, f.checksum, f.date, game_date(f.date),
           last_run == f.run ? std::optional(f.delta_hours) : std::nullopt,
           f.run);
    statistics(n, f);
    last_run = f.run;
    for (auto &[id, s] : f.states)
      db.row("states", n, id, s.owner, s.control());
    for (auto &[id, s] : f.overrides)
      db.row("overrides", n, id, s);
    auto colors = f.palette(m);
    for (auto &a : f.factions)
      db.row("factions", n, a.id, a.name, a.icon, a.rgb);
    for (auto &[tag, c] : f.countries) {
      db.row("countries", n, tag, c.original, c.cosmetic, c.capital,
             ref(c.faction), c.side(tag), c.fighting, colors.at(tag));
    }
    for (auto &w : f.wars)
      db.row("wars", n, w.a, w.b, w.start, w.losses_a, w.losses_b, w.a_started,
             w.unknown_a, w.unknown_b);
    for (auto &[id, b] : f.bases)
      db.row("bases", n, id, ref(b.state), ref(b.carrier), ref(b.province),
             b.capacity);
    equipment(n, f);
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
      db.row("units", n, kind, u.id, u.country, u.logical, u.name,
             ref(u.province), ref(u.design), u.people, u.required,
             fixed(u.strength), fixed(u.organisation), fixed(u.experience),
             fixed(u.fuel), ref(u.pool), ref(u.base), u.capacity,
             ref(u.transfer), u.deployment, u.role, u.side, ref(u.front),
             u.reason, u.x, u.y, match(u.nearest_x), match(u.nearest_y),
             match(u.distance), u.combat_tag(),
             u.name_type < 0 ? std::nullopt : std::optional(u.name_type),
             u.name_order < 0 ? std::nullopt : std::optional(u.name_order));
      for (auto &s : u.sources)
        db.row("personnel", n, u.id, s.tag, s.actual, s.required);
      int seq = 0;
      for (auto &i : u.stock)
        db.row("stock", n, kind, u.id, ++seq, i.model, i.amount);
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
      Writer w(file, m, options.mode);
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

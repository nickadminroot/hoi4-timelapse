#include "binary.hpp"
#include "export.hpp"
#include "hoi4.hpp"
#include "keys.hpp"
#include "roster.hpp"
#include <cmath>
#include <fstream>
#include <iostream>
#include <memory>
#include <random>
#include <sqlite3.h>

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
// Small HOI4bin fixture. Repeated fields, positional maps and object IDs
// exercise the same Reader path as real saves without bundling game data.
namespace sample {
template <class T> string bytes(T x) {
  return string(reinterpret_cast<const char *>(&x), sizeof x);
}
string code(uint16_t k) { return bytes(k); }
string num(int32_t x) { return code(12) + bytes(x); }
string fp(int64_t raw) { return code(13) + bytes(raw); }
string xp(int64_t raw) { return code(359) + bytes(raw); }
string str(const string &s) { return code(15) + code(s.size()) + s; }
string block(const string &s) { return code(3) + s + code(4); }
string field(const string &key, const string &value) {
  return key + code(1) + value;
}
string field(uint16_t key, const string &value) {
  return field(code(key), value);
}
string obj(uint16_t key, const string &value) {
  return field(key, block(value));
}
string entry(const string &id, const string &value) {
  return field(str(id), block(value));
}
string theatres() {
  auto order = obj(13815, "");
  auto orders = obj(12462, order + order + order + obj(13959, ""));
  return obj(key::theatres, obj(12058, orders) + obj(12058, obj(12462, "")));
}
string save(int day, bool complete, bool divisions = false) {
  namespace k = key;
  auto eq = [](int64_t amount) {
    return obj(k::equipment, obj(k::id, field(k::id, num(77))) +
                                 field(k::amount, fp(amount)));
  };
  auto supply = [](int x) { return field(str("coal"), fp(x * scale)); };
  auto input = [](const string &name, int amount, int need = 0) {
    return block(field(k::resource, str(name)) + field(k::amount, fp(amount)) +
                 field(k::need, fp(need)));
  };
  // Refits have no IDs here. Gun orders reuse both a normal line ID and
  // each other's ID. Only their resource consumption belongs in this import.
  auto gun = obj(k::id, field(k::id, num(30))) +
             field(k::active_factories, num(2)) +
             field(k::speed, fp(8 * scale)) +
             obj(k::factory_efficiencies, xp(32768) + xp(32768));
  auto queues =
      obj(k::railway_gun_lines,
          gun + obj(k::resources, input("steel", 150000, 50000) + block("") +
                                      input("tungsten", 0, 2 * scale))) +
      obj(k::ship_refit_lines,
          field(k::speed, fp(12 * scale)) +
              obj(k::resources, input("steel", 3 * scale)) +
              field(k::active_factories, num(3))) +
      obj(k::railway_gun_lines,
          gun + obj(k::resources, input("steel", 4 * scale))) +
      obj(k::ship_refit_lines, obj(k::resources, input("steel", 0)));
  string country = obj(
      k::production,
      obj(k::military_lines,
          obj(k::id, field(k::id, num(30))) +
              obj(k::equipment_variant_index, field(k::id, num(77))) +
              field(k::is_converting, num(1))) +
          queues +
          obj(k::military_lines, obj(k::id, field(k::id, num(31))) +
                                     field(k::is_converting, num(0)) +
                                     field(k::active_factories, num(1)) +
                                     field(k::speed, fp(4 * scale)) +
                                     obj(k::resources, input("steel", scale))) +
          obj(k::equipments, eq(150000) + eq(-20000)) +
          obj(k::energy_production_cost, field(k::resource, str("coal")) +
                                             field(k::amount, fp(300000)) +
                                             field(k::need, fp(50000))));
  auto queued = [&](int64_t amount) {
    return obj(k::military_deployment_line,
               field(k::amount, num(8)) +
                   obj(k::military_deployment, obj(k::equipment, eq(amount))));
  };
  country += obj(k::deployment, obj(k::military_deployment_conveyor,
                                    field(k::amount, num(10)) + queued(225000) +
                                        queued(400000) + queued(0)));
  if (day != 2)
    country += theatres();
  if (divisions) {
    auto division = [&](int type) {
      auto id = obj(k::id, field(k::id, num(42)) + field(k::type, num(type)));
      auto people = obj(k::value, field(k::tag, str("A")) +
                                      field(k::value, num(type * 10)));
      return obj(k::division, id + field(k::location, num(1)) +
                                  obj(k::army_manpower,
                                      obj(k::army_manpower_value, people)) +
                                  obj(k::equipment, eq(type * scale)));
    };
    // A new division shares a number with an existing one. Swap their
    // positions in the next save to check that the exported keys stay stable.
    auto a = division(7), b = division(11);
    country += obj(k::units, day == 1 ? a : day == 2 ? b + a : a + b);
  }
  country += obj(k::equipment_market,
                 obj(k::market_stockpile, obj(k::equipments, eq(700000))));
  country += obj(
      k::resources,
      obj(k::lend_lease, field(k::receiver, str("B")) +
                             obj(k::total_delivered, eq(3 * scale)) +
                             obj(12622, eq(9 * scale)) + field(k::id, num(42)) +
                             field(k::active_since, num(1234))) +
          obj(k::produced, supply(6)) + obj(k::to_export, supply(3)) +
          obj(k::exported, supply(1)) +
          obj(k::to_use, block(supply(3)) + block("") + block(supply(-4))));
  country += obj(k::manpower,
                 field(k::current, num(9)) + field(k::exile_manpower, num(4)));
  country += obj(k::experience_status, field(k::air_experience, xp(49152)));
  country += field(k::stability, fp(50000)) + field(k::war_support, fp(70000));
  string history;
  for (int i = -1; i < 24; ++i)
    history += obj(k::history, field(k::index, num(i)) +
                                   field(k::fuel_gain, fp(2 * scale)) +
                                   field(k::consumed, xp(16384)));
  country += obj(k::fuel_status, field(k::fuel, xp(3276800000LL)) + history);
  auto leader = block(field(k::ideology, str("group")) +
                      obj(k::character, field(k::id, num(2))));
  country +=
      obj(k::politics,
          field(k::ruling_party, str("party")) +
              field(k::political_power, fp(-25000)) +
              obj(k::parties,
                  entry("party", field(k::popularity, fp((100 - day) * scale)) +
                                     obj(k::country_leader, leader))) +
              obj(k::ideas, str("law") + str("temporary")) +
              obj(k::timed_idea, field(k::idea, str("temporary")) +
                                     field(k::days, num(10 - day))));
  country +=
      obj(k::characters, obj(k::appointed_advisors,
                             block(field(k::slot, str("minister")) +
                                   obj(k::character, field(k::id, num(2))))));
  country += obj(k::dynamic_modifier,
                 obj(k::modifier, field(k::modifier, str("effect")) +
                                      field(k::enabled, num(1))));
  country +=
      obj(k::focus, field(k::completed, str("before")) +
                        (complete ? field(k::completed, str("now"))
                                  : field(k::current, str("now")) +
                                        field(k::progress, fp(day * scale))));
  country +=
      field(k::research_slot, num(2)) +
      obj(k::technology,
          obj(k::technologies,
              entry("basic", field(k::level, num(1))) +
                  entry("study", field(k::research_points, fp(320000))) +
                  entry("suspended", field(k::research_points, fp(910000)))) +
              obj(k::slots,
                  entry("study", field(k::points_factor, fp(120000))) +
                      obj(k::empty, "")));
  auto prototype = obj(k::prototype_state, field(k::project_progress, num(85)) +
                                               field(k::iterations, num(4)));
  auto pool =
      obj(k::project_pool,
          obj(k::project, entry("special", obj(k::progress, prototype)) +
                              entry("inactive", obj(k::progress, prototype))));
  country +=
      obj(k::program_status,
          pool + obj(k::program, field(k::project, str("special")) +
                                     field(k::province, num(1)) +
                                     field(k::building, str("laboratory"))));
  auto state = field(k::owner, str("B")) + field(k::controller, str("A")) +
               obj(k::manpower_pool, field(k::available, num(123)));
  state += obj(k::buildings, entry("arms_factory", field(k::level, num(6)))) +
           obj(k::resistance, field(k::occupied_country_tag, str("B")) +
                                  field(k::operational_status, num(1)) +
                                  field(k::compliance, fp(36 * scale)) +
                                  obj(k::resistance_modifiers, str("local"))) +
           obj(k::dynamic_modifier,
               obj(k::modifier, field(k::modifier, str("disabled")) +
                                    field(k::enabled, num(0))));
  country +=
      obj(k::occupation_status,
          field(k::default_law, str("default")) +
              obj(k::occupation,
                  entry("B",
                        field(k::occupation_law, str("override")) +
                            obj(k::occupation_law_list,
                                field(num(1), str("specific"))) +
                            obj(k::compliance_modifiers, str("shared"))))) +
      obj(k::diplomacy,
          obj(k::active_relations,
              entry("B", obj(k::lend_lease_to_allies_history,
                             field(k::ic_given, num(7)) +
                                 field(k::ic_received, fp(550000))) +
                             obj(k::puppet, field(k::first, str("A")) +
                                                field(k::second, str("B")))))) +
      obj(k::variables,
          field(str("share"), fp(25000)) + field(str("unrelated"), fp(50000))) +
      obj(k::country_reports,
          obj(k::log,
              num(2) + num(31) + num(0) + num(3) + num(86) + num(4) + num(5)) +
              field(k::index, num(1)) + field(k::days, num(2)));
  auto decision = [](uint16_t state, int days) {
    return obj(k::active_targeted_decision, field(k::decision, str("aid")) +
                                                field(k::state, code(state)) +
                                                field(k::days, num(days)));
  };
  country += obj(k::decision_status, decision(k::completed, 10) +
                                         decision(k::available, 4) +
                                         decision(k::completed, 0));
  // A takes the state before taking its last province from B.
  auto occupied = field(k::controller, str("A"));
  auto provinces =
      field(num(1), block(occupied)) + entry("2", complete ? occupied : "");
  auto ship =
      obj(11025,
          field(12458, num(3)) + obj(10400, field(k::id, num(19))) +
              obj(12779, field(10400, str("Aurora")) + field(10754, str("A")) +
                             field(61, str("light_cruiser"))));
  auto convoy = obj(11025, obj(11923, field(k::id, num(41))));
  auto land = obj(
      10521,
      obj(k::id, field(k::id, num(6))) + field(10349, num(2)) +
          field(109, num(7)) +
          obj(10485,
              obj(10720, field(k::id, num(42)) + field(k::type, num(7))) +
                  obj(10755, block(str("A") + fp(scale))) +
                  field(14153, fp(2 * scale)) + field(13623, fp(scale / 2))) +
          obj(10486, obj(10676, obj(14164, obj(463, str("B")) +
                                               field(14160, num(63))))));
  auto battle = obj(
      10518, land + obj(10522, obj(k::id, field(k::id, num(77))) +
                                   field(10349, num(15)) + field(109, num(24)) +
                                   obj(10485, obj(63, ship + convoy)) +
                                   obj(10486, obj(63, convoy))));
  auto seats = entry("A", field(k::user, str("One"))) +
               entry("A", field(k::user, str("Two"))) + entry("B", "") +
               entry("---", field(k::user, str("Observer")));
  return "HOI4bin" + obj(k::player_countries, seats) + battle +
         field(k::date, num(60759360 + day * 24)) +
         field(k::checksum, str("sample")) + obj(k::provinces, provinces) +
         obj(k::states, field(num(1), block(state))) +
         obj(k::equipments,
             entry("sample_equipment",
                   field(k::id, num(77)) + field(k::creator, str("B")))) +
         obj(k::countries, entry("A", country) +
                               entry("B", obj(k::cores, num(1))) +
                               entry("inactive", field(k::capital, num(1)))) +
         obj(k::character_manager,
             obj(k::historical,
                 obj(k::character,
                     field(k::id, num(2)) + field(k::token, str("person")) +
                         field(k::name, str(complete ? "after" : "before")))));
}
} // namespace sample
void multiplayer() {
  using namespace sample;
  auto seats = entry("AAA", field(key::user, str("One")) +
                                field(key::country_leader, num(1))) +
               entry("AAA", field(key::user, str("Two")) +
                                field(key::country_leader, num(0))) +
               entry("---", "");
  auto army = theatres() + obj(11079, obj(11171, ""));
  auto r = roster("HOI4bin" + obj(key::player_countries, seats) +
                  obj(key::countries, entry("AAA", army) + entry("BBB", "")));
  check(r.present && r.seats.size() == 3 && r.seats[0].leader == 1 &&
            r.seats[1].leader == 0 && r.seats[1].tag == "AAA" &&
            r.seats[1].user == "Two" && r.seats[2].tag == "---",
        "co-op and unassigned lobby entries");
  auto a = r.armies.at("AAA");
  check(a.groups == 2 && a.orders == 3 && a.templates == 1 && a.targets == 1 &&
            !r.armies.at("BBB").groups,
        "army signals survive a stale lobby");
  check(!roster("HOI4bin").present &&
            roster("HOI4bin" + obj(13671, "")).present,
        "distinguish missing and empty lobbies");
}
void mod_map(const Path &dir) {
  auto path = dir / "map";
  std::filesystem::create_directory(path);
  std::ofstream(path / "definition.csv") << "1;1;0;0;land;true;plains;2\n"
                                            "2;2;0;0;;sea;false;ocean;0\n"
                                            "3;3;0;0;;land;true;hills;3\n";
  // One row of three BGR pixels and padding.
  string bmp(54 + 12, 0);
  bmp.replace(0, 2, "BM");
  bmp[2] = bmp.size();
  bmp[10] = 54;
  bmp[14] = 40;
  bmp[18] = 3;
  bmp[22] = bmp[26] = 1;
  bmp[28] = 24;
  for (int i = 0; i < 3; ++i)
    bmp[54 + 3 * i + 2] = i + 1;
  std::ofstream(path / "provinces.bmp", std::ios::binary) << bmp;
  auto m = load_map(dir);
  check(m.provinces.at(1).land && m.provinces.at(1).continent == 2 &&
            !m.provinces.at(2).land && !m.provinces.at(2).lake &&
            m.provinces.at(3).land && m.provinces.at(3).continent == 3,
        "extra province delimiter before type");
}
void archive_windows(const Path &dir) {
  // A single streaming Zstd frame containing a synthetic tar member
  // one.hoi4 (seven bytes, "HOI4bin"). Byte 5 is the window descriptor.
  auto path = dir / "one.tar.zst";
  using namespace std::string_literals;
  string frame =
      "\x28\xb5\x2f\xfd\x04\x98\x6d\x02\x00\x24\x03\x6f\x6e\x65\x2e\x68"
      "\x6f\x69\x34\x00\x30\x30\x30\x30\x36\x34\x34\x30\x30\x30\x30\x30"
      "\x30\x37\x00\x00\x30\x30\x37\x33\x31\x30\x00\x20\x30\x00\x75\x73"
      "\x74\x61\x72\x00\x30\x48\x4f\x49\x34\x62\x69\x6e\x00\x09\x00\xf5"
      "\x81\x9f\x21\x40\x05\xf1\x86\xd4\x00\x90\x1c\x88\x00\x06\x0d\x70"
      "\xac\x5c\x06\x27\x70\x04\x7c\x83\xca\xfe"s;
  auto scan = [&] {
    std::ofstream(path, std::ios::binary) << frame;
    read_saves(path, [](string name, string bytes) {
      check(name == "one.hoi4" && bytes == "HOI4bin", "zstd member");
      return true;
    });
  };
  scan();
  frame[5] = char(0x88); // 128 MiB
  scan();
  frame[5] = char(0xa0); // 1 GiB exceeds the limit
  rejects(scan);
  frame[5] = char(0x98);
  frame.pop_back();
  rejects(scan);
}
void raid_history(const Path &dir, const Map &world) {
  using namespace sample;
  namespace k = key;
  auto country = [](const string &instances) {
    return block(obj(k::raid_instance, instances) + field(k::tag, str("A")));
  };
  auto registry = [&](const string &instances) {
    return obj(k::raids, obj(k::countries, country(instances)));
  };
  auto raid = [](int id, const string &phase, const string &outcome,
                 const string &target, int hour = 30) {
    return block(obj(k::id, field(k::id, num(id)) + field(k::type, num(84))) +
                 field(k::phase, str(phase)) + field(k::outcome, str(outcome)) +
                 field(k::end_date, num(60759360 + hour)) +
                 field(k::type, str("test_raid")) + obj(k::target, target) +
                 obj(k::raid_source, field(k::tag, str("C")) +
                                         field(k::type, code(k::air_base)) +
                                         field(k::province, num(2))) +
                 field(k::victim_country, str("B")));
  };
  auto province = field(k::province, num(1));
  auto state = field(k::state, num(1));
  auto building = obj(k::building, field(k::location, num(1)));
  auto ended = raid(1, "ENDED", "SUCCESS", province);
  auto history = raid(2, "ENDED", "LIMITED_SUCCESS", state) +
                 raid(3, "ENDED", "CRITICAL_SUCCESS", building) +
                 raid(4, "ENDED", "FAILURE", province);
  auto ignored = raid(5, "ENDED", "CANCELED", province) +
                 raid(6, "IN_PROGRESS", "SUCCESS", province) +
                 raid(7, "ENDED", "", province) +
                 raid(8, "ENDED", "SUCCESS", province, 10);
  auto input = dir / "raid-saves";
  std::filesystem::create_directory(input);
  auto write = [&](int index, int day, const string &extra) {
    std::ofstream(input / (std::to_string(index) + ".hoi4"), std::ios::binary)
        << save(day, false) << registry(ignored + extra);
  };
  write(1, 1, "");
  write(2, 2, ended + history + ended);
  write(3, 3, history);
  write(4, 4, ended);
  write(5, 1, ""); // Roll back before the first launch.
  write(6, 2, raid(1, "ENDED", "FAILURE", province));
  auto output = dir / "raids.sqlite";
  export_sqlite(input, output, {{k::air_base, "air_base"}}, world, {});
  sqlite3 *raw = nullptr;
  int rc = sqlite3_open_v2(output.c_str(), &raw, SQLITE_OPEN_READONLY, nullptr);
  std::unique_ptr<sqlite3, decltype(&sqlite3_close)> db(raw, sqlite3_close);
  check(rc == SQLITE_OK, "raid database");
  sqlite3_stmt *s = nullptr;
  rc = sqlite3_prepare_v2(
      db.get(),
      "SELECT frame,id,result,province,state,attacker,victim,source_tag,"
      "source_type,source_province FROM raids ORDER BY frame,id",
      -1, &s, nullptr);
  std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> stmt(
      s, sqlite3_finalize);
  check(rc == SQLITE_OK, "raid query");
  auto text = [&](int i) {
    return View(reinterpret_cast<const char *>(sqlite3_column_text(s, i)));
  };
  int i = 0;
  for (auto result : {"success", "limited_success", "critical_success",
                      "failure", "failure"}) {
    ++i;
    check(sqlite3_step(s) == SQLITE_ROW &&
              sqlite3_column_int(s, 0) == (i == 5 ? 6 : 2) &&
              sqlite3_column_int(s, 1) == (i == 5 ? 1 : i) &&
              text(2) == result &&
              sqlite3_column_int(s, 3) == (i == 2 ? 0 : 1) &&
              sqlite3_column_int(s, 4) == 1 && text(5) == "A" &&
              text(6) == "B" && text(7) == "C" && text(8) == "air_base" &&
              sqlite3_column_int(s, 9) == 2,
          "resolved raids in branch order");
  }
  check(sqlite3_step(s) == SQLITE_DONE, "no repeated raids or canceled plans");
}
void national_data() {
  auto no_pool = sample::save(1, false);
  auto pool = no_pool.find(sample::code(key::manpower_pool));
  check(pool != string::npos, "manpower pool in fixture");
  no_pool.replace(pool, 2, sample::code(0x7fff));
  check(!parse_save(no_pool, {}).nations.at("A").manpower(),
        "unavailable state pool makes the reserve unknown");
  auto f = parse_save(sample::save(1, false), {});
  check(
      f.leases ==
              vector<LeaseReading>{
                  {"delivered", "A", "B", 42, 1234, 77, 3 * scale},
                  {"given", "A", "B", 0, 0, 0, 7 * scale},
                  {"received", "A", "B", 0, 0, 0, 550000}} &&
          lend_lease(sample::save(1, false)) == f.leases,
      "only delivered units and separate IC histories on new and old imports");
  {
    using namespace sample;
    auto ledger = [](const string &marker) {
      return lend_lease(
          "HOI4bin" + obj(key::countries,
                          entry("ENG", obj(key::variables,
                                           marker + field(str("infantry_sent"),
                                                          fp(5 * scale))))));
    };
    check(
        ledger("").empty() &&
            ledger(field(str("lend_lease_side_progress"), fp(scale))).size() ==
                2,
        "require mod-specific ledger signature");
  }
  check(equipment_conversions(sample::save(1, false)) ==
            map<string, vector<Pair>>{{"A", {{30, 77}}}},
        "recover converting military lines on old imports");
  check(f.deploying == DeploymentStock{{"A", {{77, 625000}}}} &&
            deployment_stock(sample::save(1, false)) == f.deploying,
        "count issued deployment equipment once across active lines");
  const auto &n = f.nations.at("A");
  check(f.countries.size() == 3 && f.nations.size() == 2,
        "independent active country filtering");
  check(n.manpower() == 132 && n.exile_manpower == 4 &&
            f.nations.at("B").manpower() == 0,
        "controlled pools, national and exile manpower");
  check(n.stability == 0.5 && n.war_support == 0.7 && n.air_experience == 1.5 &&
            n.political_power == -0.25,
        "decimal and binary fixed point");
  check(n.fuel == 100000 && n.fuel_gain_24h == 48 && n.fuel_consumed_24h == 12,
        "fuel ring and 64 bit stock");
  auto &r = n.resources.at("coal");
  check(r.exported == scale && r.to_export == 3 * scale &&
            r.energy_need == scale / 2 && r.balance() == -scale,
        "resource demand, positional empty map and energy");
  check(n.research.size() == 2 && n.research.at(1).technology.empty() &&
            n.research.at(0).points == 3.2 && n.research.at(0).factor == 1.2 &&
            n.technologies.size() == 1,
        "active, idle, suspended and completed technologies");
  Map m;
  m.states.insert(1);
  m.provinces[1].state = m.provinces[2].state = 1;
  m.provinces[1].land = m.provinces[2].land = true;
  m.width = 100;
  m.borders = {{1, 2, {{30, 0, 0, 10}}}};
  check(f.states.at(1).control() == "A" && f.controller(1, m) == "A" &&
            f.controller(2, m) == "B",
        "omitted province controller defaults to owner before assignment");
  f.wars = {{"A", "B"}};
  assign_fronts(m, f);
  check(f.fronts.size() == 1 && f.fronts.at(0).edges == vector<Pair>{{0, 1}} &&
            f.overrides == map<int, string>{{2, "B"}},
        "front inside partially occupied state, no units required");
  // The same front encoded without an empty object for province 2.
  auto data = sample::save(1, false);
  auto empty = sample::entry("2", "");
  data.erase(data.find(empty), empty.size());
  auto sparse = parse_save(data, {});
  sparse.wars = f.wars;
  assign_fronts(m, sparse);
  check(sparse.province_ids == vector<int>{1} &&
            sparse.overrides == f.overrides && sparse.fronts.size() == 1 &&
            sparse.fronts[0].edges == f.fronts[0].edges,
        "sparse saves inherit state ownership for omitted provinces");
  for (auto ids : {vector<int>{}, vector<int>{1, 1}, vector<int>{1, 3}}) {
    sparse.province_ids = ids;
    rejects([&] { assign_fronts(m, sparse); });
  }
  m.provinces[3].state = 1;
  rejects([&] { assign_fronts(m, f); }); // Full list must still match exactly.
  m.provinces.erase(3);
  f.countries["C"] = {};
  f.province_controllers[2] = "C";
  assign_fronts(m, f);
  check(f.fronts.empty() && f.overrides == map<int, string>{{2, "C"}},
        "third-party controller replaces previous owner override");
  f.province_controllers[2] = "A";
  assign_fronts(m, f);
  check(f.overrides.empty() && f.controller(2, m) == "A",
        "full occupation needs no override");
  auto &rules = m.national_rules;
  read_national_script(rules, {"ideas", "=", "{", "economy", "=", "{", "law",
                               "=", "{", "}", "}", "}"});
  read_national_script(rules, {"technologies", "=", "{", "study", "=", "{",
                               "research_cost", "=", "1.5", "}", "}"});
  read_national_script(rules,
                       {"@v", "=",    "5",    "focus", "=",  "{",      "id",
                        "=",  "now",  "cost", "=",     "@v", "reward", "=",
                        "{",  "cost", "=",    "15",    "}",  "}"});
  read_national_script(rules, {"shared_focus", "=",    "{", "id", "=",
                               "conflict",     "cost", "=", "10", "}",
                               "focus",        "=",    "{", "id", "=",
                               "conflict",     "cost", "=", "5",  "}"});
  check(rules.focus_costs.at("conflict") == 0, "ambiguous script hints");
  namespace fs = std::filesystem;
  auto dir = fs::temp_directory_path() /
             ("hoi4-country-test-" + std::to_string(std::random_device{}()));
  check(fs::create_directory(dir), "fixture temp dir");
  struct Cleanup {
    Path path;
    ~Cleanup() {
      std::error_code ec;
      fs::remove_all(path, ec);
    }
  } cleanup{dir};
  archive_windows(dir);
  mod_map(dir);
  raid_history(dir, m);
  auto alliance = sample::obj(
      key::faction,
      sample::obj(key::id, sample::field(key::id, sample::num(1))) +
          sample::obj(key::members, sample::str("B") + sample::str("A")));
  // combat_data_entry -> combat_data -> overrun, absent on normal reports.
  for (int i = 1; i <= 3; ++i) {
    auto data = i == 2 ? sample::field(19902, sample::num(1)) : "";
    std::ofstream(dir / (std::to_string(i) + ".hoi4"), std::ios::binary)
        << sample::save(i, i == 3, true) << alliance
        << sample::obj(14169, sample::field(key::id, sample::num(0)) +
                                  sample::obj(14167, data));
  }
  read_national_script(rules, {"effect", "=", "{", "mic_to_overlord_factor",
                               "=", "A.Share", "}"});
  auto output = dir / "sample.sqlite";
  export_sqlite(dir, output, {}, m, {});
  sqlite3 *raw = nullptr;
  int rc = sqlite3_open_v2(output.c_str(), &raw, SQLITE_OPEN_READONLY, nullptr);
  std::unique_ptr<sqlite3, decltype(&sqlite3_close)> db(raw, sqlite3_close);
  check(rc == SQLITE_OK, "test database");
  auto expect = [&](const char *q, int expected) {
    sqlite3_stmt *s = nullptr;
    check(sqlite3_prepare_v2(db.get(), q, -1, &s, nullptr) == SQLITE_OK, q);
    std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)> stmt(
        s, sqlite3_finalize);
    check(sqlite3_step(s) == SQLITE_ROW && sqlite3_column_int(s, 0) == expected,
          q);
  };
  expect("PRAGMA user_version", 10);
  expect("SELECT count(*) FROM battles WHERE overrun=(frame=2)", 3);
  expect("SELECT count(*) FROM industry_decisions WHERE decision='aid'", 3);
  expect("SELECT count(*) FROM industry_accounts WHERE tag='A' AND "
         "factory_days=86 AND days=2",
         3);
  expect(
      "SELECT count(*) FROM industry_accounts WHERE tag='B' AND overlord='A'",
      3);
  expect("SELECT count(*) FROM industry_access WHERE NOT core AND owner_core "
         "AND compliance=36 AND occupied='B' AND law='specific'",
         3);
  expect("SELECT count(*) FROM industry_effects WHERE modifier IN "
         "('local','shared')",
         6);
  expect("SELECT count(*) FROM industry_effects WHERE modifier='disabled'", 0);
  expect("SELECT count(*) FROM industry_variables WHERE name='share' AND "
         "value=0.25",
         3);
  expect("SELECT count(*) FROM industry_variables WHERE name='unrelated'", 0);
  expect("SELECT count(*) FROM player_seats WHERE tag='A' AND seats=2", 3);
  expect("SELECT count(*) FROM player_seats WHERE tag!='A'", 0);
  expect("SELECT count(*) FROM army_orders WHERE tag='A' AND groups=2 AND "
         "orders=3",
         2);
  expect("SELECT count(*) FROM army_orders WHERE frame=2 AND tag='A' AND "
         "groups=0 AND orders=0",
         1);
  expect("SELECT count(*) FROM player_assignments WHERE tag='A'", 6);
  expect("SELECT count(DISTINCT alias) FROM player_assignments", 2);
  expect("SELECT count(*) FROM production WHERE tag='A' AND kind='M' AND "
         "line=30 AND model=77 AND conversion=1",
         3);
  expect("SELECT count(*) FROM production WHERE line=31 AND conversion=0", 3);
  expect("SELECT count(*) FROM production", 6);
  expect("SELECT count(*) FROM factory_slots", 0);
  expect("SELECT count(*) FROM line_resources", 3);
  expect("SELECT count(*) FROM line_resources WHERE kind='M' AND line=31 AND "
         "resource='steel' AND amount=1 AND need=0",
         3);
  expect("SELECT count(*) FROM extra_line_resources", 15);
  expect("SELECT count(*) FROM extra_line_resources WHERE tag='A' AND kind='M' "
         "AND line=1 AND active=2 AND resource='steel' AND amount=1.5 AND "
         "need=0.5",
         3);
  expect("SELECT count(*) FROM extra_line_resources WHERE kind='M' AND line=1 "
         "AND resource='tungsten' AND amount=0 AND need=2",
         3);
  expect("SELECT count(*) FROM extra_line_resources WHERE kind='M' AND line=2 "
         "AND resource='steel' AND active=2 AND amount=4",
         3);
  expect("SELECT count(*) FROM extra_line_resources WHERE kind='N' AND line=1 "
         "AND resource='steel' AND active=3 AND amount=3 AND need=0",
         3);
  expect("SELECT count(*) FROM extra_line_resources WHERE kind='N' AND line=2 "
         "AND resource='steel' AND active=0 AND amount=0 AND need=0",
         3);
  expect("SELECT count(*) FROM country_stats WHERE tag='A' AND active_mil=1 "
         "AND mil_ic=4 AND active_dock=0 AND naval_ic=0 AND ships_built=0 "
         "AND observed_hulls=0 AND observed_refits=0",
         3);
  expect("SELECT count(*) FROM lend_lease WHERE field='delivered' AND tag='A' "
         "AND partner='B' AND model=77 AND value_raw=300000",
         3);
  expect("SELECT count(*) FROM deployment_stock WHERE tag='A' AND model=77 AND "
         "amount_raw=625000",
         3);
  expect("SELECT count(*) FROM faction_leaders WHERE faction=1 AND tag='B'", 3);
  expect(
      "SELECT count(*) FROM land_combat WHERE battle=6 AND province=2 AND "
      "duration=7 AND attacker AND tags='A' AND ground_str=2 AND air_org=0.5",
      3);
  expect("SELECT count(*) FROM land_combat WHERE NOT attacker AND tags='B' AND "
         "people=63",
         3);
  expect("SELECT count(*) FROM land_participants JOIN division_ids "
         "USING(id_type,raw_id) WHERE battle=6 AND unit=42",
         3);
  expect("SELECT count(*) FROM division_ids WHERE raw_id=42 AND "
         "((id_type=7 AND unit=42) OR (id_type=11 AND unit>4294967295))",
         2);
  expect("SELECT count(*) FROM units u JOIN division_ids d USING(unit) "
         "JOIN stock s USING(frame,kind,unit) JOIN personnel p "
         "ON p.frame=u.frame AND p.division=u.unit "
         "WHERE u.kind='D' AND u.people=d.id_type*10 AND p.actual=u.people "
         "AND s.amount_raw=d.id_type*100000 AND (u.frame>1 OR d.id_type=7)",
         5);
  expect("SELECT count(*) FROM naval_combats WHERE duration=24 AND battle=77 "
         "AND province=15",
         3);
  expect("SELECT count(*) FROM naval_members", 3);
  expect("SELECT count(*) FROM naval_members WHERE attacker AND name='Aurora' "
         "AND tag='A' AND ship=19 AND member=3 AND definition='light_cruiser'",
         3);
  expect("SELECT count(*) FROM states WHERE owner='B' AND controller='A'", 3);
  expect("SELECT count(*) FROM overrides", 2);
  expect("SELECT count(*) FROM overrides WHERE province=2 AND controller='B' "
         "AND frame<3",
         2);
  expect("SELECT count(*) FROM control WHERE controller=CASE WHEN province=2 "
         "AND frame<3 THEN 'B' ELSE 'A' END",
         6);
  expect("SELECT count(*) FROM nations WHERE economy_law='law' AND "
         "ruling_party='party' AND ideology='group' AND fuel_gain_24h=48",
         3);
  expect("SELECT count(*) FROM stockpile_equipment WHERE whole_units=1 AND "
         "amount=1.3 AND market_amount=7 AND creator='B'",
         3);
  expect("SELECT count(*) FROM national_resources WHERE balance=-1 AND "
         "energy_amount=3 AND energy_need=0.5",
         3);
  expect("SELECT count(*) FROM parties WHERE leader_token='person' AND "
         "popularity=100-frame AND leader_name=CASE WHEN frame=3 THEN 'after' "
         "ELSE 'before' END",
         3);
  expect("SELECT count(*) FROM party_profiles", 2);
  expect("SELECT count(*) FROM advisor_sets", 2);
  expect("SELECT count(*) FROM advisors WHERE token='person' AND "
         "slot='minister' AND "
         "name=CASE WHEN frame=3 THEN 'after' ELSE 'before' END",
         3);
  expect("SELECT count(*) FROM nations WHERE tag='B' AND fuel_gain_24h IS NULL",
         3);
  expect("SELECT count(*) FROM nations WHERE current_focus='now' AND "
         "focus_cost=5 AND focus_progress=frame",
         2);
  expect("SELECT count(*) FROM completed_focuses WHERE focus='now' AND frame=3",
         1);
  expect("SELECT count(*) FROM research WHERE technology='study' AND "
         "research_cost=1.5",
         3);
  expect("SELECT count(*) FROM special_projects", 3);
  expect("SELECT count(*) FROM special_projects WHERE project='special' AND "
         "province=1 AND building='laboratory' AND project_progress=85 AND "
         "iterations=4",
         3);
  expect("SELECT count(*) FROM research WHERE slot=2 AND technology IS NULL",
         3);
  expect("SELECT count(*) FROM technologies WHERE technology='basic'", 3);
  expect("SELECT count(*) FROM tech_sets", 1);
  expect("SELECT count(*) FROM idea_sets", 2);
  expect("SELECT count(*) FROM ideas WHERE idea='temporary' AND days=10-frame",
         3);
  expect("SELECT count(*) FROM dynamic_modifiers WHERE modifier='effect' AND "
         "enabled",
         3);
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
  f.states.at(5).owner.clear();
  assign_fronts(m, f);
  check(f.fronts.size() == 2 && f.overrides.empty(),
        "unclaimed land generates no hostile edges");
  f.province_controllers[5] = "unknown";
  rejects([&] { assign_fronts(m, f); });
  f.province_controllers.erase(5);
  f.province_controllers[2] = "A";
  assign_fronts(m, f);
  check(f.fronts.size() == 1 && f.controller(2, m) == "A" &&
            f.overrides == map<int, string>{{2, "A"}},
        "province override before control of the state changes");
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
  f.states[1].buildings.push_back({"arms_factory", 5, 5});
  f.states[2].controller = "A";
  f.states[2].buildings.push_back({"arms_factory", 3, 3});
  summarize(f);
  check(f.stats.size() == 2 && f.sides.at("F:1").military == 3,
        "only controlled states contribute to industry");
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
  multiplayer();
  national_data();
  geography();
  economics();
  history();
} catch (std::exception &e) {
  std::cerr << e.what() << '\n';
  return 1;
}

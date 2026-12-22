#pragma once
#include <cstdint>
#include <map>
#include <string>
#include <vector>

namespace hoi4 {
struct Report;
struct Losses;
struct Reader;
struct Token;

struct Ship {
  int id = 0, fleet = 0, task_force = 0, province = 0, model = 0;
  int task_force_type = 0;
  std::string country, definition, exile_tag;
  // Explicit override only. Generated names use type and order.
  std::string name;
  int name_type = -1, name_order = -1;
  int manpower = 0, max_manpower = 0, sunk_convoys = 0;
  // Raw fixed point, as in Unit. Strength is HP, not a percentage.
  std::int64_t strength = 0, organisation = 0, experience = 0;
  bool critical_damage = false;
};

struct NavalTaskForce {
  // (type, id) identifies a task force. Types 51 and 61 reuse numbers.
  int type = 0, id = 0, fleet = 0, province = 0, home_base = 0;
  std::string country, logical_country, name, fleet_name, detached_activity;
  int mission = -1, repair_target = 0;
  // Fixed point at task force scope. Do not sum these once per ship.
  std::int64_t fuel = 0, requested = 0;
};

// One observation of an active naval combat. Groups include escaped and
// sunk ships, which may already be absent from the live task force roster.
struct NavalMember {
  int number = 0, ship = 0, state = 0, arrival = 0;
  bool attacker = false, convoy = false;
  std::string tag, definition, name, sunk_by;
};
struct NavalCombat {
  int id = 0, province = 0, duration = 0;
  std::vector<NavalMember> members;
};
struct SunkShip {
  std::string country, name, definition, killer_country, killer_name,
      killer_definition;
  int date = 0, province = 0, model = 0, battle = 0;
};
struct SunkConvoys {
  std::string owner, killer_country;
  int month = 0, convoys = 0;
};

struct NavyStats {
  // Counts from actual ship records. The saved num_ships sometimes lags.
  int ships = 0, submarines = 0;
  int num_ships = 0, num_ships_in_combat = 0, convoys_destroyed = 0;
  std::int64_t convoys = 0; // Fixed point, sum of country convoy equipment.
  // country_reports/equipment_production counters, fixed point. The report
  // has its own clock. Use differences between frames. Output includes
  // refits. Track new ship IDs separately to count new hulls.
  // Call immediately after Decoder::reports to reuse the decoded output.
  void set_report(const Report &report);
  int report_date = 0, report_days = 0;
  std::int64_t capital_built = 0, screen_built = 0, submarines_built = 0,
               support_built = 0, convoys_built = 0;
  std::int64_t ships_built() const {
    return capital_built + screen_built + submarines_built + support_built;
  }
  // Cumulative counts from the two root histories. Submarines are a subset.
  int ships_lost = 0, submarines_lost = 0, convoys_lost = 0;
  int ships_sunk = 0, submarines_sunk = 0;
};

struct Navy {
  std::vector<NavalCombat> combats;
  std::vector<Ship> ships;
  std::vector<NavalTaskForce> task_forces;
  std::map<int, int> ship_position; // Base::carrier -> province
  std::map<std::string, NavyStats> countries;
  // Repeated histories. For a time series, difference per-country totals.
  // Monthly convoy records can increase as the month progresses.
  std::vector<SunkShip> sunk_ships;
  std::vector<SunkConvoys> sunk_convoys;
};

void read_fleet(Reader &r, const std::string &tag, Navy &out,
                const std::map<int, std::string> &names);
bool read_navy_field(Reader &r, Token k, Token v, const std::string &tag,
                     Navy &out, const std::map<int, std::string> &names);
// Call from the root switch only. Country and ship histories are unrelated.
bool read_navy_root_field(Reader &r, Token k, Token v, Navy &out,
                          Losses &losses,
                          const std::map<int, std::string> &names);
} // namespace hoi4

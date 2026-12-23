#pragma once
#include <bitset>
#include <compare>
#include <cstdint>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>

namespace hoi4 {
// The optional catalogue comes from the selected game + mod layers, never
// from filenames inferred from the tag. Costs are script units, before defines.
struct NationalRules {
  std::set<std::string> industry_variables;
  std::map<std::string, std::string> idea_groups;
  std::map<std::string, double> focus_costs, research_costs;
};
void read_national_script(NationalRules &rules,
                          const std::vector<std::string> &words);
struct ResourceBalance {
  // All quantities use the same fixed point as production line inputs.
  int64_t produced = 0, imported = 0, exported = 0, to_export = 0,
          base_export = 0, subject_transfer = 0, available = 0, projects = 0,
          production = 0, energy_amount = 0, energy_need = 0;
  int64_t balance() const { return available - projects - production; }
};
struct Character {
  int id = 0;
  std::string token, name;
  auto operator<=>(const Character &) const = default;
};
struct PartyProfile {
  std::string name, long_name, ideology;
  Character leader;
  auto operator<=>(const PartyProfile &) const = default;
};
struct Party {
  PartyProfile profile;
  double popularity = 0;
};
struct Advisor {
  std::string slot;
  Character person;
  bool operator==(const Advisor &) const = default;
};
struct DynamicModifier {
  std::string name, tag;
  bool enabled = false;
  bool operator==(const DynamicModifier &) const = default;
};
struct Technology {
  int level = 0, hours = 0;
  bool operator==(const Technology &) const = default;
};
struct Research {
  std::string technology, design_team;
  double points = 0, factor = 1, bonus = 0, ahead_reduction = 0;
};
struct SpecialProject {
  int province = 0, progress = 0, iterations = 0;
  std::string building;
};
struct Warehouse {
  int64_t amount = 0, market = 0; // raw, signed, scale = 100000
};
struct Nation {
  bool major = false, capitulated = false, elections_allowed = false;
  int capitulated_hours = 0, election_frequency = 0, last_election = 0;
  std::string exile_host, autonomy, ruling_party;
  std::optional<double> legitimacy;
  double political_power = 0, stability = 0, war_support = 0, command_power = 0,
         army_experience = 0, navy_experience = 0, air_experience = 0;
  int64_t manpower_states = 0, manpower_current = 0, exile_manpower = 0,
          max_exile_manpower = 0;
  bool complete_pools = true;
  std::optional<int64_t> manpower() const {
    if (!complete_pools)
      return std::nullopt;
    return manpower_states + manpower_current;
  }
  double fuel = 0, max_fuel = 0, fuel_gain_24h = 0, fuel_consumed_24h = 0;
  std::bitset<24> fuel_hours;
  std::map<int, Warehouse> stockpiles;
  std::map<std::string, ResourceBalance> resources;
  std::map<std::string, Party> parties;
  std::vector<Advisor> advisors;
  std::vector<DynamicModifier> modifiers;
  std::vector<std::string> ideas, completed_focuses;
  std::map<std::string, int> timed_ideas;
  std::string focus_tree, current_focus;
  bool continuous_focus = false, focus_paused = false;
  double focus_progress = 0;
  int research_slots = 0;
  std::vector<Research> research;
  std::map<std::string, Technology> technologies;
  std::map<std::string, SpecialProject> projects;
};
} // namespace hoi4

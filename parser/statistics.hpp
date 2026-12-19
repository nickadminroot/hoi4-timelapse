#pragma once
#include <cstdint>
#include <map>
#include <string>
#include <tuple>
namespace hoi4 {
struct Frame;
// Counts and daily IC are additive. Cumulative IC is integrated separately
// at each level so joining a faction doesn't transfer earlier production.
struct Stats {
  double civilian = 0, military = 0, dockyards = 0;
  double healthy_civ = 0, healthy_mil = 0, healthy_dock = 0;
  double trade_in = 0, trade_out = 0, civ_after_trade = 0;
  double active_civ = 0, active_mil = 0, active_dock = 0;
  double civ_ic = 0, mil_ic = 0, naval_ic = 0, repair_ic = 0;
  double divisions = 0, soldiers = 0, required = 0, tanks = 0, wings = 0,
         planes = 0, air_crew = 0;
  double ships = 0, submarines = 0, sailors = 0, convoys = 0;
  double ships_built = 0, convoys_built = 0, ships_sunk = 0, ships_lost = 0,
         convoys_lost = 0;
  double war_casualties = 0, unknown_casualties = 0;
  double est_civ_ic = 0, est_mil_ic = 0, est_naval_ic = 0;
  double observed_casualties = 0;
  double observed_hulls = 0, observed_refits = 0;
  double logged_equipment = 0, observed_equipment = 0;
  double offsite_civ = 0, offsite_mil = 0, offsite_dock = 0, license_in = 0,
         license_out = 0, market_in_ic = 0, market_out_ic = 0, cic_bank = 0;
  Stats &operator+=(const Stats &other);
};
struct Change {
  std::string tag;
  int group, reason, date, model;
  int64_t amount;
};
struct ShipChange {
  std::string tag;
  int ship, old_model, model;
};
class Timeline {
  struct Acc {
    double civ = 0, mil = 0, naval = 0, lost = 0;
    double hulls = 0, refits = 0;
    int64_t equipment = 0;
    double total_civ = 0, total_mil = 0, total_naval = 0;
    void update(Stats &next, double days);
  };
  std::map<int, int> ship_models;
  using LossKey = std::tuple<std::string, int, int, int, int>;
  std::map<LossKey, int64_t> last_loss;
  int previous = 0, run = 1;
  std::string game;
  std::map<std::string, Acc> nations, sides;
  using Relation = std::tuple<std::string, std::string, int>;
  std::map<Relation, std::int64_t> last_war;

public:
  void step(Frame &f);
};
} // namespace hoi4

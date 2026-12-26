#pragma once
#include <array>
#include <cstdint>
#include <map>
#include <optional>
#include <string>
#include <utility>
#include <vector>

namespace hoi4 {
struct Reader;
struct Token;

// One snapshot under strategic_air. The wing counters include accidents
// outside the regional histories, e.g. wings without an assigned region.
struct AirWing {
  std::string tag, executing;
  int unit = 0, accidents = 0;
  std::optional<int> region, mission, active, effective_planes;
  std::optional<double> effectiveness, superiority;
};

// Two sides with 41 fixed-point fields each. Ignore the unclassified tail of
// the 89-field 1.20 queue. The annual ring is needed only at a rollover.
using AirCounters = std::array<std::int64_t, 82>;
using AirKey = std::pair<std::string, int>;
struct AirRegion {
  int year = 0;
  bool full = false, valid = false;
  AirCounters current{};
  std::vector<AirCounters> years;
};
// The short combat_history log can overlap saves or cover only the last
// sorties. It refines regional losses, but cannot replace their totals.
struct AirReceipt {
  std::string tag;
  int region, hours, unit, reason;
  std::int64_t amount;
};
struct AirVictory {
  std::string tag, victim;
  int region, hours, unit; // unit belongs to the victim
  std::int64_t amount;
};
struct AirHistory {
  bool present = false;
  std::map<AirKey, AirRegion> regions;
  std::vector<AirWing> wings;
  std::vector<AirReceipt> receipts;
  std::vector<AirVictory> victories;
  // Own, positive sender type 2 records by region and game hour.
  std::map<AirKey, std::map<int, std::int64_t>> strikes;
};

// Called for fields inside strategic_air/<tag> and air_wings, respectively.
bool read_air_history(Reader &, Token key, Token value, const std::string &tag,
                      AirHistory &);
bool read_air_wing(Reader &, Token key, Token value, AirWing &,
                   const std::map<int, std::string> &names);

struct AirLoss {
  std::string tag, side, aircraft;
  int region;
  std::int64_t total, air_combat, aa, accident, bombed, armored_train, kamikaze;
};
struct AirDamage {
  std::string tag, side;
  int region;
  // Keep the sign of the game's division damage statistic.
  double buildings, divisions, ships, trains, trucks, railway_guns;
};
struct AirChanges {
  std::vector<AirLoss> losses;
  std::vector<AirDamage> damage;
  std::map<AirKey, std::int64_t> strikes;
  std::map<AirKey, std::string> gaps;
  std::vector<std::optional<int>> accidents; // same order as AirHistory::wings
};

// One instance per writer, advanced in frame order after Timeline::step.
class AirTimeline {
  struct Previous {
    int year;
    AirCounters current;
  };
  std::map<AirKey, Previous> regions;
  std::map<AirKey, int> wings;
  std::map<AirKey, std::int64_t> at_boundary;
  int last_run = 0, last_date = 0;
  bool present = false;

public:
  AirChanges step(int run, int date, const AirHistory &history);

  template <class DB>
  void write(DB &db, int frame, int run, int date, const AirHistory &history) {
    auto delta = step(run, date, history);
    for (const auto &x : delta.losses)
      db.row("air_losses", frame, x.tag, x.region, x.side, x.aircraft, x.total,
             x.air_combat, x.aa, x.accident, x.bombed, x.armored_train,
             x.kamikaze);
    for (const auto &x : history.receipts)
      db.row("air_receipts", frame, x.tag, x.region, x.hours, x.unit, x.reason,
             x.amount);
    for (const auto &x : history.victories)
      db.row("air_victories", frame, x.tag, x.victim, x.region, x.hours, x.unit,
             x.amount);
    for (const auto &x : delta.damage)
      db.row("air_damage", frame, x.tag, x.region, x.side, x.buildings,
             x.divisions, x.ships, x.trains, x.trucks, x.railway_guns);
    for (const auto &[key, amount] : delta.strikes)
      db.row("air_strikes", frame, key.first, key.second, amount);
    for (const auto &[key, reason] : delta.gaps)
      db.row("air_gaps", frame, key.first, key.second, reason);
    std::size_t i = 0;
    for (const auto &w : history.wings)
      db.row("air_missions", frame, w.tag, w.unit, w.region, w.mission,
             w.active, w.executing, w.effective_planes, w.effectiveness,
             w.superiority, w.accidents, delta.accidents[i++]);
  }
};
} // namespace hoi4

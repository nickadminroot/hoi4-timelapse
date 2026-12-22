#pragma once
#include <array>
#include <cstdint>
#include <string>
#include <vector>

namespace hoi4 {
struct Reader;
struct Token;

// Signed fixed point (1/100000), including fractional and negative entries.
struct LossItem {
  int model = 0;
  std::int64_t amount = 0;
};

// Dates in combat_log label rolling aggregates. An older record can change
// in the next save. For observed changes compare (tag, group, kind, reason,
// date, model) across frames. A missing bucket can mean expiry (~365 days)
// or group removal. Its disappearance does not reverse the losses.
struct EquipmentLoss {
  std::string kind; // equipment (own), enemy_equipment, equipment_recovered
  int reason = -1, date = 0; // Raw code, game clock in hours
  std::vector<LossItem> items;
};
struct ManpowerLoss {
  int reason = -1, date = 0;
  std::array<std::int64_t, 3> mp_losses{}; // Original slots, in people.
};
struct TemplateResult {
  int division = 0; // Template ID (type 52), may outlive the template
  int date = 0, win = 0, total = 0;
};
struct BattleRef {
  int id = -1; // combat_data_entry.id, including zero, scoped to one frame
  bool attacker = false;
};
struct LossLog {
  std::string tag;
  int group = 0; // orders_group ID (type 53)
  std::vector<EquipmentLoss> equipment;
  std::vector<ManpowerLoss> manpower;
  std::vector<TemplateResult> templates;
  std::vector<BattleRef> refs;
};

// Shared battle reports are a separate view of combat. Never add them to
// country logs or assign all losses on a multi-tag side to each participant.
struct BattleSide {
  std::vector<std::string> tags;
  int leader = 0, manpower_lost = 0;
  std::int64_t manpower_lost_air_factor = 0; // fixed point
  std::vector<LossItem> lost, recovered;
};
struct BattleReport {
  int id = -1, ref_count = 0, date = 0, province = 0;
  bool defensive_victory = false, player_is_attacker = false, snow = false;
  bool overrun = false;
  BattleSide attacker, defender;
};

// supply_system_2 stores 30 fixed-point daily slots per series in 1.20.
// daily_losses_index is zero-based and points to the latest slot. Keep these
// separate from equipment counts. Overlap with the log is not established.
struct SupplyLosses {
  std::string tag;
  int daily_losses_index = -1, last_lost_train_province = 0;
  std::vector<std::int64_t> railways, trains, trucks_attrition, trucks_killed;
};
// A running battle is distinct from a journal report. All four damage
// counters are cumulative damage RECEIVED by this side, in fixed point.
struct LandSide {
  std::vector<std::string> tags;
  std::vector<std::array<int, 2>> front; // (type, id), excluding reserves
  int people = 0;
  std::int64_t ground_org = 0, ground_str = 0, air_org = 0, air_str = 0;
};
struct LandCombat {
  int id = 0, province = 0, duration = 0;
  LandSide attacker, defender;
};
void read_land_combat(Reader &r, LandCombat &battle);
struct Losses {
  std::vector<LandCombat> active;
  std::vector<LossLog> logs;
  std::vector<BattleReport> battles;
  std::vector<SupplyLosses> supply;
};
bool read_losses(Reader &r, Token k, Token v, Losses &out);
} // namespace hoi4

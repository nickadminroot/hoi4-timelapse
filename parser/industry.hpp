#pragma once
#include <cstdint>
#include <map>
#include <optional>
#include <set>
#include <string>
#include <vector>
namespace hoi4 {
struct Building {
  std::string type;
  int level = 0, healthy = 0;
  int64_t partial = 0;
};
struct Input {
  std::string resource;
  int64_t amount = 0, need = 0;
};
// These queues consume resources independently of ordinary production.
// Keep them out of factory totals, output rates and new hull counts.
struct ResourceLine {
  int active = 0;
  std::vector<Input> inputs;
};
struct Line {
  char kind = 'M'; // military, naval or construction
  int id = 0, priority = 0, model = 0, manufacturer = 0;
  int active = 0, requested = 0, queued = 0, amount = 0;
  int64_t speed = 0, progress = 0, cost = 0;
  std::string building;
  int location = 0;
  bool repair = false, conversion = false, allied = false;
  // Long floats store percentage points scaled by 32768. Inactive slots are
  // also serialized, so include only workers assigned at this snapshot.
  std::vector<int64_t> efficiency;
  std::vector<Input> inputs;
  // Estimate the share of line IC proportional to each active slot's
  // efficiency. Do not apply the output modifiers twice. The save exposes one
  // speed per line.
  std::vector<double> estimated_factory_ic() const {
    int64_t total = 0;
    for (auto x : efficiency)
      total += x;
    if (!total || efficiency.size() != std::size_t(active))
      return {};
    std::vector<double> shares;
    for (auto x : efficiency)
      shares.push_back(double(speed) / 100000 * x / total);
    return shares;
  }
  double average_ic() const {
    return active ? double(speed) / 100000 / active : 0;
  }
};
struct Trade {
  int id = 0, start = 0, required = 0, lent = 0;
  std::string receiver, buyer, resource;
  int64_t delivered = 0, efficiency = 0, convoy_efficiency = 0;
};
// Only the current slot of the rolling report is a running sum. The other
// slots contain completed period averages, not individual observations.
struct Report {
  std::optional<int64_t> factory_days;
  int date = 0, days = 0, index = 0;
  std::vector<std::pair<std::string, int64_t>> output, construction;
};
struct License {
  std::string owner, giver;
  int start = 0, model = 0, required = 0, lent = 0;
};
struct Purchase {
  std::string buyer, seller;
  int id = 0, speed = 0, days = 0, completed = 0;
  int64_t cic = 0, progress = 0, collected = 0, transfer = 0;
};
using ScriptValues = std::map<std::string, int64_t>;
struct LocalIndustry {
  bool occupied = false;
  std::string occupied_tag;
  int64_t compliance = 0;
  std::vector<std::string> modifiers;
  ScriptValues variables;
};
struct Occupation {
  std::string law;
  std::map<int, std::string> overrides;
  std::vector<std::string> modifiers;
};
struct Industry {
  std::set<int> cores;
  std::string default_law;
  std::vector<std::string> decisions;
  std::map<std::string, Occupation> occupations;
  ScriptValues variables;
  std::vector<Building> offsite;
  std::vector<License> licenses;
  int64_t bank = 0;
  std::vector<Line> lines;
  std::map<char, std::vector<ResourceLine>> extra_lines;
  std::vector<Trade> exports;
  Report report;
};
} // namespace hoi4

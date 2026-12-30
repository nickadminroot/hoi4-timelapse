#include "air.hpp"
#include "binary.hpp"
#include <limits>

namespace hoi4 {
namespace {
namespace ak {
enum : unsigned short {
  id = 11,
  receiver = 198,
  type = 225,
  data = 240,
  offset = 314,
  time = 424,
  sender = 576,
  value = 776,
  history = 10293,
  tag = 10754,
  friendly = 10864,
  enemy = 10983,
  active = 11390,
  mission = 11450,
  strategic_region = 12014,
  max_elements = 12337,
  is_full = 12338,
  history_queue = 12340,
  air_accidents = 12857,
  executing_mission = 14140,
  effectiveness = 14144,
  effective_planes_count = 14145,
  effective_air_superiority = 14149,
  combat_history = 14325,
};
} // namespace ak
constexpr std::int64_t unit = 100000;
constexpr int width = 89;
constexpr int side_width = 41;
constexpr int capacities[] = {30, 12, 5};

void add(AirCounters &dst, const AirCounters &src) {
  for (std::size_t i = 0; i < dst.size(); ++i)
    dst[i] += src[i];
}

// A missing data field represents an all-zero queue. It still carries
// the cursor. Unknown layouts must not silently move a cause to a different
// column. Keep limits independent of any numbers supplied by the file.
struct Queue {
  int size = 0, offset = -1;
  bool full = false;
  std::vector<AirCounters> slots;

  bool read(Reader &r, int capacity) {
    bool valid = true, have_data = false;
    r.each([&](Token k, Token v) {
      switch (k.code) {
      case ak::max_elements:
        size = v.num();
        break;
      case ak::offset:
        offset = v.num();
        break;
      case ak::is_full:
        full = v.num();
        break;
      case ak::data: {
        if (!v.object() || have_data) {
          valid = false;
          return;
        }
        have_data = true;
        slots.resize(capacity);
        int n = 0;
        r.each([&](Token key, Token value) {
          if (key.code || value.code != 13 || n >= capacity * width) {
            valid = false;
            return;
          }
          int slot = n / width, col = n++ % width;
          if (col >= int(slots[slot].size()))
            return;
          auto raw = value.num();
          // Corrections can survive in daily, monthly and annual slots.
          // Validate changes, not the sign of a historical observation.
          // Leave room for sums of up to 30 + 12 + 5 slots and subtraction.
          constexpr auto limit = std::numeric_limits<std::int64_t>::max() / 128;
          if (raw < -limit || raw > limit)
            valid = false;
          else
            slots[slot][col] = raw;
        });
        valid &= n == capacity * width;
        break;
      }
      }
    });
    return valid && size == capacity && offset >= 0 && offset < size;
  }

  void prefix(AirCounters &sum, int end) const {
    if (!slots.empty())
      for (int i = 0; i < end; ++i)
        add(sum, slots[i]);
  }
};

void read_region(Reader &r, AirRegion &out) {
  Queue q[3];
  bool have[3]{};
  r.each([&](Token k, Token v) {
    if (k.code != ak::history_queue || !v.object())
      return;
    r.each([&](Token name, Token data) {
      if (!name.text() || !data.object())
        return;
      auto s = name.str();
      if (s.size() == 1 && s[0] >= '0' && s[0] <= '2') {
        int i = s[0] - '0';
        have[i] = !have[i] && q[i].read(r, capacities[i]);
      }
    });
  });
  if (!have[0] || !have[1] || !have[2])
    return;

  // offset identifies the OPEN slot. Queue 0 is updated in place. A wrap
  // of 30 slots advances queue 1, a wrap of 12 such blocks advances queue 2.
  // The open coarse slots can lag, overlap or retain stale values. Rebuild
  // the open 360-day block using just finished months and the daily prefix.
  // These are region-relative positions, unrelated to calendar months.
  q[0].prefix(out.current, q[0].offset + 1);
  q[1].prefix(out.current, q[1].offset);
  out.year = q[2].offset;
  out.full = q[2].full;
  out.years = std::move(q[2].slots);
  out.valid = true;
}

// The same flight may be reported by allies and enemies. Only the owner's
// friendly records supply receipts and strikes. Enemy receiver type 4 links
// the reporting country to the victim's wing for this snapshot.
void read_sortie(Reader &r, const std::string &tag, int region, bool enemy,
                 AirHistory &out) {
  int wing = 0, hour = 0;
  View wing_tag;
  std::int64_t damage = 0;
  std::vector<std::pair<int, std::int64_t>> losses;
  r.each([&](Token k, Token v) {
    if (k.code == ak::id && (v.code == 12 || v.code == 20))
      wing = v.num();
    else if (k.code == ak::time && (v.code == 12 || v.code == 20))
      hour = v.num();
    else if (k.code == ak::tag && v.text())
      wing_tag = v.str();
    else if ((k.code == ak::receiver || (!enemy && k.code == ak::sender)) &&
             v.object()) {
      int reason = 0;
      std::int64_t amount = 0;
      r.each([&](Token field, Token value) {
        if (field.code == ak::type && (value.code == 12 || value.code == 20))
          reason = value.num();
        if (field.code == ak::value && value.code == 13)
          amount = value.num();
      });
      if (k.code == ak::sender) {
        if (reason == 2 && amount > 0 &&
            amount <= std::numeric_limits<std::int64_t>::max() - damage)
          damage += amount;
      } else if ((reason == 4 || reason == 5 || reason == 10) && amount > 0 &&
                 amount % unit == 0)
        losses.emplace_back(reason, amount / unit);
    }
  });
  if (wing_tag.empty() || hour <= 0 || wing <= 0)
    return;
  if (enemy) {
    for (auto [reason, n] : losses)
      if (reason == 4 && wing_tag != tag)
        out.victories.push_back(
            {tag, std::string(wing_tag), region, hour, wing, n});
    return;
  }
  if (wing_tag != tag)
    return;
  for (auto [reason, n] : losses)
    out.receipts.push_back({tag, region, hour, wing, reason, n});
  if (damage) {
    auto &sum = out.strikes[{tag, region}][hour];
    if (damage <= std::numeric_limits<std::int64_t>::max() - sum)
      sum += damage;
  }
}

// AIRVIEW_DETAILS_CHANNEL_4 through _7, plus the unplotted scout group.
// Naval bombers are grouped with bombers. The enemy half starts at 41.
// Missile and disrupted-bomber fields are not aircraft losses. The last
// two classes have no kamikaze slot (index 30 starts the next class).
constexpr struct {
  int base, reasons;
  const char *name;
} aircraft[] = {{3, 6, "fighter"},
                {10, 6, "bomber"},
                {17, 6, "cas"},
                {24, 5, "transport"},
                {30, 5, "scout"}};

bool consistent(const std::int64_t *values, int reasons) {
  std::int64_t total = 0;
  for (int i = 1; i <= reasons; ++i) {
    if (values[i] < 0 || values[i] % unit)
      return false;
    total += values[i] / unit;
  }
  return values[0] % unit == 0 && values[0] / unit == total;
}

void append(AirChanges &out, const AirKey &key, AirCounters &delta) {
  const auto &[tag, region] = key;
  for (int side : {0, side_width}) {
    const char *label = side ? "enemy" : "own";
    auto p = delta.data() + side;
    for (auto c : aircraft) {
      auto v = p + c.base;
      // Total and causes form a single checkable record. A correction to
      // one class does not invalidate other classes or the opposite side.
      if (!consistent(v, c.reasons)) {
        out.gaps[key] = "inconsistent_counters";
        continue;
      }
      if (v[0])
        out.losses.push_back({tag, label, c.name, region, v[0] / unit,
                              v[1] / unit, v[2] / unit, v[3] / unit,
                              v[4] / unit, v[5] / unit,
                              c.reasons == 6 ? v[6] / unit : 0});
    }
    // Only division damage (1) is a signed statistic. Other targets are
    // independent counters. Keep the new baseline even after a decrease.
    for (int col : {0, 2, 36, 37, 38}) {
      if (p[col] < 0) {
        out.gaps[key] = "inconsistent_counters";
        p[col] = 0;
      }
    }
    if (p[0] || p[1] || p[2] || p[36] || p[37] || p[38]) {
      auto value = [p](int i) { return double(p[i]) / unit; };
      out.damage.push_back({tag, label, region, value(0), value(1), value(2),
                            value(36), value(37), value(38)});
    }
  }
}
} // namespace

bool read_air_history(Reader &r, Token key, Token value, const std::string &tag,
                      AirHistory &out) {
  if (key.code == ak::combat_history && value.object()) {
    r.each([&](Token region, Token data) {
      if (!data.object() || (region.code != 12 && region.code != 20))
        return;
      r.each([&](Token side, Token item) {
        if ((side.code == ak::friendly || side.code == ak::enemy) &&
            item.object())
          read_sortie(r, tag, region.num(), side.code == ak::enemy, out);
      });
    });
    return true;
  }
  if (key.code != ak::history || !value.object())
    return false;
  out.present = true;
  r.each([&](Token region, Token v) {
    if (!v.object() || (region.code != 12 && region.code != 20))
      r.fail("Expected numbered strategic air history");
    auto [it, fresh] = out.regions.try_emplace({tag, int(region.num())});
    if (!fresh)
      r.fail("Duplicate strategic air history");
    read_region(r, it->second);
  });
  return true;
}

bool read_air_wing(Reader &r, Token key, Token value, AirWing &wing,
                   const std::map<int, std::string> &names) {
  if (key.code == ak::air_accidents) {
    wing.accidents = value.num();
    return true;
  }
  if (key.code != ak::mission || !value.object())
    return false;
  r.each([&](Token k, Token v) {
    switch (k.code) {
    case ak::type:
      wing.mission = v.num();
      break;
    case ak::active:
      wing.active = v.num();
      break;
    case ak::strategic_region:
      wing.region = v.num();
      break;
    case ak::executing_mission: {
      auto it = names.find(v.code);
      wing.executing = v.text() || it == names.end() ? v.raw() : it->second;
      break;
    }
    case ak::effective_planes_count:
      wing.effective_planes = v.num();
      break;
    case ak::effectiveness:
      wing.effectiveness = double(v.num()) / unit;
      break;
    case ak::effective_air_superiority:
      wing.superiority = double(v.num()) / unit;
      break;
    }
  });
  return true;
}

AirChanges AirTimeline::step(int run, int date, const AirHistory &history) {
  AirChanges out;
  bool continuing = last_date && run == last_run && date >= last_date;
  decltype(wings) next_wings;
  for (const auto &w : history.wings) {
    AirKey key{w.tag, w.unit};
    auto old = wings.find(key);
    auto &delta = out.accidents.emplace_back();
    if (continuing && old != wings.end() && w.accidents >= old->second)
      delta = w.accidents - old->second;
    next_wings.emplace(key, w.accidents);
  }
  wings.swap(next_wings);

  // Sorties can occur on either side of a save made at their exact hour.
  // Count the increase at that boundary and all later hits through this
  // snapshot. Never bring over an earlier branch's boundary.
  decltype(at_boundary) boundary;
  for (const auto &[key, hits] : history.strikes) {
    std::int64_t total = 0;
    for (auto [hour, amount] : hits) {
      if (hour == date)
        boundary[key] = amount;
      if (!continuing || hour < last_date || hour > date)
        continue;
      if (hour == last_date)
        amount -= at_boundary[key];
      if (amount > 0 &&
          amount <= std::numeric_limits<std::int64_t>::max() - total)
        total += amount;
    }
    if (total)
      out.strikes.emplace(key, total);
  }
  at_boundary.swap(boundary);

  decltype(regions) next;
  if (!history.present || (continuing && !present))
    out.gaps[{"", 0}] = "no_history";
  for (const auto &[key, region] : history.regions) {
    next.emplace(key,
                 Previous{region.valid ? region.year : -1, region.current});
    if (!region.valid) {
      out.gaps[key] = "unsupported_queue";
      continue;
    }
    if (!continuing || !present)
      continue;
    auto it = regions.find(key);
    bool fresh = it == regions.end();
    int first = fresh ? 0 : it->second.year;
    if (first < 0 || (fresh && region.full) ||
        (!region.full && first > region.year)) {
      out.gaps[key] = "no_baseline";
      continue;
    }
    // More than four complete 360-day blocks may overwrite the cursor
    // of the previous observation in the five-slot ring.
    if (date - last_date >= 4 * 360 * 24) {
      out.gaps[key] = "history_expired";
      continue;
    }
    AirCounters delta = region.current;
    if (!region.years.empty())
      for (int j = first; j != region.year; j = (j + 1) % 5)
        add(delta, region.years[j]);
    if (!fresh)
      for (std::size_t j = 0; j < delta.size(); ++j)
        delta[j] -= it->second.current[j];
    append(out, key, delta);
  }
  if (continuing && history.present)
    for (const auto &[key, _] : regions)
      if (!next.contains(key))
        out.gaps[key] = "history_removed";
  regions.swap(next);
  last_run = run;
  last_date = date;
  present = history.present;
  return out;
}
} // namespace hoi4

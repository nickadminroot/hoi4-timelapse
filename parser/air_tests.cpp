// Standalone tests. Build together with air.cpp, no game files required.
#include "air.hpp"
#include "binary.hpp"
#include <iostream>
#include <limits>
#include <stdexcept>

namespace {
using namespace hoi4;
void check(bool ok, const char *why) {
  if (!ok)
    throw std::runtime_error(why);
}

// Synthetic HOI4bin, with the same token types as the 1.20 queues.
struct Binary {
  std::string data = "HOI4bin";
  template <class T> void put(T v) {
    data.append(reinterpret_cast<const char *>(&v), sizeof(v));
  }
  void code(std::uint16_t c) { put(c); }
  void field(int key, int type) {
    code(key);
    code(1);
    code(type);
  }
  void number(int key, int v) {
    field(key, 12);
    put(v);
  }
  void fixed(std::int64_t raw) {
    code(13);
    put(raw);
  }
  void queue(int level, int cursor, int slot, const AirCounters &row,
             bool truncated = false) {
    int count = level == 0 ? 30 : level == 1 ? 12 : 5;
    code(15);
    code(1);
    put(char('0' + level));
    code(1);
    code(3);
    number(12337, count);
    number(314, cursor);
    field(12338, 14);
    put(char(0));
    if (slot >= 0) {
      field(240, 3);
      for (int n = 0; n < count * 89 - truncated; ++n)
        fixed(n / 89 == slot && n % 89 < 82 ? row[n % 89] : 0);
      code(4);
    }
    code(4);
  }
};

AirHistory sample(int day, int month, int year, const AirCounters &daily,
                  int last_month = -1, const AirCounters &monthly = {},
                  bool truncated = false) {
  Binary b;
  b.field(10293, 3);
  b.code(12);
  b.put(39);
  b.code(1);
  b.code(3);
  b.field(12340, 3);
  b.queue(0, day, day, daily, truncated);
  b.queue(1, month, last_month, monthly);
  b.queue(2, year, -1, {});
  b.code(4);
  b.code(4);
  b.code(4);
  AirHistory result;
  Reader r(b.data);
  r.each(
      [&](Token k, Token v) {
        check(read_air_history(r, k, v, "GER", result), "history");
      },
      true);
  return result;
}

void channels() {
  AirCounters a{};
  for (int i = 1; i <= 6; ++i) {
    a[3] += i * 100000;
    a[3 + i] = i * 100000;
  }
  a[24] = a[27] = 100000;
  a[30] = a[31] = 900000;
  a[58] = a[60] = 200000;
  a[39] = 50000000; // disrupted bombers, no losses
  a[40] = 300000;   // missiles, not scouts
  a[42] = 125000;
  a[78] = 50000;
  auto f = sample(2, 1, 1, a, 1, a); // stale open monthly slot
  AirTimeline t;
  AirHistory empty;
  empty.present = true;
  t.step(1, 24, empty);
  auto d = t.step(1, 48, f);
  check(d.gaps.empty() && d.losses.size() == 4, "four classes");
  auto &x = d.losses[0];
  check(x.tag == "GER" && x.region == 39 && x.aircraft == "fighter" &&
            x.side == "own" && x.total == 21 && x.air_combat == 1 &&
            x.aa == 2 && x.accident == 3 && x.bombed == 4 &&
            x.armored_train == 5 && x.kamikaze == 6,
        "fighter reasons");
  check(d.losses[1].aircraft == "transport" && d.losses[1].kamikaze == 0 &&
            d.losses[2].aircraft == "scout" && d.losses[2].total == 9 &&
            d.losses[3].aircraft == "cas" && d.losses[3].side == "enemy" &&
            d.losses[3].aa == 2,
        "class boundaries");
  check(d.damage.size() == 1 && d.damage[0].side == "enemy" &&
            d.damage[0].divisions == 1.25 && d.damage[0].trucks == 0.5,
        "damage scale");
  check(t.step(1, 48, f).losses.empty(), "same frame twice");
  check(t.step(2, 72, f).losses.empty(), "run reset");
}

AirCounters losses(int count) {
  AirCounters a{};
  a[10] = a[12] = 100000 * count;
  return a;
}

void signed_division_damage() {
  AirTimeline t;
  t.step(1, 24, sample(28, 0, 0, {}));
  auto a = losses(2);
  a[1] = -12500;
  a[42] = -25000;
  auto d = t.step(1, 48, sample(29, 0, 0, a));
  check(d.gaps.empty() && d.losses.size() == 1 && d.losses[0].aa == 2,
        "signed division damage preserves aircraft losses");
  check(d.damage.size() == 2 && d.damage[0].side == "own" &&
            d.damage[0].divisions == -0.125 && d.damage[1].side == "enemy" &&
            d.damage[1].divisions == -0.25,
        "signed division damage on both sides");
  d = t.step(1, 72, sample(0, 1, 0, losses(1), 0, a));
  check(d.gaps.empty() && d.damage.empty() && d.losses.size() == 1 &&
            d.losses[0].aa == 1,
        "negative values in a completed month are not counted again");
}

void rollovers() {
  AirTimeline t;
  auto f = sample(29, 10, 4, losses(5));
  check(t.step(1, 24, f).losses.empty(), "first save is a baseline");
  f = sample(0, 11, 4, losses(1), 10, losses(7));
  auto d = t.step(1, 48, f);
  check(d.losses.size() == 1 && d.losses[0].total == 3, "month wrap");
  f = sample(1, 0, 0, losses(3));
  auto &q = f.regions.begin()->second;
  q.years.resize(5);
  q.years[4] = losses(12);
  q.full = true;
  d = t.step(1, 48 + 31 * 24, f);
  check(d.losses.size() == 1 && d.losses[0].total == 7, "year ring wrap");
  q.current = losses(4);
  d = t.step(1, 48 + 32 * 24, f);
  check(d.losses.size() == 1 && d.losses[0].total == 1, "open slot changed");
  d = t.step(1, 48 + 1600 * 24, f);
  check(d.losses.empty() && d.gaps.size() == 1, "expired interval");
}

void corrections() {
  AirTimeline t;
  auto before = losses(1);
  before[78] = 200000;
  t.step(1, 24, sample(28, 0, 0, before));
  auto a = losses(3);
  a[3] = a[4] = -300000; // own fighter correction
  a[44] = a[45] = 100000;
  a[78] = 77258; // enemy truck damage revised down
  a[77] = 50000;
  auto d = t.step(1, 48, sample(29, 0, 0, a));
  check(d.gaps.size() == 1 && d.gaps.at({"GER", 39}) == "inconsistent_counters",
        "flag only the interval containing the corrections");
  check(d.losses.size() == 2 && d.losses[0].aa == 2 &&
            d.losses[0].aircraft == "bomber" && d.losses[1].side == "enemy" &&
            d.losses[1].aircraft == "fighter" && d.losses[1].air_combat == 1,
        "preserve other classes and the opposite side");
  check(d.damage.size() == 1 && d.damage[0].side == "enemy" &&
            d.damage[0].trucks == 0 && d.damage[0].trains == 0.5,
        "preserve other targets");
  AirCounters daily{};
  daily[3] = daily[4] = 100000;
  daily[78] = 25000;
  d = t.step(1, 72, sample(0, 1, 0, daily, 0, a));
  check(d.gaps.empty() && d.losses.size() == 1 && d.losses[0].air_combat == 1 &&
            d.damage.size() == 1 && d.damage[0].trucks == 0.25,
        "use corrected baseline across a month boundary");
  d = t.step(1, 96, sample(1, 1, 0, daily, 0, a));
  check(d.gaps.empty() && d.losses.empty() && d.damage.empty(),
        "historical correction does not repeat");
}

void invalid() {
  AirCounters extreme{};
  extreme[42] = std::numeric_limits<std::int64_t>::min();
  check(!sample(1, 0, 0, extreme).regions.begin()->second.valid,
        "unsafe signed value");

  AirTimeline t;
  t.step(1, 24, sample(1, 1, 1, {}));
  auto bad = losses(3);
  bad[12] = 200000;
  auto d = t.step(1, 48, sample(2, 1, 1, bad));
  check(d.losses.empty() && d.gaps.size() == 1, "total/reason mismatch");
  d = t.step(1, 72, sample(3, 1, 1, {}, -1, {}, true));
  check(d.losses.empty() && d.gaps.size() == 1, "short data array");
  d = t.step(1, 96, sample(4, 1, 1, losses(10)));
  check(d.losses.empty() && d.gaps.size() == 1, "no baseline after bad queue");
}

struct VictoryRows {
  std::vector<int> frames;
  void row(View table, int frame, const auto &...) {
    if (table == "air_victories")
      frames.push_back(frame);
  }
};

void sorties() {
  Binary b;
  b.field(14325, 3);
  b.code(12);
  b.put(39);
  b.code(1);
  b.code(3);
  auto sortie = [&](int side, const std::string &tag, int wing = 42,
                    int hour = 1000) {
    b.field(side, 3);
    b.number(11, wing);
    b.number(424, hour);
    auto event = [&](int key, int type, std::int64_t amount) {
      b.field(key, 3);
      b.number(225, type);
      b.code(776);
      b.code(1);
      b.fixed(amount);
      b.code(4);
    };
    event(198, 3, 600000); // disruptions
    event(198, 4, 200000);
    event(198, 4, 0);
    event(198, 4, -100000);
    event(198, 4, 150000); // invalid fractional count
    event(198, 5, 100000);
    event(198, 10, 400000);
    event(198, 5, 50000);  // invalid fractional count
    event(576, 4, 300000); // sender
    event(576, 2, 38505);  // positive damage, no aircraft debit
    event(576, 2, -69000);
    b.field(10754, 15);
    b.code(tag.size());
    b.data += tag;
    b.code(4);
  };
  sortie(10864, "AAA");
  sortie(10864, "BBB"); // allied
  sortie(10983, "AAA"); // self
  sortie(10983, "");
  sortie(10983, "BBB", 0);
  sortie(10983, "BBB", 42, 0);
  sortie(10983, "BBB");
  sortie(10983, "BBB"); // identical entry in the same snapshot
  sortie(10983, "CCC", 57, 1003);
  b.code(4);
  b.code(4);
  Reader r(b.data);
  AirHistory f;
  r.each(
      [&](Token k, Token v) {
        check(read_air_history(r, k, v, "AAA", f), "sortie log");
      },
      true);
  check(!f.present && f.receipts.size() == 3, "not a regional ledger");
  const auto &x = f.receipts[0];
  check(x.tag == "AAA" && x.unit == 42 && x.region == 39 && x.hours == 1000 &&
            x.reason == 4 && x.amount == 2 && f.receipts[1].reason == 5 &&
            f.receipts[1].amount == 1 && f.receipts[2].reason == 10 &&
            f.receipts[2].amount == 4,
        "per-wing receiver channels");
  check(f.victories.size() == 3, "only enemy air combat receivers");
  for (int i = 0; i < 3; ++i) {
    const auto &v = f.victories[i];
    check(v.tag == "AAA" && v.victim == (i < 2 ? "BBB" : "CCC") &&
              v.region == 39 && v.hours == (i < 2 ? 1000 : 1003) &&
              v.unit == (i < 2 ? 42 : 57) && v.amount == 2,
          "victim owns the recorded wing");
  }
  VictoryRows rows;
  AirTimeline snapshots;
  snapshots.write(rows, 7, 1, 1001, f);
  snapshots.write(rows, 8, 1, 1002, f);
  check(rows.frames == std::vector<int>{7, 7, 7, 8, 8, 8},
        "keep all victory records on every save, regardless of interval");
  const AirKey key{"AAA", 39};
  check(f.strikes.size() == 1 && f.strikes.at(key).at(1000) == 38505,
        "only own successful friend strikes count");
  AirTimeline t;
  check(t.step(1, 999, {}).strikes.empty(), "no prior history");
  check(t.step(1, 1000, f).strikes.at(key) == 38505, "new hits at save hour");
  check(t.step(1, 1000, f).strikes.empty(), "overlapping sortie");
  f.strikes[key][1000] += 25000;
  f.strikes[key][1001] = 10000;
  check(t.step(1, 1001, f).strikes.at(key) == 35000,
        "new hits at both boundaries, counted once");
  check(t.step(2, 1000, f).strikes.empty(), "no strikes across a rollback");
}

void wing() {
  Binary b;
  b.number(12857, 4);
  b.field(11450, 3);
  b.number(12014, 39);
  b.number(225, 1);
  b.field(14140, 12335);
  b.number(14145, 58);
  b.code(14144);
  b.code(1);
  b.fixed(57621);
  b.code(4);
  Reader r(b.data);
  AirHistory f;
  auto &w = f.wings.emplace_back();
  w.unit = 2;
  w.tag = "GER";
  r.each(
      [&](Token k, Token v) {
        read_air_wing(r, k, v, w, {{12335, "air_superiority"}});
      },
      true);
  check(w.accidents == 4 && w.executing == "air_superiority" &&
            w.mission == 1 && w.region == 39 && w.effective_planes == 58 &&
            w.effectiveness == 0.57621,
        "wing mission");
  AirTimeline t;
  check(!t.step(1, 24, f).accidents[0], "new wing");
  w.accidents = 6;
  check(t.step(1, 48, f).accidents[0] == 2, "wing increment");
  w.accidents = 1;
  check(!t.step(1, 72, f).accidents[0], "wing reset");
}
} // namespace

int main() try {
  channels();
  signed_division_damage();
  rollovers();
  corrections();
  invalid();
  sorties();
  wing();
} catch (const std::exception &e) {
  std::cerr << e.what() << '\n';
  return 1;
}

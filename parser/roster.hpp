#pragma once
#include "binary.hpp"
#include "hoi4.hpp"
#include "keys.hpp"

namespace hoi4 {
// The lobby can retain a disconnected user. Keep army evidence independent
// and preserve repeated tags (co-op) and an absent multiplayer header.
struct Seat {
  string tag, user;
  int leader = -1;
};
struct Orders {
  int groups = 0, orders = 0, templates = 0, targets = 0;
};
struct Roster {
  bool present = false;
  vector<Seat> seats;
  map<string, Orders> armies;
};

template <class Add> void read_seats(Reader &r, Add add) {
  r.each([&](Token tag, Token record) {
    if (!tag.text() || !record.object())
      r.fail("Invalid lobby entry");
    Seat seat;
    seat.tag = tag.raw();
    r.each([&](Token k, Token v) {
      if (k.code == key::user && v.text())
        seat.user = v.raw();
      if (k.code == key::country_leader)
        seat.leader = v.num();
    });
    add(std::move(seat));
  });
}

inline Roster roster(View bytes) {
  enum : unsigned short {
    ai = 11079,
    force_concentration_target = 11171,
    theatres = 12217,
    theatre = 12058,
    orders_group = 12462,
    order_instance = 13815,
    target_template = 13959,
  };
  Reader r(bytes);
  Roster out;
  auto country = [&](Token tag, Token block) {
    if (!tag.text() || !block.object())
      return;
    Orders a;
    auto group = [&](Token k, Token v) {
      if (k.code != orders_group || !v.object())
        return;
      ++a.groups;
      r.each([&](Token t, Token value) {
        if (t.code == order_instance && value.object())
          ++a.orders;
        if (t.code == target_template && value.object())
          ++a.templates;
      });
    };
    r.each([&](Token k, Token v) {
      if (!v.object())
        return;
      if (k.code == ai)
        r.each([&](Token key, Token item) {
          if (key.code == force_concentration_target && item.object())
            ++a.targets;
        });
      if (k.code == theatres)
        r.each([&](Token key, Token item) {
          if (key.code == theatre && item.object())
            r.each(group);
        });
    });
    out.armies[tag.raw()] = a;
  };
  r.each(
      [&](Token k, Token v) {
        if (k.code == key::player_countries && v.object()) {
          out.present = true;
          read_seats(r, [&](Seat s) { out.seats.push_back(std::move(s)); });
        }
        if (k.code == key::countries && v.object())
          r.each(country);
      },
      true);
  return out;
}
} // namespace hoi4

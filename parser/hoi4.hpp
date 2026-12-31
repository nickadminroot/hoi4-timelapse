#pragma once
#include "air.hpp"
#include "industry.hpp"
#include "losses.hpp"
#include "nations.hpp"
#include "navy.hpp"
#include "statistics.hpp"
#include <array>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <map>
#include <set>
#include <string>
#include <string_view>
#include <vector>

namespace hoi4 {
using std::string, std::vector, std::map;
using Path = std::filesystem::path;
using Names = map<int, string>;
using Pair = std::pair<int, int>;
using Tags = std::pair<string, string>;
constexpr int scale = 100000;
Names load_tokens(const Path &file);
using DeploymentStock = map<string, map<int, int64_t>>;
DeploymentStock deployment_stock(std::string_view bytes);
map<string, vector<Pair>> equipment_conversions(std::string_view bytes);
string game_date(int hours);
struct State {
  string owner, controller;
  vector<Building> buildings;
  LocalIndustry industry;
  std::optional<int> available_manpower;
  string control() const { return controller.empty() ? owner : controller; }
};
struct Orders {
  int groups = 0, orders = 0, templates = 0, targets = 0;
};
struct Country {
  string original, cosmetic;
  int capital = 0, faction = 0;
  bool fighting = false;
  Industry industry;
  Orders army;
  string side(const string &tag) const;
};
struct Faction {
  int id = 0;
  string name, icon;
  int rgb = 0;
  vector<string> members;
};
struct Raid {
  int id = 0, hours = 0, province = 0, state = 0, source_province = 0;
  string attacker, victim, type, result, source_tag, source_type;
};
struct War {
  string a, b;
  int start = 0;
  int64_t losses_a = 0, losses_b = 0;
  bool a_started = false;
  int64_t unknown_a = 0, unknown_b = 0;
};
struct Model {
  bool operator==(const Model &) const = default;
  int id = 0, parent = 0;
  string type, name, creator;
  vector<Tags> modules;
};
struct Template {
  bool operator==(const Template &) const = default;
  int id = 0;
  string name, country, name_group;
  vector<Tags> battalions;
};
struct Base {
  int id = 0, state = 0, carrier = 0, capacity = 0, province = 0;
};
struct Stock {
  int model = 0;
  int64_t amount = 0;
}; // Fixed point, units of 1/100000
// Cumulative readings, not flows. A script variable belongs to its record
// keeper. Its interpretation (including the actual recipient) is mod-specific.
struct LeaseReading {
  string field, tag, partner;
  int agreement, since, model;
  int64_t raw;
  bool operator==(const LeaseReading &) const = default;
};
vector<LeaseReading> lend_lease(std::string_view bytes);
struct Personnel {
  string tag;
  int actual = 0, required = 0;
};
struct Unit {
  char kind = 'D';
  int id = 0, id_type = 0;
  string country, logical, name;
  int name_type = -1, name_order = -1;
  // Volunteers fight for their receiving country. Preserve the original tag.
  const string &combat_tag() const {
    return kind == 'D' && !logical.empty() && logical != "---" ? logical
                                                               : country;
  }
  int province = 0, design = 0;
  int people = 0, required = 0;
  int64_t strength = 0, organisation = 0, experience = 0, fuel = 0;
  vector<Personnel> sources;
  vector<Stock> stock;
  int pool = 0, base = 0, capacity = 0, transfer = 0, deployment = 0;
  string role;
  int front = 0;
  string side, reason;
  double x = 0, y = 0, nearest_x = 0, nearest_y = 0, distance = 0;
};
struct Point {
  double x = 0, y = 0;
};
struct Segment {
  int x, y, dx, dy;
  int positive = 0;
}; // start and vector in BMP pixels (top left origin)
struct Province {
  int id = 0, state = 0, continent = 0, landmass = 0, rgb = 0;
  bool land = false, blocked = false;
  Point center;
  int pixels = 0;
  bool lake = false;
};
struct Border {
  int a, b;
  vector<Segment> segments;
};
struct Map {
  int width = 0, height = 0;
  map<int, Province> provinces;
  map<int, Point> airports;
  map<int, int> airport_province;
  map<string, int> colors;
  vector<Border> borders;
  // Sea provinces and representative lake IDs at land border endpoints.
  map<int, vector<int>> shores;
  std::set<int> states;
  NationalRules national_rules;
};
struct Front {
  int id = 0;
  string a, b;
  vector<std::pair<int, int>> edges;
}; // border index, index of province on side A
struct Pocket {
  int front;
  string side;
  double area_km2, gap_km;
  bool joined;
  vector<int> borders;
  string kind = "ring";
};
struct Geography {
  double km_per_px = 7.114, max_area = 40000, max_gap = 1000;
};
struct FrontTotals {
  int64_t divisions = 0, people = 0, required = 0, wings = 0;
  double tanks = 0, planes = 0;
};
struct Frame {
  string version, player, game_id, checksum;
  vector<std::pair<string, string>> lobby;
  int date = 0, save_version = 0;
  map<int, State> states;
  // HOI4bin provinces/<id>/controller. Omitted when the state owner holds it.
  map<int, string> province_controllers;
  // Derived by assign_fronts with the campaign map. Only differences from
  // State::control() are exposed in Python and in the SQLite overrides table.
  map<int, string> overrides;
  // Some saves list only provinces with data. Empty objects mark a full list.
  vector<int> province_ids;
  bool has_empty_province = false;
  map<string, Country> countries;
  map<string, string> overlords;
  vector<Raid> raids;
  vector<War> wars;
  vector<Faction> factions;
  vector<Model> models;
  vector<Template> templates;
  map<int, Base> bases;
  vector<Unit> units;
  DeploymentStock deploying;
  vector<LeaseReading> leases;
  vector<Front> fronts;
  vector<Pocket> pockets;
  map<std::pair<int, string>, FrontTotals> front_totals;
  map<string, int> palette(const Map &world) const;
  const string &controller(int province, const Map &world) const;
  Navy navy;
  Losses losses;
  AirHistory air_history;
  map<string, Stats> stats, sides;
  vector<Purchase> purchases;
  vector<Change> loss_changes;
  vector<ShipChange> ship_changes;
  int delta_hours = 0, run = 1;
  map<string, Nation> nations;
};
string category(const string &type);
void summarize(Frame &f);
Frame parse_save(std::string_view bytes, const Names &names);
Map load_map(const Path &game, const vector<Path> &mods = {});
enum class Land { Both, Continent, Landmass };
void assign_fronts(const Map &world, Frame &frame, Land mode = Land::Both,
                   Geography limits = {});
using SaveCallback = std::function<bool(string name, string bytes)>;
void read_saves(const Path &input, const SaveCallback &consume);
} // namespace hoi4

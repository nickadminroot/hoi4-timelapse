#include "pipeline.hpp"
#include <pybind11/pybind11.h>
#include <pybind11/stl.h>
namespace py = pybind11;
using namespace hoi4;
void bind_world(py::module_ &m) {
  py::class_<State>(m, "State")
      .def_readonly("owner", &State::owner)
      .def_readonly("controller", &State::controller)
      .def_readonly("buildings", &State::buildings)
      .def_property_readonly("control", &State::control);
  py::class_<Country>(m, "Country")
      .def_readonly("original", &Country::original)
      .def_readonly("cosmetic", &Country::cosmetic)
      .def_readonly("capital", &Country::capital)
      .def_readonly("faction", &Country::faction)
      .def_readonly("fighting", &Country::fighting)
      .def_readonly("industry", &Country::industry)
      .def("side", &Country::side);
  py::class_<Faction>(m, "Faction")
      .def_readonly("id", &Faction::id)
      .def_readonly("name", &Faction::name)
      .def_readonly("icon", &Faction::icon)
      .def_readonly("rgb", &Faction::rgb)
      .def_readonly("members", &Faction::members);
  py::class_<War>(m, "War")
      .def_readonly("a", &War::a)
      .def_readonly("b", &War::b)
      .def_readonly("start", &War::start)
      .def_readonly("losses_a", &War::losses_a)
      .def_readonly("losses_b", &War::losses_b)
      .def_readonly("a_started", &War::a_started)
      .def_readonly("unknown_a", &War::unknown_a)
      .def_readonly("unknown_b", &War::unknown_b);
  py::class_<Point>(m, "Point")
      .def_readonly("x", &Point::x)
      .def_readonly("y", &Point::y);
  py::class_<Segment>(m, "Segment")
      .def_readonly("x", &Segment::x)
      .def_readonly("y", &Segment::y)
      .def_readonly("dx", &Segment::dx)
      .def_readonly("dy", &Segment::dy);
  py::class_<Province>(m, "Province")
      .def_readonly("id", &Province::id)
      .def_readonly("state", &Province::state)
      .def_readonly("continent", &Province::continent)
      .def_readonly("landmass", &Province::landmass)
      .def_readonly("rgb", &Province::rgb)
      .def_readonly("land", &Province::land)
      .def_readonly("blocked", &Province::blocked)
      .def_readonly("center", &Province::center);
  py::class_<Border>(m, "Border")
      .def_readonly("a", &Border::a)
      .def_readonly("b", &Border::b)
      .def_readonly("segments", &Border::segments);
  py::class_<Map>(m, "Map")
      .def_readonly("width", &Map::width)
      .def_readonly("height", &Map::height)
      .def_readonly("provinces", &Map::provinces)
      .def_readonly("airports", &Map::airports)
      .def_readonly("airport_province", &Map::airport_province)
      .def_readonly("colors", &Map::colors)
      .def_readonly("borders", &Map::borders)
      .def_readonly("states", &Map::states);
  py::class_<Pocket>(m, "Pocket")
      .def_readonly("front", &Pocket::front)
      .def_readonly("side", &Pocket::side)
      .def_readonly("area_km2", &Pocket::area_km2)
      .def_readonly("gap_km", &Pocket::gap_km)
      .def_readonly("joined", &Pocket::joined)
      .def_readonly("kind", &Pocket::kind)
      .def_readonly("borders", &Pocket::borders);
  py::class_<Front>(m, "Front")
      .def_readonly("id", &Front::id)
      .def_readonly("a", &Front::a)
      .def_readonly("b", &Front::b)
      .def_readonly("edges", &Front::edges);
  py::class_<Source>(m, "Source")
      .def_readonly("name", &Source::name)
      .def_readonly("sha256", &Source::sha256)
      .def_readonly("bytes", &Source::bytes)
      .def_readonly("index", &Source::index);
  py::class_<FrontTotals>(m, "FrontTotals")
      .def_readonly("divisions", &FrontTotals::divisions)
      .def_readonly("people", &FrontTotals::people)
      .def_readonly("required", &FrontTotals::required)
      .def_readonly("tanks", &FrontTotals::tanks)
      .def_readonly("wings", &FrontTotals::wings)
      .def_readonly("planes", &FrontTotals::planes);
  py::class_<Frame>(m, "Frame")
      .def_readonly("version", &Frame::version)
      .def_readonly("player", &Frame::player)
      .def_readonly("game_id", &Frame::game_id)
      .def_readonly("checksum", &Frame::checksum)
      .def_readonly("date", &Frame::date)
      .def_readonly("save_version", &Frame::save_version)
      .def_readonly("states", &Frame::states)
      .def_readonly("overrides", &Frame::overrides)
      .def_readonly("province_ids", &Frame::province_ids)
      .def_readonly("countries", &Frame::countries)
      .def_readonly("wars", &Frame::wars)
      .def_readonly("factions", &Frame::factions)
      .def_readonly("models", &Frame::models)
      .def_readonly("templates", &Frame::templates)
      .def_readonly("bases", &Frame::bases)
      .def_readonly("units", &Frame::units)
      .def_readonly("fronts", &Frame::fronts)
      .def_readonly("pockets", &Frame::pockets)
      .def_readonly("front_totals", &Frame::front_totals)
      .def("palette", &Frame::palette)
      .def("controller", &Frame::controller)
      .def_readonly("navy", &Frame::navy)
      .def_readonly("losses", &Frame::losses)
      .def_readonly("stats", &Frame::stats)
      .def_readonly("sides", &Frame::sides)
      .def_readonly("delta_hours", &Frame::delta_hours)
      .def_readonly("run", &Frame::run)
      .def_readonly("purchases", &Frame::purchases)
      .def_readonly("loss_changes", &Frame::loss_changes)
      .def_readonly("ship_changes", &Frame::ship_changes)
      .def_property_readonly("timestamp",
                             [](const Frame &f) { return game_date(f.date); })
      .def("nation",
           [](const Frame &f, const string &tag) { return f.stats.at(tag); })
      .def("alliance",
           [](const Frame &f, const string &side) { return f.sides.at(side); })
      .def("industry",
           [](const Frame &f, const string &tag) {
             return f.countries.at(tag).industry;
           })
      .def("control", [](const Frame &f, const Map &world) {
        py::dict result;
        for (auto &[i, p] : world.provinces)
          if (p.state)
            result[py::int_(i)] = f.controller(i, world);
        return result;
      });
}

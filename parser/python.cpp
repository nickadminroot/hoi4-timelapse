#include "pipeline.hpp"
#include <pybind11/pybind11.h>
#include <pybind11/stl.h>
#include <pybind11/stl/filesystem.h>
namespace py = pybind11;
using namespace hoi4;
using namespace pybind11::literals;
void bind_economy(py::module_ &);
void bind_forces(py::module_ &);
void bind_losses(py::module_ &);
void bind_world(py::module_ &);
namespace {
struct Parser {
  Names names;
  Geography geography;
  Map world;
  Parser(const Path &game, const vector<Path> &mods, const Path &tokens,
         double km, double area, double gap)
      : names(load_tokens(tokens)), geography{km, area, gap},
        world(load_map(game, mods)) {}
  Frame read(const Path &input, int index, Land mode) const {
    if (index < 1)
      throw std::runtime_error("Expected a 1-based frame number");
    py::gil_scoped_release release;
    Frame result;
    int pos = 0;
    read_saves(input, [&](string, string bytes) {
      if (++pos != index)
        return true;
      result = parse_save(bytes, names);
      assign_fronts(world, result, mode, geography);
      return false;
    });
    if (pos != index)
      throw std::runtime_error("Frame not found");
    return result;
  }
  void scan(const Path &input, py::function fn, int jobs, Land mode,
            const std::optional<Path> &manifest) const {
    py::gil_scoped_release release;
    analyze(input, names, world,
            {jobs, mode, manifest.value_or(Path{}), geography},
            [&](const Source &src, Frame &&frame) {
              py::gil_scoped_acquire acquire;
              // Transfer ownership. Keeping a Python object after its callback
              // is safe.
              fn(py::cast(Source(src)), py::cast(std::move(frame)));
            });
  }
};
} // namespace
PYBIND11_MODULE(hoi4tl, m) {
  m.attr("SCALE") = scale;
  m.def("game_date", &game_date);
  m.def("category", &category);
  py::enum_<Land>(m, "Land")
      .value("BOTH", Land::Both)
      .value("CONTINENT", Land::Continent)
      .value("LANDMASS", Land::Landmass);
  bind_economy(m);
  bind_forces(m);
  bind_losses(m);
  bind_world(m);
  py::class_<Parser>(m, "Parser")
      .def(py::init<const Path &, const vector<Path> &, const Path &, double,
                    double, double>(),
           "game"_a, "mods"_a = vector<Path>{}, "tokens"_a = Path(DICTIONARY),
           "km_per_pixel"_a = 7.114, "pocket_area"_a = 40000.,
           "pocket_distance"_a = 1000.)
      .def_readonly("world", &Parser::world)
      .def("read", &Parser::read, "input"_a, "index"_a = 1,
           "land"_a = Land::Both,
           "One snapshot (1-based). History-dependent metrics start at zero. "
           "Use scan for a timeline.")
      .def("scan", &Parser::scan, "input"_a, "callback"_a, "jobs"_a = 4,
           "land"_a = Land::Both, "manifest"_a = py::none());
}

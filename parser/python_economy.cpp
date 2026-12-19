#include "pipeline.hpp"
#include <pybind11/pybind11.h>
#include <pybind11/stl.h>
namespace py = pybind11;
using namespace hoi4;
void bind_economy(py::module_ &m) {
  py::class_<Building>(m, "Building")
      .def_readonly("type", &Building::type)
      .def_readonly("level", &Building::level)
      .def_readonly("healthy", &Building::healthy)
      .def_readonly("partial", &Building::partial);
  py::class_<Input>(m, "Input")
      .def_readonly("resource", &Input::resource)
      .def_readonly("amount", &Input::amount)
      .def_readonly("need", &Input::need);
  py::class_<Line>(m, "Line")
      .def_readonly("kind", &Line::kind)
      .def_readonly("id", &Line::id)
      .def_readonly("priority", &Line::priority)
      .def_readonly("model", &Line::model)
      .def_readonly("manufacturer", &Line::manufacturer)
      .def_readonly("active", &Line::active)
      .def_readonly("requested", &Line::requested)
      .def_readonly("queued", &Line::queued)
      .def_readonly("amount", &Line::amount)
      .def_readonly("speed", &Line::speed)
      .def_readonly("progress", &Line::progress)
      .def_readonly("cost", &Line::cost)
      .def_readonly("building", &Line::building)
      .def_readonly("location", &Line::location)
      .def_readonly("repair", &Line::repair)
      .def_readonly("conversion", &Line::conversion)
      .def_readonly("allied", &Line::allied)
      .def_readonly("efficiency", &Line::efficiency)
      .def_readonly("inputs", &Line::inputs)
      .def_property_readonly("estimated_factory_ic",
                             &Line::estimated_factory_ic)
      .def_property_readonly(
          "ic_per_day", [](const Line &l) { return double(l.speed) / scale; })
      .def_property_readonly("average_ic", &Line::average_ic);
  py::class_<Trade>(m, "Trade")
      .def_readonly("id", &Trade::id)
      .def_readonly("start", &Trade::start)
      .def_readonly("required", &Trade::required)
      .def_readonly("lent", &Trade::lent)
      .def_readonly("receiver", &Trade::receiver)
      .def_readonly("buyer", &Trade::buyer)
      .def_readonly("resource", &Trade::resource)
      .def_readonly("delivered", &Trade::delivered)
      .def_readonly("efficiency", &Trade::efficiency)
      .def_readonly("convoy_efficiency", &Trade::convoy_efficiency);
  py::class_<Report>(m, "Report")
      .def_readonly("date", &Report::date)
      .def_readonly("days", &Report::days)
      .def_readonly("index", &Report::index)
      .def_readonly("output", &Report::output)
      .def_readonly("construction", &Report::construction);
  py::class_<License>(m, "License")
      .def_readonly("owner", &License::owner)
      .def_readonly("giver", &License::giver)
      .def_readonly("start", &License::start)
      .def_readonly("model", &License::model)
      .def_readonly("required", &License::required)
      .def_readonly("lent", &License::lent);
  py::class_<Purchase>(m, "Purchase")
      .def_readonly("buyer", &Purchase::buyer)
      .def_readonly("seller", &Purchase::seller)
      .def_readonly("id", &Purchase::id)
      .def_readonly("speed", &Purchase::speed)
      .def_readonly("days", &Purchase::days)
      .def_readonly("completed", &Purchase::completed)
      .def_readonly("cic", &Purchase::cic)
      .def_readonly("progress", &Purchase::progress)
      .def_readonly("collected", &Purchase::collected)
      .def_readonly("transfer", &Purchase::transfer);
  py::class_<Industry>(m, "Industry")
      .def_readonly("offsite", &Industry::offsite)
      .def_readonly("licenses", &Industry::licenses)
      .def_readonly("bank", &Industry::bank)
      .def_readonly("lines", &Industry::lines)
      .def_readonly("exports", &Industry::exports)
      .def_readonly("report", &Industry::report);
  py::class_<Stats>(m, "Stats")
      .def_readonly("civilian", &Stats::civilian)
      .def_readonly("military", &Stats::military)
      .def_readonly("dockyards", &Stats::dockyards)
      .def_readonly("healthy_civ", &Stats::healthy_civ)
      .def_readonly("healthy_mil", &Stats::healthy_mil)
      .def_readonly("healthy_dock", &Stats::healthy_dock)
      .def_readonly("trade_in", &Stats::trade_in)
      .def_readonly("trade_out", &Stats::trade_out)
      .def_readonly("civ_after_trade", &Stats::civ_after_trade)
      .def_readonly("active_civ", &Stats::active_civ)
      .def_readonly("active_mil", &Stats::active_mil)
      .def_readonly("active_dock", &Stats::active_dock)
      .def_readonly("civ_ic", &Stats::civ_ic)
      .def_readonly("mil_ic", &Stats::mil_ic)
      .def_readonly("naval_ic", &Stats::naval_ic)
      .def_readonly("repair_ic", &Stats::repair_ic)
      .def_readonly("divisions", &Stats::divisions)
      .def_readonly("soldiers", &Stats::soldiers)
      .def_readonly("required", &Stats::required)
      .def_readonly("tanks", &Stats::tanks)
      .def_readonly("wings", &Stats::wings)
      .def_readonly("planes", &Stats::planes)
      .def_readonly("air_crew", &Stats::air_crew)
      .def_readonly("ships", &Stats::ships)
      .def_readonly("submarines", &Stats::submarines)
      .def_readonly("sailors", &Stats::sailors)
      .def_readonly("convoys", &Stats::convoys)
      .def_readonly("ships_built", &Stats::ships_built)
      .def_readonly("convoys_built", &Stats::convoys_built)
      .def_readonly("ships_sunk", &Stats::ships_sunk)
      .def_readonly("ships_lost", &Stats::ships_lost)
      .def_readonly("convoys_lost", &Stats::convoys_lost)
      .def_readonly("war_casualties", &Stats::war_casualties)
      .def_readonly("unknown_casualties", &Stats::unknown_casualties)
      .def_readonly("est_civ_ic", &Stats::est_civ_ic)
      .def_readonly("est_mil_ic", &Stats::est_mil_ic)
      .def_readonly("est_naval_ic", &Stats::est_naval_ic)
      .def_readonly("observed_casualties", &Stats::observed_casualties)
      .def_readonly("observed_hulls", &Stats::observed_hulls)
      .def_readonly("observed_refits", &Stats::observed_refits)
      .def_readonly("logged_equipment", &Stats::logged_equipment)
      .def_readonly("observed_equipment", &Stats::observed_equipment)
      .def_readonly("offsite_civ", &Stats::offsite_civ)
      .def_readonly("offsite_mil", &Stats::offsite_mil)
      .def_readonly("offsite_dock", &Stats::offsite_dock)
      .def_readonly("license_in", &Stats::license_in)
      .def_readonly("license_out", &Stats::license_out)
      .def_readonly("market_in_ic", &Stats::market_in_ic)
      .def_readonly("market_out_ic", &Stats::market_out_ic)
      .def_readonly("cic_bank", &Stats::cic_bank)
      .def("as_dict", [](const Stats &s) {
        py::dict d;
        d["civilian"] = s.civilian;
        d["military"] = s.military;
        d["dockyards"] = s.dockyards;
        d["healthy_civ"] = s.healthy_civ;
        d["healthy_mil"] = s.healthy_mil;
        d["healthy_dock"] = s.healthy_dock;
        d["trade_in"] = s.trade_in;
        d["trade_out"] = s.trade_out;
        d["civ_after_trade"] = s.civ_after_trade;
        d["active_civ"] = s.active_civ;
        d["active_mil"] = s.active_mil;
        d["active_dock"] = s.active_dock;
        d["civ_ic"] = s.civ_ic;
        d["mil_ic"] = s.mil_ic;
        d["naval_ic"] = s.naval_ic;
        d["repair_ic"] = s.repair_ic;
        d["divisions"] = s.divisions;
        d["soldiers"] = s.soldiers;
        d["required"] = s.required;
        d["tanks"] = s.tanks;
        d["wings"] = s.wings;
        d["planes"] = s.planes;
        d["air_crew"] = s.air_crew;
        d["ships"] = s.ships;
        d["submarines"] = s.submarines;
        d["sailors"] = s.sailors;
        d["convoys"] = s.convoys;
        d["ships_built"] = s.ships_built;
        d["convoys_built"] = s.convoys_built;
        d["ships_sunk"] = s.ships_sunk;
        d["ships_lost"] = s.ships_lost;
        d["convoys_lost"] = s.convoys_lost;
        d["war_casualties"] = s.war_casualties;
        d["unknown_casualties"] = s.unknown_casualties;
        d["est_civ_ic"] = s.est_civ_ic;
        d["est_mil_ic"] = s.est_mil_ic;
        d["est_naval_ic"] = s.est_naval_ic;
        d["observed_casualties"] = s.observed_casualties;
        d["observed_hulls"] = s.observed_hulls;
        d["observed_refits"] = s.observed_refits;
        d["logged_equipment"] = s.logged_equipment;
        d["observed_equipment"] = s.observed_equipment;
        d["offsite_civ"] = s.offsite_civ;
        d["offsite_mil"] = s.offsite_mil;
        d["offsite_dock"] = s.offsite_dock;
        d["license_in"] = s.license_in;
        d["license_out"] = s.license_out;
        d["market_in_ic"] = s.market_in_ic;
        d["market_out_ic"] = s.market_out_ic;
        d["cic_bank"] = s.cic_bank;
        return d;
      });
  py::class_<Change>(m, "Change")
      .def_readonly("tag", &Change::tag)
      .def_readonly("group", &Change::group)
      .def_readonly("reason", &Change::reason)
      .def_readonly("date", &Change::date)
      .def_readonly("model", &Change::model)
      .def_readonly("amount", &Change::amount);
  py::class_<ShipChange>(m, "ShipChange")
      .def_readonly("tag", &ShipChange::tag)
      .def_readonly("ship", &ShipChange::ship)
      .def_readonly("old_model", &ShipChange::old_model)
      .def_readonly("model", &ShipChange::model);
}

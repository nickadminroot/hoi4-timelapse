#include "pipeline.hpp"
#include <pybind11/pybind11.h>
#include <pybind11/stl.h>
namespace py = pybind11;
using namespace hoi4;
void bind_losses(py::module_ &m) {
  py::class_<LossItem>(m, "LossItem")
      .def_readonly("model", &LossItem::model)
      .def_readonly("amount", &LossItem::amount);
  py::class_<EquipmentLoss>(m, "EquipmentLoss")
      .def_readonly("kind", &EquipmentLoss::kind)
      .def_readonly("reason", &EquipmentLoss::reason)
      .def_readonly("date", &EquipmentLoss::date)
      .def_readonly("items", &EquipmentLoss::items);
  py::class_<ManpowerLoss>(m, "ManpowerLoss")
      .def_readonly("reason", &ManpowerLoss::reason)
      .def_readonly("date", &ManpowerLoss::date)
      .def_readonly("mp_losses", &ManpowerLoss::mp_losses);
  py::class_<TemplateResult>(m, "TemplateResult")
      .def_readonly("division", &TemplateResult::division)
      .def_readonly("date", &TemplateResult::date)
      .def_readonly("win", &TemplateResult::win)
      .def_readonly("total", &TemplateResult::total);
  py::class_<BattleRef>(m, "BattleRef")
      .def_readonly("id", &BattleRef::id)
      .def_readonly("attacker", &BattleRef::attacker);
  py::class_<LossLog>(m, "LossLog")
      .def_readonly("tag", &LossLog::tag)
      .def_readonly("group", &LossLog::group)
      .def_readonly("equipment", &LossLog::equipment)
      .def_readonly("manpower", &LossLog::manpower)
      .def_readonly("templates", &LossLog::templates)
      .def_readonly("refs", &LossLog::refs);
  py::class_<BattleSide>(m, "BattleSide")
      .def_readonly("tags", &BattleSide::tags)
      .def_readonly("leader", &BattleSide::leader)
      .def_readonly("manpower_lost", &BattleSide::manpower_lost)
      .def_readonly("manpower_lost_air_factor",
                    &BattleSide::manpower_lost_air_factor)
      .def_readonly("lost", &BattleSide::lost)
      .def_readonly("recovered", &BattleSide::recovered);
  py::class_<BattleReport>(m, "BattleReport")
      .def_readonly("id", &BattleReport::id)
      .def_readonly("ref_count", &BattleReport::ref_count)
      .def_readonly("date", &BattleReport::date)
      .def_readonly("province", &BattleReport::province)
      .def_readonly("defensive_victory", &BattleReport::defensive_victory)
      .def_readonly("player_is_attacker", &BattleReport::player_is_attacker)
      .def_readonly("snow", &BattleReport::snow)
      .def_readonly("attacker", &BattleReport::attacker)
      .def_readonly("defender", &BattleReport::defender);
  py::class_<SupplyLosses>(m, "SupplyLosses")
      .def_readonly("tag", &SupplyLosses::tag)
      .def_readonly("daily_losses_index", &SupplyLosses::daily_losses_index)
      .def_readonly("last_lost_train_province",
                    &SupplyLosses::last_lost_train_province)
      .def_readonly("railways", &SupplyLosses::railways)
      .def_readonly("trains", &SupplyLosses::trains)
      .def_readonly("trucks_attrition", &SupplyLosses::trucks_attrition)
      .def_readonly("trucks_killed", &SupplyLosses::trucks_killed);
  py::class_<Losses>(m, "Losses")
      .def_readonly("logs", &Losses::logs)
      .def_readonly("battles", &Losses::battles)
      .def_readonly("supply", &Losses::supply);
}

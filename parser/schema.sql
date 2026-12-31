PRAGMA user_version = 10;
-- Occupied lobby seats per country. No names. A seat may outlast a connection.
CREATE TABLE player_seats(frame INTEGER,tag TEXT,seats INTEGER,PRIMARY KEY(frame,tag)) WITHOUT ROWID;
-- Preserve zero counts for occupied seats to detect the first orders after a handover.
CREATE TABLE army_orders(frame INTEGER,tag TEXT,groups INTEGER,orders INTEGER,PRIMARY KEY(frame,tag)) WITHOUT ROWID;
-- Anonymous numbers in first-seen order within this recording only.
CREATE TABLE player_assignments(frame INTEGER, tag TEXT, alias INTEGER);
CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;
CREATE TABLE frames(frame INTEGER PRIMARY KEY, source TEXT, sha256 TEXT, bytes INTEGER, game_id TEXT, player TEXT,
 version TEXT, save_version INTEGER, checksum TEXT, hours INTEGER, date TEXT, delta_hours INTEGER, run INTEGER);
-- First observation of each resolved raid in its run. hours is the exact
-- end_date. A state-only target has province 0. Unknown tags are empty.
CREATE TABLE raids(frame INTEGER, id INTEGER, hours INTEGER, attacker TEXT, victim TEXT,
 province INTEGER, state INTEGER, type TEXT, result TEXT, source_province INTEGER,
 source_tag TEXT, source_type TEXT, PRIMARY KEY(frame,hours,attacker,id)) WITHOUT ROWID;
CREATE TABLE provinces(province INTEGER PRIMARY KEY, state INTEGER, rgb INTEGER, continent INTEGER, landmass INTEGER,
 land INTEGER, impassable INTEGER, x REAL, y REAL);
CREATE TABLE airports(state INTEGER PRIMARY KEY, province INTEGER, x REAL, y REAL);
CREATE TABLE colors(tag TEXT PRIMARY KEY, rgb INTEGER) WITHOUT ROWID;
CREATE TABLE borders(border INTEGER PRIMARY KEY, a INTEGER, b INTEGER, length_px INTEGER);
CREATE TABLE segments(border INTEGER, seq INTEGER, x INTEGER, y INTEGER, dx INTEGER, dy INTEGER,
 PRIMARY KEY(border,seq)) WITHOUT ROWID;
CREATE TABLE states(frame INTEGER, state INTEGER, owner TEXT, controller TEXT, PRIMARY KEY(frame,state)) WITHOUT ROWID;
-- Actual province controllers only where they differ from states.controller.
-- HOI4bin uses the state owner as its default, so these can include the owner.
CREATE TABLE overrides(frame INTEGER, province INTEGER, controller TEXT, PRIMARY KEY(frame,province)) WITHOUT ROWID;
CREATE TABLE factions(frame INTEGER, faction INTEGER, name TEXT, icon TEXT, rgb INTEGER, PRIMARY KEY(frame,faction)) WITHOUT ROWID;
CREATE TABLE faction_leaders(frame INTEGER, faction INTEGER, tag TEXT, PRIMARY KEY(frame,faction)) WITHOUT ROWID;
CREATE TABLE countries(frame INTEGER, tag TEXT, original TEXT, cosmetic TEXT, capital INTEGER, faction INTEGER,
 side TEXT, fighting INTEGER, rgb INTEGER, PRIMARY KEY(frame,tag)) WITHOUT ROWID;
-- Cumulative IC (given/received), delivered model quantities and mod counters.
-- Keep both mirrors for verification. All readings use 1/100000 units.
CREATE TABLE lend_lease(frame INTEGER, field TEXT, tag TEXT, partner TEXT, agreement INTEGER,
 since INTEGER, model INTEGER, value_raw INTEGER);
CREATE INDEX lend_lease_frame ON lend_lease(frame);
CREATE TABLE wars(frame INTEGER, a TEXT, b TEXT, start_hours INTEGER, casualties_a INTEGER, casualties_b INTEGER, a_started INTEGER, unknown_a INTEGER, unknown_b INTEGER);
CREATE TABLE bases(frame INTEGER, base INTEGER, state INTEGER, carrier INTEGER, carrier_province INTEGER, capacity INTEGER,
 PRIMARY KEY(frame,base)) WITHOUT ROWID;
CREATE TABLE designs(revision INTEGER PRIMARY KEY, model INTEGER, parent INTEGER, type TEXT, name TEXT, creator TEXT, category TEXT);
CREATE TABLE modules(revision INTEGER, slot TEXT, module TEXT);
CREATE TABLE models(frame INTEGER, model INTEGER, revision INTEGER, PRIMARY KEY(frame,model)) WITHOUT ROWID;
CREATE TABLE templates(revision INTEGER PRIMARY KEY, template INTEGER, name TEXT, country TEXT, name_group TEXT);
CREATE TABLE battalions(revision INTEGER, kind TEXT, type TEXT);
CREATE TABLE division_templates(frame INTEGER, template INTEGER, revision INTEGER, PRIMARY KEY(frame,template)) WITHOUT ROWID;
CREATE TABLE pockets(frame INTEGER, pocket INTEGER, front INTEGER, kind TEXT, side TEXT,
 area_km2 REAL, gap_km REAL, joined INTEGER, PRIMARY KEY(frame,pocket)) WITHOUT ROWID;
CREATE TABLE pocket_edges(frame INTEGER, pocket INTEGER, border INTEGER, PRIMARY KEY(frame,pocket,border)) WITHOUT ROWID;
CREATE TABLE fronts(frame INTEGER, front INTEGER, a TEXT, b TEXT, length_px INTEGER, PRIMARY KEY(frame,front)) WITHOUT ROWID;
CREATE TABLE front_edges(frame INTEGER, front INTEGER, border INTEGER, province_a INTEGER, province_b INTEGER,
 PRIMARY KEY(frame,front,border)) WITHOUT ROWID;
-- Map campaign-local division keys back to the typed IDs in the saves.
CREATE TABLE division_ids(unit INTEGER PRIMARY KEY, id_type INTEGER, raw_id INTEGER, UNIQUE(id_type,raw_id));
CREATE TABLE units(frame INTEGER, kind TEXT, unit INTEGER, tag TEXT, logical TEXT, name TEXT, province INTEGER, template INTEGER,
 people INTEGER, required INTEGER, strength REAL, organisation REAL, experience REAL, fuel REAL, pool INTEGER, base INTEGER,
 capacity INTEGER, transferring_to INTEGER, deployment INTEGER, role TEXT, side TEXT, front INTEGER, reason TEXT,
 x REAL, y REAL, nearest_x REAL, nearest_y REAL, distance_px REAL, combat_tag TEXT, name_type INTEGER, name_order INTEGER, PRIMARY KEY(frame,kind,unit)) WITHOUT ROWID;
CREATE TABLE personnel(frame INTEGER, division INTEGER, source_tag TEXT, actual INTEGER, required INTEGER,
 PRIMARY KEY(frame,division,source_tag)) WITHOUT ROWID;
CREATE TABLE stock(frame INTEGER, kind TEXT, unit INTEGER, seq INTEGER, model INTEGER, amount_raw INTEGER,
 PRIMARY KEY(frame,kind,unit,seq)) WITHOUT ROWID;
CREATE TABLE front_totals(frame INTEGER, front INTEGER, side TEXT, divisions INTEGER, people INTEGER, required INTEGER,
 tanks REAL, wings INTEGER, planes REAL, PRIMARY KEY(frame,front,side)) WITHOUT ROWID;

-- Look up changes in control without duplicating a color bitmap for every frame.
CREATE VIEW control AS
 WITH territory AS (
 SELECT s.frame,p.province,s.state,s.owner,coalesce(o.controller,s.controller) AS controller
 FROM states s JOIN provinces p USING(state) LEFT JOIN overrides o ON o.frame=s.frame AND o.province=p.province)
 SELECT t.*, c.faction, c.side, c.fighting, c.rgb FROM territory t JOIN countries c ON c.frame=t.frame AND c.tag=t.controller;
CREATE VIEW divisions AS
 SELECT u.*, t.name AS template_name, t.name_group, t.revision AS template_revision
 FROM units u LEFT JOIN division_templates dt USING(frame,template) LEFT JOIN templates t ON t.revision=dt.revision
 WHERE u.kind='D';
CREATE VIEW air_wings AS
 SELECT u.*, b.state AS base_state, b.carrier, coalesce((SELECT sum(s.amount_raw) FROM stock s
 WHERE s.frame=u.frame AND s.kind=u.kind AND s.unit=u.unit),0)/100000.0 AS planes
 FROM units u LEFT JOIN bases b USING(frame,base) WHERE u.kind='W';
CREATE VIEW lines AS
 SELECT e.*, s.seq, s.x, s.y, s.dx, s.dy FROM front_edges e JOIN segments s USING(border);
CREATE VIEW equipment AS
 SELECT s.frame,s.kind,s.unit,u.tag,u.combat_tag,u.front,u.side,u.role,s.model,d.name,d.type,d.category,d.creator,d.parent,d.revision,
 s.amount_raw/100000.0 AS amount FROM stock s JOIN units u USING(frame,kind,unit)
 JOIN models m USING(frame,model) JOIN designs d USING(revision);
CREATE VIEW front_equipment AS
 SELECT frame,front,side,kind,role,category,type,model,name,creator,sum(amount) AS amount
 FROM equipment WHERE front IS NOT NULL GROUP BY frame,front,side,kind,role,category,type,model,name,creator;
CREATE VIEW timeline AS
 SELECT t.frame,f.date,t.front,r.length_px,t.side,CASE t.side WHEN r.a THEN r.b ELSE r.a END AS enemy,
 t.divisions,t.people,t.required,t.tanks,t.wings,t.planes
 FROM front_totals t JOIN frames f USING(frame) JOIN fronts r USING(frame,front);
CREATE INDEX provinces_state ON provinces(state);
CREATE INDEX units_front ON units(frame,front,side);
CREATE INDEX modules_design ON modules(revision);
CREATE INDEX template_composition ON battalions(revision);

-- Scope is country or side. A side is a faction ID prefixed by F: or a lone country tag.
CREATE TABLE metrics(frame INTEGER, scope TEXT, code TEXT,
 civilian NUMERIC, military NUMERIC, dockyards NUMERIC, healthy_civ NUMERIC,
 healthy_mil NUMERIC, healthy_dock NUMERIC, trade_in NUMERIC, trade_out NUMERIC,
 civ_after_trade NUMERIC, active_civ NUMERIC, active_mil NUMERIC, active_dock NUMERIC,
 civ_ic NUMERIC, mil_ic NUMERIC, naval_ic NUMERIC, repair_ic NUMERIC,
 divisions NUMERIC, soldiers NUMERIC, required NUMERIC, tanks NUMERIC,
 wings NUMERIC, planes NUMERIC, air_crew NUMERIC, ships NUMERIC,
 submarines NUMERIC, sailors NUMERIC, convoys NUMERIC, ships_built NUMERIC,
 convoys_built NUMERIC, ships_sunk NUMERIC, ships_lost NUMERIC, convoys_lost NUMERIC,
 war_casualties NUMERIC, unknown_casualties NUMERIC, est_civ_ic NUMERIC, est_mil_ic NUMERIC,
 est_naval_ic NUMERIC, observed_casualties NUMERIC, observed_hulls NUMERIC, observed_refits NUMERIC,
 logged_equipment NUMERIC, observed_equipment NUMERIC,
 offsite_civ NUMERIC, offsite_mil NUMERIC, offsite_dock NUMERIC, license_in NUMERIC, license_out NUMERIC, market_in_ic NUMERIC, market_out_ic NUMERIC, cic_bank NUMERIC,
 PRIMARY KEY(frame,scope,code)) WITHOUT ROWID;
CREATE VIEW country_stats AS SELECT m.*,date,run,delta_hours,code AS tag,c.faction,c.side,c.fighting
 FROM metrics m JOIN frames USING(frame) JOIN countries c USING(frame) WHERE scope='country' AND c.tag=code;
CREATE VIEW side_stats AS SELECT m.*,date,run,delta_hours,f.name AS faction_name
 FROM metrics m JOIN frames USING(frame) LEFT JOIN factions f ON f.frame=m.frame AND code='F:'||f.faction WHERE scope='side';
-- Inputs for the country's factory capacity before spending. Keep the
-- original levels and controller totals independent of campaign balance.
CREATE TABLE industry_access(frame INTEGER,state INTEGER,core INTEGER,owner_core INTEGER,occupied TEXT,
 compliance REAL,law TEXT,PRIMARY KEY(frame,state)) WITHOUT ROWID;
CREATE TABLE industry_effects(frame INTEGER,state INTEGER,seq INTEGER,modifier TEXT,
 PRIMARY KEY(frame,state,seq)) WITHOUT ROWID;
CREATE TABLE industry_variables(frame INTEGER,tag TEXT,state INTEGER,name TEXT,value REAL,
 PRIMARY KEY(frame,tag,state,name)) WITHOUT ROWID;
CREATE TABLE industry_decisions(frame INTEGER,tag TEXT,seq INTEGER,decision TEXT,
 PRIMARY KEY(frame,tag,seq)) WITHOUT ROWID;
CREATE TABLE industry_accounts(frame INTEGER,tag TEXT,overlord TEXT,report_date INTEGER,slot INTEGER,
 days INTEGER,factory_days INTEGER,legitimacy REAL,PRIMARY KEY(frame,tag)) WITHOUT ROWID;
CREATE TABLE industry_buildings(frame INTEGER,state INTEGER,building TEXT,level INTEGER,healthy INTEGER,partial REAL,
 PRIMARY KEY(frame,state,building)) WITHOUT ROWID;
CREATE TABLE trade(frame INTEGER,seller TEXT,buyer TEXT,receiver TEXT,contract INTEGER,resource TEXT,start_hours INTEGER,
 delivered REAL,required_cic INTEGER,lent_cic INTEGER,efficiency REAL,convoy_efficiency REAL);
CREATE INDEX trade_frame ON trade(frame,seller);
CREATE TABLE production(frame INTEGER,tag TEXT,kind TEXT,line INTEGER,priority INTEGER,model INTEGER,manufacturer INTEGER,
 active INTEGER,requested INTEGER,queued INTEGER,remaining INTEGER,speed REAL,progress REAL,cost REAL,building TEXT,location INTEGER,
 repair INTEGER,conversion INTEGER,allied INTEGER,PRIMARY KEY(frame,tag,kind,line)) WITHOUT ROWID;
CREATE VIEW output_rates AS SELECT p.*,p.speed/nullif(p.active,0) AS ic_per_factory,p.speed/nullif(p.cost,0) AS units_per_day,
 d.type,d.name,d.category,d.creator FROM production p LEFT JOIN models m USING(frame,model) LEFT JOIN designs d USING(revision);
CREATE TABLE factory_slots(frame INTEGER,tag TEXT,line INTEGER,slot INTEGER,efficiency_raw INTEGER,
 PRIMARY KEY(frame,tag,line,slot)) WITHOUT ROWID;
CREATE VIEW military_factories AS SELECT s.*,s.efficiency_raw/32768.0 AS efficiency_percent, p.speed AS line_ic,
 p.speed/p.active AS average_ic,
 CASE WHEN p.active=count(*) OVER slots THEN p.speed*s.efficiency_raw/nullif(sum(s.efficiency_raw) OVER slots,0) END AS estimated_factory_ic
 FROM factory_slots s JOIN production p USING(frame,tag,line) WHERE p.kind='M' WINDOW slots AS (PARTITION BY s.frame,s.tag,s.line);
CREATE TABLE line_resources(frame INTEGER,tag TEXT,kind TEXT,line INTEGER,resource TEXT,amount REAL,need REAL);
-- Railway guns (M) and ship refits (N). Line is the one-based queue position
-- within this frame, tag and kind, independent of production line IDs.
CREATE TABLE extra_line_resources(frame INTEGER,tag TEXT,kind TEXT,line INTEGER,active INTEGER,
 resource TEXT,amount REAL,need REAL,PRIMARY KEY(frame,tag,kind,line,resource)) WITHOUT ROWID;
CREATE TABLE reports(frame INTEGER,tag TEXT,report_hours INTEGER,days INTEGER,report_index INTEGER,kind TEXT,category TEXT,total REAL,
 PRIMARY KEY(frame,tag,kind,category)) WITHOUT ROWID;
CREATE TABLE ships(frame INTEGER,ship INTEGER,tag TEXT,model INTEGER,definition TEXT,fleet INTEGER,force_type INTEGER,task_force INTEGER,
 province INTEGER,name TEXT,name_type INTEGER,name_order INTEGER,manpower INTEGER,max_manpower INTEGER,strength REAL,organisation REAL,
 experience REAL,critical_damage INTEGER,sunk_convoys INTEGER,exile_tag TEXT,PRIMARY KEY(frame,ship)) WITHOUT ROWID;
CREATE TABLE task_forces(frame INTEGER,force_type INTEGER,task_force INTEGER,tag TEXT,logical TEXT,fleet INTEGER,fleet_name TEXT,name TEXT,
 province INTEGER,home_base INTEGER,mission INTEGER,activity TEXT,repair_target INTEGER,fuel REAL,requested REAL,
 PRIMARY KEY(frame,force_type,task_force)) WITHOUT ROWID;
CREATE TABLE ship_changes(frame INTEGER,tag TEXT,ship INTEGER,old_model INTEGER,model INTEGER,PRIMARY KEY(frame,ship)) WITHOUT ROWID;
CREATE TABLE naval_combats(frame INTEGER, battle INTEGER, province INTEGER, duration INTEGER,
 PRIMARY KEY(frame,battle)) WITHOUT ROWID;
CREATE TABLE naval_members(frame INTEGER, battle INTEGER, attacker INTEGER, member INTEGER, ship INTEGER,
 tag TEXT, definition TEXT, name TEXT, state INTEGER, hours_to_arrive INTEGER, sunk_by TEXT);
CREATE INDEX naval_members_frame ON naval_members(frame,battle);
CREATE TABLE sunk_ships(frame INTEGER,tag TEXT,model INTEGER,name TEXT,definition TEXT,hours INTEGER,province INTEGER,battle INTEGER,
 killer_tag TEXT,killer_name TEXT,killer_definition TEXT);
CREATE TABLE sunk_convoys(frame INTEGER,owner TEXT,killer TEXT,month INTEGER,convoys INTEGER);
CREATE TABLE equipment_log(frame INTEGER,tag TEXT,army_group INTEGER,kind TEXT,reason INTEGER,hours INTEGER,model INTEGER,amount_raw INTEGER);
CREATE INDEX equipment_log_frame ON equipment_log(frame,tag);
CREATE TABLE loss_changes(frame INTEGER,tag TEXT,army_group INTEGER,reason INTEGER,hours INTEGER,model INTEGER,amount_raw INTEGER);
CREATE VIEW equipment_losses AS SELECT e.*,e.amount_raw/100000.0 AS amount,c.side,d.category,d.type,d.name,d.creator
 FROM loss_changes e JOIN countries c USING(frame,tag) LEFT JOIN models m USING(frame,model) LEFT JOIN designs d USING(revision);
CREATE TABLE manpower_log(frame INTEGER,tag TEXT,army_group INTEGER,reason INTEGER,hours INTEGER,mp0 INTEGER,mp1 INTEGER,mp2 INTEGER);
-- Active land combat. Totals since the start of this battle, not daily deltas.
-- The damage columns are received points. People may only cover units already withdrawn.
CREATE TABLE land_combat(frame INTEGER,battle INTEGER,province INTEGER,duration INTEGER,attacker INTEGER,
 tags TEXT,people INTEGER,ground_org REAL,ground_str REAL,air_org REAL,air_str REAL,
 PRIMARY KEY(frame,battle,attacker)) WITHOUT ROWID;
CREATE TABLE land_participants(frame INTEGER,battle INTEGER,attacker INTEGER,id_type INTEGER,raw_id INTEGER);
CREATE INDEX land_participants_frame ON land_participants(frame,battle,attacker);
CREATE TABLE battles(frame INTEGER,battle INTEGER,hours INTEGER,province INTEGER,defensive_victory INTEGER,player_is_attacker INTEGER,
 snow INTEGER,overrun INTEGER,PRIMARY KEY(frame,battle)) WITHOUT ROWID;
CREATE TABLE battle_sides(frame INTEGER,battle INTEGER,attacker INTEGER,leader INTEGER,people_lost INTEGER,air_factor REAL);
CREATE TABLE battle_countries(frame INTEGER,battle INTEGER,attacker INTEGER,tag TEXT);
CREATE TABLE battle_equipment(frame INTEGER,battle INTEGER,attacker INTEGER,recovered INTEGER,model INTEGER,amount_raw INTEGER);
CREATE TABLE supply_log(frame INTEGER,tag TEXT,resource TEXT,last_index INTEGER,slot INTEGER,amount_raw INTEGER,last_train_province INTEGER);
CREATE TABLE licenses(frame INTEGER,buyer TEXT,seller TEXT,model INTEGER,start_hours INTEGER,required_cic INTEGER,lent_cic INTEGER);
CREATE TABLE market(frame INTEGER,contract INTEGER,buyer TEXT,seller TEXT,speed INTEGER,cic REAL,days INTEGER,completed INTEGER,
 progress REAL,transfer REAL,collected REAL,PRIMARY KEY(frame,contract)) WITHOUT ROWID;

-- 1.20 national snapshots. Join to countries USING(frame,tag). Only territory
-- owners/controllers, countries with forces or at war, exiles and player.
-- stability, war_support: base fractions before modifiers. PP, XP and command
-- power are in points. Party popularity below uses percentage points (0..100).
-- *_hours are game clock timestamps like frames.hours. Election frequency is
-- in months. Party keys, focus, law, idea and tech names are localization IDs.
-- manpower = sum of manpower_pool.available in controlled states + national
-- manpower.current (absent = 0). This is a reconstruction in persons. The
-- separate exile pool and personnel already in units are NOT added. A missing
-- state pool makes the total NULL. Fuel is in game units. The 24h columns sum
-- hourly history records 0..23. They do not include every stock adjustment.
-- focus_progress is saved days (may include banked time with no active focus).
-- focus_cost is script points, normally 7 days/point. NULL if unavailable or
-- ambiguous. No progress ratio for continuous focuses. Script categories and
-- costs reflect the installed data and selected mods, not a saved ruleset.
CREATE TABLE nations(
 frame INTEGER, tag TEXT, major INTEGER, capitulated INTEGER, capitulated_hours INTEGER, exile_host TEXT, autonomy TEXT,
 ruling_party TEXT, ideology TEXT, political_power REAL, stability REAL, war_support REAL,
 elections_allowed INTEGER, last_election_hours INTEGER, election_frequency INTEGER,
 command_power REAL, army_experience REAL, navy_experience REAL, air_experience REAL,
 manpower INTEGER, manpower_states INTEGER, manpower_current INTEGER, exile_manpower INTEGER, max_exile_manpower INTEGER,
 fuel REAL, max_fuel REAL, fuel_gain_24h REAL, fuel_consumed_24h REAL,
 economy_law TEXT, trade_law TEXT, conscription_law TEXT,
 focus_tree TEXT, current_focus TEXT, focus_progress REAL, focus_cost REAL, focus_paused INTEGER, continuous_focus INTEGER,
 completed_focus_count INTEGER, research_slots INTEGER, technology_count INTEGER,
 idea_revision INTEGER, focus_revision INTEGER, tech_revision INTEGER, modifier_revision INTEGER, advisor_revision INTEGER,
 PRIMARY KEY(frame,tag)) WITHOUT ROWID;
CREATE INDEX nations_timeline ON nations(tag,frame);
-- Signed save values, units of 1/100000. production.equipments is the store,
-- excluding units, the separate convoy fleet (metrics.convoys) and the market.
-- Negative values occur in real saves. whole_units truncates positive amounts
-- and clips negative amounts to zero for inventory display.
-- Missing model row within an active nation's snapshot means zero of both.
CREATE TABLE stockpiles(frame INTEGER, tag TEXT, model INTEGER, amount_raw INTEGER, market_raw INTEGER,
 PRIMARY KEY(frame,tag,model)) WITHOUT ROWID;
-- Equipment already issued to divisions in the training queue, by model.
-- Same 1/100000 units as stockpiles. Excludes reserves and fielded units.
CREATE TABLE deployment_stock(frame INTEGER, tag TEXT, model INTEGER, amount_raw INTEGER,
 PRIMARY KEY(frame,tag,model)) WITHOUT ROWID;
CREATE VIEW stockpile_equipment AS
 SELECT s.*,s.amount_raw/100000.0 AS amount,s.market_raw/100000.0 AS market_amount,
 max(0,s.amount_raw/100000) AS whole_units,d.type,d.category,d.name,d.creator,d.parent,m.revision
 FROM stockpiles s LEFT JOIN models m USING(frame,model) LEFT JOIN designs d USING(revision);
-- Current resource flows, NOT stockpiles. All-zero rows omitted. to_export
-- is supply reserved for export, exported is actual exports. subject_transfer
-- is signed. Use the game's available value (to_use[0]) after trade, not
-- produced + imported - exported. The next two maps give demand, including
-- unmet demand. balance = available - projects - production. The energy input
-- (vanilla coal) is already in production. energy_amount/energy_need are the
-- supplied/missing quantities of that resource, NOT electrical output.
-- Coal demand in production can be rounded up. For an energy shortage use
-- energy_need, which can differ from max(0, -balance) by less than one coal.
-- Oil availability is a flow for fuel production, not additional fuel stock.
CREATE TABLE national_resources(frame INTEGER, tag TEXT, resource TEXT,
 produced REAL, imported REAL, exported REAL, to_export REAL, base_export REAL, subject_transfer REAL,
 available REAL, projects REAL, production REAL, balance REAL, energy_amount REAL, energy_need REAL,
 PRIMARY KEY(frame,tag,resource)) WITHOUT ROWID;
-- First serialized candidate in each politics.parties.*.country_leader list.
-- nations.ideology is the sub-ideology of that entry for ruling_party. Custom
-- party names can be empty. Character names can be literal text or loc keys.
CREATE TABLE party_profiles(profile INTEGER PRIMARY KEY, name TEXT, long_name TEXT,
 ideology TEXT, leader INTEGER, leader_token TEXT, leader_name TEXT);
CREATE TABLE party_popularity(frame INTEGER, tag TEXT, party TEXT, popularity REAL, profile INTEGER,
 PRIMARY KEY(frame,tag,party)) WITHOUT ROWID;
CREATE VIEW parties AS
 SELECT p.frame,p.tag,p.party,p.popularity,d.name,d.long_name,d.ideology,d.leader,d.leader_token,d.leader_name
 FROM party_popularity p JOIN party_profiles d USING(profile);
CREATE TABLE advisor_sets(revision INTEGER, seq INTEGER, slot TEXT, character INTEGER, token TEXT, name TEXT,
 PRIMARY KEY(revision,seq)) WITHOUT ROWID;
CREATE VIEW advisors AS
 SELECT n.frame,n.tag,s.seq,s.slot,s.character,s.token,s.name FROM nations n JOIN advisor_sets s ON s.revision=n.advisor_revision;
-- Full lists use revisions, including across gaps, tree changes and rewinds.
-- seq follows serialization order. Only timed ideas have days remaining.
CREATE TABLE idea_sets(revision INTEGER, seq INTEGER, idea TEXT, category TEXT, PRIMARY KEY(revision,seq)) WITHOUT ROWID;
CREATE TABLE timed_ideas(frame INTEGER, tag TEXT, idea TEXT, days INTEGER, PRIMARY KEY(frame,tag,idea)) WITHOUT ROWID;
CREATE VIEW ideas AS
 SELECT n.frame,n.tag,s.seq,s.idea,s.category,t.days FROM nations n JOIN idea_sets s ON s.revision=n.idea_revision
 LEFT JOIN timed_ideas t ON t.frame=n.frame AND t.tag=n.tag AND t.idea=s.idea;
-- Dynamic national modifiers include additional national spirits and can
-- also include hidden effects. target is an optional tag, enabled is saved.
CREATE TABLE modifier_sets(revision INTEGER, seq INTEGER, modifier TEXT, target TEXT, enabled INTEGER,
 PRIMARY KEY(revision,seq)) WITHOUT ROWID;
CREATE VIEW dynamic_modifiers AS
 SELECT n.frame,n.tag,s.seq,s.modifier,s.target,s.enabled FROM nations n JOIN modifier_sets s ON s.revision=n.modifier_revision;
CREATE TABLE focus_sets(revision INTEGER, seq INTEGER, focus TEXT, PRIMARY KEY(revision,seq)) WITHOUT ROWID;
CREATE VIEW completed_focuses AS
 SELECT n.frame,n.tag,s.seq,s.focus FROM nations n JOIN focus_sets s ON s.revision=n.focus_revision;
-- Includes starting techs and grants. hours is the saved technology.date,
-- not necessarily when research was performed. No implied chronological order.
CREATE TABLE tech_sets(revision INTEGER, technology TEXT, level INTEGER, hours INTEGER,
 PRIMARY KEY(revision,technology)) WITHOUT ROWID;
CREATE VIEW technologies AS
 SELECT n.frame,n.tag,s.technology,s.level,s.hours FROM nations n JOIN tech_sets s ON s.revision=n.tech_revision;
-- Slot is 1-based, NULL technology = idle. research_points are accumulated
-- points, never a percentage. Nominal base cost in points is research_cost *
-- BASE_TECH_COST (110 in vanilla 1.20). Slot factor, boosts, ahead penalties
-- and mods affect timing. Avoid presenting this as an exact remaining time.
CREATE TABLE research(frame INTEGER, tag TEXT, slot INTEGER, technology TEXT, research_points REAL,
 research_cost REAL, points_factor REAL, bonus REAL, ahead_reduction REAL, design_team TEXT,
 PRIMARY KEY(frame,tag,slot)) WITHOUT ROWID;
-- Only projects currently assigned to a facility. Raw prototype_state values.
CREATE TABLE special_projects(frame INTEGER, tag TEXT, project TEXT, building TEXT, province INTEGER,
 project_progress INTEGER, iterations INTEGER, PRIMARY KEY(frame,tag,project)) WITHOUT ROWID;

-- strategic_air/<tag>/history. Positive changes since the preceding frame
-- of the same run. The first frame is a baseline. A gap is unknown, not zero.
-- side='own' counts losses of tag, side='enemy' counts losses credited to tag.
-- Never add both sides. No attribution to a particular opposing country.
CREATE TABLE air_losses(
 frame INTEGER, tag TEXT, region INTEGER, side TEXT, aircraft TEXT,
 total INTEGER, air_combat INTEGER, aa INTEGER, accident INTEGER,
 bombed INTEGER, armored_train INTEGER, kamikaze INTEGER,
 PRIMARY KEY(frame,tag,region,side,aircraft)) WITHOUT ROWID;
CREATE INDEX air_losses_tag ON air_losses(tag,side,frame);
CREATE INDEX air_losses_region ON air_losses(region,side,frame);
-- Short per-wing combat_history at each save, including overlapping hours.
-- Owner's receiver events (4 air combat, 5 AA, 10 armored train). Use only
-- for assigning air_losses to wing roles, never as additional casualties.
CREATE TABLE air_receipts(frame INTEGER, tag TEXT, region INTEGER, hours INTEGER,
 unit INTEGER, reason INTEGER, amount INTEGER);
CREATE INDEX air_receipts_frame ON air_receipts(frame);
-- Enemy receiver type 4 in tag's combat_history. The wing belongs to victim.
-- Keep repeated entries and overlapping snapshots for matching to air_losses.
CREATE TABLE air_victories(frame INTEGER, tag TEXT, victim TEXT, region INTEGER,
 hours INTEGER, unit INTEGER, amount INTEGER);
CREATE INDEX air_victories_frame ON air_victories(frame);
-- Positive division hits in the attacker's short sortie history for this
-- interval. Raw fixed point, 1e5. This overlaps the signed air_damage row.
CREATE TABLE air_strikes(frame INTEGER, tag TEXT, region INTEGER, amount_raw INTEGER,
 PRIMARY KEY(frame,tag,region)) WITHOUT ROWID;
-- Game graph units (AIRVIEW_DETAILS_CHANNEL_*). Buildings, divisions and
-- ships are bombing statistics, not counts of buildings/units destroyed.
-- Logistics losses may overlap with the independent supply log.
CREATE TABLE air_damage(
 frame INTEGER, tag TEXT, region INTEGER, side TEXT,
 buildings REAL, divisions REAL, ships REAL, trains REAL, trucks REAL, railway_guns REAL,
 PRIMARY KEY(frame,tag,region,side)) WITHOUT ROWID;
CREATE INDEX air_damage_tag ON air_damage(tag,side,frame);
-- Each source is a lower bound on positive damage. A short combat history
-- may be incomplete, and negative game modifiers can conceal real strikes
-- inside the signed net. Take the larger observation, never their sum.
CREATE VIEW air_impact AS
 SELECT d.frame,d.tag,d.region,d.side,d.buildings,
        max(0,d.divisions,coalesce(s.amount_raw / 100000.0,0)) AS divisions,
        d.ships,d.trains,d.trucks,d.railway_guns
 FROM air_damage d LEFT JOIN air_strikes s ON d.side='enemy'
  AND d.frame=s.frame AND d.tag=s.tag AND d.region=s.region
 UNION ALL
 SELECT s.frame,s.tag,s.region,'enemy',0,s.amount_raw / 100000.0,0,0,0,0
 FROM air_strikes s WHERE NOT EXISTS (
   SELECT 1 FROM air_damage d WHERE d.frame=s.frame AND d.tag=s.tag
     AND d.region=s.region AND d.side='enemy');
-- Current wing state, join air_wings USING(frame,tag,unit). mission is the
-- original type bitmask, executing a token name. No sortie counts. Region
-- refers to the current mission, not necessarily the site of an accident.
-- accident_delta tracks a continuing wing only. NULL on a new/reset counter.
-- Wing counters and regional accidents overlap. Do not add them together.
CREATE TABLE air_missions(
 frame INTEGER, tag TEXT, unit INTEGER, region INTEGER, mission INTEGER,
 active INTEGER, executing TEXT, effective_planes INTEGER, effectiveness REAL,
 superiority REAL, accidents INTEGER, accident_delta INTEGER,
 PRIMARY KEY(frame,tag,unit)) WITHOUT ROWID;
CREATE TABLE air_gaps(frame INTEGER, tag TEXT, region INTEGER, reason TEXT);

-- Index the per-snapshot queries used for interactive seeking.
CREATE INDEX loss_changes_frame ON loss_changes(frame,tag);
CREATE INDEX line_resources_frame ON line_resources(frame,tag);
CREATE INDEX battle_sides_frame ON battle_sides(frame,battle);
CREATE INDEX battle_countries_frame ON battle_countries(frame,battle);
CREATE INDEX battle_equipment_frame ON battle_equipment(frame,battle);
CREATE INDEX sunk_ships_frame ON sunk_ships(frame,tag);
CREATE INDEX sunk_convoys_frame ON sunk_convoys(frame,owner);
CREATE INDEX supply_log_frame ON supply_log(frame,tag);
CREATE INDEX licenses_frame ON licenses(frame,buyer);

PRAGMA user_version = 2;
CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID;
CREATE TABLE frames(frame INTEGER PRIMARY KEY, source TEXT, sha256 TEXT, bytes INTEGER, game_id TEXT, player TEXT,
 version TEXT, save_version INTEGER, checksum TEXT, hours INTEGER, date TEXT, delta_hours INTEGER, run INTEGER);
CREATE TABLE provinces(province INTEGER PRIMARY KEY, state INTEGER, rgb INTEGER, continent INTEGER, landmass INTEGER,
 land INTEGER, impassable INTEGER, x REAL, y REAL);
CREATE TABLE airports(state INTEGER PRIMARY KEY, province INTEGER, x REAL, y REAL);
CREATE TABLE colors(tag TEXT PRIMARY KEY, rgb INTEGER) WITHOUT ROWID;
CREATE TABLE borders(border INTEGER PRIMARY KEY, a INTEGER, b INTEGER, length_px INTEGER);
CREATE TABLE segments(border INTEGER, seq INTEGER, x INTEGER, y INTEGER, dx INTEGER, dy INTEGER,
 PRIMARY KEY(border,seq)) WITHOUT ROWID;
CREATE TABLE states(frame INTEGER, state INTEGER, owner TEXT, controller TEXT, PRIMARY KEY(frame,state)) WITHOUT ROWID;
CREATE TABLE overrides(frame INTEGER, province INTEGER, controller TEXT, PRIMARY KEY(frame,province)) WITHOUT ROWID;
CREATE TABLE factions(frame INTEGER, faction INTEGER, name TEXT, icon TEXT, rgb INTEGER, PRIMARY KEY(frame,faction)) WITHOUT ROWID;
CREATE TABLE countries(frame INTEGER, tag TEXT, original TEXT, cosmetic TEXT, capital INTEGER, faction INTEGER,
 side TEXT, fighting INTEGER, rgb INTEGER, PRIMARY KEY(frame,tag)) WITHOUT ROWID;
CREATE TABLE wars(frame INTEGER, a TEXT, b TEXT, start_hours INTEGER, casualties_a INTEGER, casualties_b INTEGER, a_started INTEGER, unknown_a INTEGER, unknown_b INTEGER);
CREATE TABLE bases(frame INTEGER, base INTEGER, state INTEGER, carrier INTEGER, carrier_province INTEGER, capacity INTEGER,
 PRIMARY KEY(frame,base)) WITHOUT ROWID;
CREATE TABLE designs(revision INTEGER PRIMARY KEY, model INTEGER, parent INTEGER, type TEXT, name TEXT, creator TEXT, category TEXT);
CREATE TABLE modules(revision INTEGER, slot TEXT, module TEXT);
CREATE TABLE models(frame INTEGER, model INTEGER, revision INTEGER, PRIMARY KEY(frame,model)) WITHOUT ROWID;
CREATE TABLE templates(revision INTEGER PRIMARY KEY, template INTEGER, name TEXT, country TEXT, name_group TEXT);
CREATE TABLE battalions(revision INTEGER, kind TEXT, type TEXT);
CREATE TABLE division_templates(frame INTEGER, template INTEGER, revision INTEGER, PRIMARY KEY(frame,template)) WITHOUT ROWID;
CREATE TABLE fronts(frame INTEGER, front INTEGER, a TEXT, b TEXT, length_px INTEGER, PRIMARY KEY(frame,front)) WITHOUT ROWID;
CREATE TABLE front_edges(frame INTEGER, front INTEGER, border INTEGER, province_a INTEGER, province_b INTEGER,
 PRIMARY KEY(frame,front,border)) WITHOUT ROWID;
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
CREATE TABLE reports(frame INTEGER,tag TEXT,report_hours INTEGER,days INTEGER,report_index INTEGER,kind TEXT,category TEXT,total REAL,
 PRIMARY KEY(frame,tag,kind,category)) WITHOUT ROWID;
CREATE TABLE ships(frame INTEGER,ship INTEGER,tag TEXT,model INTEGER,definition TEXT,fleet INTEGER,force_type INTEGER,task_force INTEGER,
 province INTEGER,name TEXT,name_type INTEGER,name_order INTEGER,manpower INTEGER,max_manpower INTEGER,strength REAL,organisation REAL,
 experience REAL,critical_damage INTEGER,sunk_convoys INTEGER,exile_tag TEXT,PRIMARY KEY(frame,ship)) WITHOUT ROWID;
CREATE TABLE task_forces(frame INTEGER,force_type INTEGER,task_force INTEGER,tag TEXT,logical TEXT,fleet INTEGER,fleet_name TEXT,name TEXT,
 province INTEGER,home_base INTEGER,mission INTEGER,activity TEXT,repair_target INTEGER,fuel REAL,requested REAL,
 PRIMARY KEY(frame,force_type,task_force)) WITHOUT ROWID;
CREATE TABLE ship_changes(frame INTEGER,tag TEXT,ship INTEGER,old_model INTEGER,model INTEGER,PRIMARY KEY(frame,ship)) WITHOUT ROWID;
CREATE TABLE sunk_ships(frame INTEGER,tag TEXT,model INTEGER,name TEXT,definition TEXT,hours INTEGER,province INTEGER,battle INTEGER,
 killer_tag TEXT,killer_name TEXT,killer_definition TEXT);
CREATE TABLE sunk_convoys(frame INTEGER,owner TEXT,killer TEXT,month INTEGER,convoys INTEGER);
CREATE TABLE equipment_log(frame INTEGER,tag TEXT,army_group INTEGER,kind TEXT,reason INTEGER,hours INTEGER,model INTEGER,amount_raw INTEGER);
CREATE INDEX equipment_log_frame ON equipment_log(frame,tag);
CREATE TABLE loss_changes(frame INTEGER,tag TEXT,army_group INTEGER,reason INTEGER,hours INTEGER,model INTEGER,amount_raw INTEGER);
CREATE VIEW equipment_losses AS SELECT e.*,e.amount_raw/100000.0 AS amount,c.side,d.category,d.type,d.name,d.creator
 FROM loss_changes e JOIN countries c USING(frame,tag) LEFT JOIN models m USING(frame,model) LEFT JOIN designs d USING(revision);
CREATE TABLE manpower_log(frame INTEGER,tag TEXT,army_group INTEGER,reason INTEGER,hours INTEGER,mp0 INTEGER,mp1 INTEGER,mp2 INTEGER);
CREATE TABLE battles(frame INTEGER,battle INTEGER,hours INTEGER,province INTEGER,defensive_victory INTEGER,player_is_attacker INTEGER,
 snow INTEGER,PRIMARY KEY(frame,battle)) WITHOUT ROWID;
CREATE TABLE battle_sides(frame INTEGER,battle INTEGER,attacker INTEGER,leader INTEGER,people_lost INTEGER,air_factor REAL);
CREATE TABLE battle_countries(frame INTEGER,battle INTEGER,attacker INTEGER,tag TEXT);
CREATE TABLE battle_equipment(frame INTEGER,battle INTEGER,attacker INTEGER,recovered INTEGER,model INTEGER,amount_raw INTEGER);
CREATE TABLE supply_log(frame INTEGER,tag TEXT,resource TEXT,last_index INTEGER,slot INTEGER,amount_raw INTEGER,last_train_province INTEGER);
CREATE TABLE licenses(frame INTEGER,buyer TEXT,seller TEXT,model INTEGER,start_hours INTEGER,required_cic INTEGER,lent_cic INTEGER);
CREATE TABLE market(frame INTEGER,contract INTEGER,buyer TEXT,seller TEXT,speed INTEGER,cic REAL,days INTEGER,completed INTEGER,
 progress REAL,transfer REAL,collected REAL,PRIMARY KEY(frame,contract)) WITHOUT ROWID;

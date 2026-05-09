const express = require('express');
const cors = require('cors');
const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());
app.use(express.static('public'));

let db;
const upgradeLocks = new Map();

const eventTypes = {
  meteor: {
    name: '流星雨',
    description: '危险的流星雨袭击了航线！',
    icon: '☄️',
    probability: 0.03,
    effect: 'destroy_ship'
  },
  pirate: {
    name: '星际海盗',
    description: '星际海盗正在抢劫运输船！',
    icon: '🏴‍☠️',
    probability: 0.04,
    effect: 'steal_cargo'
  },
  solarFlare: {
    name: '太阳耀斑',
    description: '太阳耀斑干扰了生产设施！',
    icon: '🌞',
    probability: 0.02,
    effect: 'reduce_production'
  },
  bonus: {
    name: '意外发现',
    description: '发现了隐藏的资源矿脉！',
    icon: '🎁',
    probability: 0.02,
    effect: 'bonus_resources'
  },
  nebula: {
    name: '星云干扰',
    description: '飞船进入了神秘的星云，速度减慢！',
    icon: '🌌',
    probability: 0.03,
    effect: 'slow_ship'
  }
};

async function initDatabase() {
  const SQL = await initSqlJs();
  
  let dbFile;
  try {
    if (fs.existsSync('./game.db')) {
      dbFile = fs.readFileSync('./game.db');
    }
  } catch (e) {
    console.log('创建新数据库');
  }
  
  db = new SQL.Database(dbFile);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS planets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      x REAL NOT NULL,
      y REAL NOT NULL,
      metal INTEGER DEFAULT 100,
      crystal INTEGER DEFAULT 100,
      energy INTEGER DEFAULT 100,
      metal_rate REAL DEFAULT 0,
      crystal_rate REAL DEFAULT 0,
      energy_rate REAL DEFAULT 0,
      metal_consume REAL DEFAULT 0,
      crystal_consume REAL DEFAULT 0,
      energy_consume REAL DEFAULT 0,
      is_custom INTEGER DEFAULT 0,
      map_id TEXT
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS routes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_planet INTEGER NOT NULL,
      to_planet INTEGER NOT NULL,
      resource TEXT NOT NULL,
      capacity INTEGER DEFAULT 50,
      travel_time INTEGER DEFAULT 5000
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS ships (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      route_id INTEGER NOT NULL,
      status TEXT DEFAULT 'idle',
      cargo_resource TEXT,
      cargo_amount INTEGER DEFAULT 0,
      progress REAL DEFAULT 0,
      slowed_until INTEGER DEFAULT 0
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS tech (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      level INTEGER DEFAULT 0,
      max_level INTEGER DEFAULT 5,
      base_cost INTEGER DEFAULT 100
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS alliances (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      defense_level INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS alliance_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      alliance_id TEXT,
      player_id TEXT NOT NULL,
      joined_at INTEGER DEFAULT (strftime('%s','now'))
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS custom_maps (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT,
      author TEXT,
      difficulty TEXT DEFAULT 'normal',
      data TEXT NOT NULL,
      created_at INTEGER DEFAULT (strftime('%s','now')),
      likes INTEGER DEFAULT 0
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      message TEXT NOT NULL,
      data TEXT,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    )
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      alliance_id TEXT,
      defense INTEGER DEFAULT 0,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    )
  `);
  
  initGame();
  
  setInterval(() => {
    const data = db.export();
    const buffer = Buffer.from(data);
    fs.writeFileSync('./game.db', buffer);
  }, 5000);
}

function getRow(stmt) {
  let result = null;
  if (stmt.step()) {
    result = stmt.getAsObject();
  }
  stmt.free();
  return result;
}

function getAllRows(stmt) {
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

function initGame() {
  const stmt = db.prepare('SELECT COUNT(*) as count FROM planets');
  const result = getRow(stmt);
  if (result.count > 0) return;

  const planets = [
    { name: '地球', x: 400, y: 300, metal: 500, crystal: 200, energy: 1000, metal_rate: 2, crystal_rate: 0.5, energy_rate: 5, metal_consume: 1, crystal_consume: 2, energy_consume: 3 },
    { name: '火星', x: 650, y: 450, metal: 800, crystal: 100, energy: 300, metal_rate: 5, crystal_rate: 0.2, energy_rate: 1, metal_consume: 2, crystal_consume: 1, energy_consume: 4 },
    { name: '木星站', x: 200, y: 500, metal: 300, crystal: 600, energy: 500, metal_rate: 1, crystal_rate: 4, energy_rate: 2, metal_consume: 3, crystal_consume: 1, energy_consume: 2 },
    { name: '土星前哨', x: 700, y: 150, metal: 200, crystal: 400, energy: 200, metal_rate: 0.5, crystal_rate: 3, energy_rate: 1, metal_consume: 2, crystal_consume: 0.5, energy_consume: 5 },
    { name: '海王星基地', x: 150, y: 150, metal: 1000, crystal: 150, energy: 800, metal_rate: 6, crystal_rate: 0.3, energy_rate: 4, metal_consume: 4, crystal_consume: 2, energy_consume: 1 }
  ];

  planets.forEach(p => {
    db.run(
      'INSERT INTO planets (name, x, y, metal, crystal, energy, metal_rate, crystal_rate, energy_rate, metal_consume, crystal_consume, energy_consume) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [p.name, p.x, p.y, p.metal, p.crystal, p.energy, p.metal_rate, p.crystal_rate, p.energy_rate, p.metal_consume, p.crystal_consume, p.energy_consume]
    );
  });
  
  db.run(`
    INSERT OR IGNORE INTO tech (name, level, max_level, base_cost) VALUES
      ('ship_capacity', 0, 5, 200),
      ('ship_speed', 0, 5, 150),
      ('resource_efficiency', 0, 5, 180),
      ('trade_profit', 0, 5, 250),
      ('defense', 0, 5, 300),
      ('map_editor', 0, 3, 500)
  `);

  const playerId = crypto.randomUUID();
  db.run('INSERT OR IGNORE INTO players (id, name) VALUES (?, ?)', [playerId, '玩家1']);
}

function triggerRandomEvent() {
  const triggeredEvents = [];
  
  Object.values(eventTypes).forEach(eventType => {
    if (Math.random() < eventType.probability) {
      const ships = getAllRows(db.prepare('SELECT * FROM ships WHERE status = ?'), ['traveling']);
      const planets = getAllRows(db.prepare('SELECT * FROM planets'));
      
      if (eventType.effect === 'destroy_ship' && ships.length > 0) {
        const defStmt = db.prepare('SELECT level FROM tech WHERE name = ?');
        defStmt.bind(['defense']);
        const defense = defStmt.step() ? defStmt.getAsObject().level : 0;
        defStmt.free();
        
        const destroyChance = 0.4 - defense * 0.05;
        
        if (Math.random() < destroyChance) {
          const ship = ships[Math.floor(Math.random() * ships.length)];
          const message = `${eventType.icon} ${eventType.name}摧毁了飞船 #${ship.id}！`;
          db.run('INSERT INTO events (type, message, data) VALUES (?, ?, ?)', 
            [eventType.name, message, JSON.stringify({ shipId: ship.id })]);
          db.run('DELETE FROM ships WHERE id = ?', [ship.id]);
          triggeredEvents.push({ type: eventType.name, message, icon: eventType.icon });
        }
      } else if (eventType.effect === 'steal_cargo' && ships.length > 0) {
        const defStmt = db.prepare('SELECT level FROM tech WHERE name = ?');
        defStmt.bind(['defense']);
        const defense = defStmt.step() ? defStmt.getAsObject().level : 0;
        defStmt.free();
        
        const stealChance = 0.3 - defense * 0.04;
        
        if (Math.random() < stealChance) {
          const ship = ships[Math.floor(Math.random() * ships.length)];
          const stolenAmount = Math.floor(ship.cargo_amount * 0.5);
          if (stolenAmount > 0) {
            db.run('UPDATE ships SET cargo_amount = ? WHERE id = ?', [ship.cargo_amount - stolenAmount, ship.id]);
            const message = `${eventType.icon} ${eventType.name}从飞船 #${ship.id} 抢走了 ${stolenAmount} 资源！`;
            db.run('INSERT INTO events (type, message, data) VALUES (?, ?, ?)',
              [eventType.name, message, JSON.stringify({ shipId: ship.id, stolenAmount })]);
            triggeredEvents.push({ type: eventType.name, message, icon: eventType.icon });
          }
        }
      } else if (eventType.effect === 'reduce_production' && planets.length > 0) {
        const planet = planets[Math.floor(Math.random() * planets.length)];
        db.run('UPDATE planets SET metal_rate = ?, crystal_rate = ?, energy_rate = ? WHERE id = ?',
          [planet.metal_rate * 0.5, planet.crystal_rate * 0.5, planet.energy_rate * 0.5, planet.id]);
        const message = `${eventType.icon} ${eventType.name}影响了${planet.name}的生产！`;
        db.run('INSERT INTO events (type, message, data) VALUES (?, ?, ?)',
          [eventType.name, message, JSON.stringify({ planetId: planet.id })]);
        triggeredEvents.push({ type: eventType.name, message, icon: eventType.icon });
        
        setTimeout(() => {
          db.run('UPDATE planets SET metal_rate = ?, crystal_rate = ?, energy_rate = ? WHERE id = ?',
            [planet.metal_rate, planet.crystal_rate, planet.energy_rate, planet.id]);
        }, 30000);
      } else if (eventType.effect === 'bonus_resources' && planets.length > 0) {
        const planet = planets[Math.floor(Math.random() * planets.length)];
        const bonusMetal = Math.floor(Math.random() * 100) + 50;
        const bonusCrystal = Math.floor(Math.random() * 50) + 25;
        const bonusEnergy = Math.floor(Math.random() * 50) + 25;
        
        db.run('UPDATE planets SET metal = metal + ?, crystal = crystal + ?, energy = energy + ? WHERE id = ?',
          [bonusMetal, bonusCrystal, bonusEnergy, planet.id]);
        
        const message = `${eventType.icon} ${eventType.name}！${planet.name}获得了 ${bonusMetal}金属, ${bonusCrystal}水晶, ${bonusEnergy}能源！`;
        db.run('INSERT INTO events (type, message, data) VALUES (?, ?, ?)',
          [eventType.name, message, JSON.stringify({ planetId: planet.id, bonusMetal, bonusCrystal, bonusEnergy })]);
        triggeredEvents.push({ type: eventType.name, message, icon: eventType.icon });
      } else if (eventType.effect === 'slow_ship' && ships.length > 0) {
        const ship = ships[Math.floor(Math.random() * ships.length)];
        const slowedUntil = Date.now() + 10000;
        db.run('UPDATE ships SET slowed_until = ? WHERE id = ?', [slowedUntil, ship.id]);
        const message = `${eventType.icon} ${eventType.name}飞船 #${ship.id} 速度减慢！`;
        db.run('INSERT INTO events (type, message, data) VALUES (?, ?, ?)',
          [eventType.name, message, JSON.stringify({ shipId: ship.id })]);
        triggeredEvents.push({ type: eventType.name, message, icon: eventType.icon });
      }
    }
  });
  
  return triggeredEvents;
}

app.get('/api/game', (req, res) => {
  const planets = getAllRows(db.prepare('SELECT * FROM planets'));
  const routes = getAllRows(db.prepare('SELECT * FROM routes'));
  const ships = getAllRows(db.prepare('SELECT * FROM ships'));
  const tech = getAllRows(db.prepare('SELECT * FROM tech'));
  const events = getAllRows(db.prepare('SELECT * FROM events ORDER BY created_at DESC LIMIT 20'));
  const alliances = getAllRows(db.prepare('SELECT * FROM alliances'));
  res.json({ planets, routes, ships, tech, events, alliances });
});

app.post('/api/route', (req, res) => {
  const { from_planet, to_planet, resource } = req.body;
  
  if (!from_planet || !to_planet || !resource) {
    return res.status(400).json({ error: '缺少必要参数' });
  }

  if (from_planet === to_planet) {
    return res.status(400).json({ error: '不能创建到同一星球的航线' });
  }

  const existingStmt = db.prepare('SELECT * FROM routes WHERE from_planet = ? AND to_planet = ? AND resource = ?');
  existingStmt.bind([from_planet, to_planet, resource]);
  const existing = existingStmt.step() ? existingStmt.getAsObject() : null;
  existingStmt.free();
  
  if (existing) {
    return res.status(400).json({ error: '该航线已存在' });
  }

  const speedStmt = db.prepare('SELECT level FROM tech WHERE name = ?');
  speedStmt.bind(['ship_speed']);
  const shipSpeed = speedStmt.step() ? speedStmt.getAsObject().level : 0;
  speedStmt.free();
  
  const travelTime = Math.max(2000, 5000 - shipSpeed * 500);

  db.run(
    'INSERT INTO routes (from_planet, to_planet, resource, travel_time) VALUES (?, ?, ?, ?)',
    [from_planet, to_planet, resource, travelTime]
  );
  
  const routeId = db.exec('SELECT last_insert_rowid() as id')[0].values[0][0];

  db.run('INSERT INTO ships (route_id, status) VALUES (?, ?)', [routeId, 'idle']);

  res.json({ success: true, routeId });
});

app.delete('/api/route/:id', (req, res) => {
  const { id } = req.params;
  
  const routeStmt = db.prepare('SELECT * FROM routes WHERE id = ?');
  routeStmt.bind([id]);
  const route = routeStmt.step() ? routeStmt.getAsObject() : null;
  routeStmt.free();
  
  if (!route) {
    return res.status(404).json({ error: '航线不存在' });
  }
  
  const shipsStmt = db.prepare('SELECT * FROM ships WHERE route_id = ?');
  shipsStmt.bind([id]);
  const ships = [];
  while (shipsStmt.step()) {
    ships.push(shipsStmt.getAsObject());
  }
  shipsStmt.free();
  
  ships.forEach(ship => {
    if (ship.status === 'traveling' && ship.cargo_resource && ship.cargo_amount > 0) {
      db.run(
        'UPDATE planets SET ' + ship.cargo_resource + ' = ' + ship.cargo_resource + ' + ? WHERE id = ?',
        [ship.cargo_amount, route.from_planet]
      );
    }
  });
  
  db.run('DELETE FROM ships WHERE route_id = ?', [id]);
  db.run('DELETE FROM routes WHERE id = ?', [id]);
  
  res.json({ success: true, returnedShips: ships.length });
});

app.post('/api/tech/:name', async (req, res) => {
  const { name } = req.params;
  
  if (upgradeLocks.get(name)) {
    return res.status(429).json({ error: '升级正在进行中，请稍候' });
  }
  
  upgradeLocks.set(name, true);
  
  try {
    const techStmt = db.prepare('SELECT * FROM tech WHERE name = ?');
    techStmt.bind([name]);
    const tech = techStmt.step() ? techStmt.getAsObject() : null;
    techStmt.free();
    
    if (!tech) {
      upgradeLocks.set(name, false);
      return res.status(404).json({ error: '科技不存在' });
    }

    if (tech.level >= tech.max_level) {
      upgradeLocks.set(name, false);
      return res.status(400).json({ error: '科技已达最高等级' });
    }

    const cost = tech.base_cost * (tech.level + 1);
    
    const earthStmt = db.prepare('SELECT metal, crystal, energy FROM planets WHERE id = 1');
    earthStmt.bind([]);
    const earth = earthStmt.step() ? earthStmt.getAsObject() : null;
    earthStmt.free();
    
    if (!earth || earth.metal < cost || earth.crystal < cost / 2 || earth.energy < cost / 2) {
      upgradeLocks.set(name, false);
      return res.status(400).json({ error: '资源不足' });
    }

    db.run('UPDATE planets SET metal = metal - ?, crystal = crystal - ?, energy = energy - ? WHERE id = 1', [cost, cost / 2, cost / 2]);
    db.run('UPDATE tech SET level = level + 1 WHERE name = ?', [name]);

    upgradeLocks.set(name, false);
    res.json({ success: true, newLevel: tech.level + 1 });
  } catch (err) {
    upgradeLocks.set(name, false);
    res.status(500).json({ error: '服务器错误' });
  }
});

app.get('/api/update', (req, res) => {
  const delta = 0.1;
  
  const effStmt = db.prepare('SELECT level FROM tech WHERE name = ?');
  effStmt.bind(['resource_efficiency']);
  const efficiency = effStmt.step() ? effStmt.getAsObject().level : 0;
  effStmt.free();
  
  const efficiencyBonus = 1 + efficiency * 0.15;

  const planets = getAllRows(db.prepare('SELECT * FROM planets'));
  
  planets.forEach(p => {
    const newMetal = Math.max(0, Math.min(10000, p.metal + (p.metal_rate - p.metal_consume) * delta * efficiencyBonus));
    const newCrystal = Math.max(0, Math.min(10000, p.crystal + (p.crystal_rate - p.crystal_consume) * delta * efficiencyBonus));
    const newEnergy = Math.max(0, Math.min(10000, p.energy + (p.energy_rate - p.energy_consume) * delta * efficiencyBonus));
    db.run('UPDATE planets SET metal = ?, crystal = ?, energy = ? WHERE id = ?', [newMetal, newCrystal, newEnergy, p.id]);
  });

  const routes = getAllRows(db.prepare('SELECT * FROM routes'));
  const ships = getAllRows(db.prepare('SELECT * FROM ships'));
  const now = Date.now();

  ships.forEach(ship => {
    const route = routes.find(r => r.id === ship.route_id);
    if (!route) return;

    const isSlowed = ship.slowed_until > now;
    const progressDelta = isSlowed ? 0.005 : 0.02;

    if (ship.status === 'idle') {
      const fromPlanet = planets.find(p => p.id === route.from_planet);
      if (fromPlanet) {
        const resourceKey = route.resource;
        
        const capStmt = db.prepare('SELECT level FROM tech WHERE name = ?');
        capStmt.bind(['ship_capacity']);
        const capacity = capStmt.step() ? capStmt.getAsObject().level : 0;
        capStmt.free();
        
        const actualCapacity = Math.min(50 + capacity * 20, 200);
        const available = fromPlanet[resourceKey];
        
        if (available >= 10) {
          const amount = Math.min(actualCapacity, available);
          db.run('UPDATE planets SET ' + resourceKey + ' = ' + resourceKey + ' - ? WHERE id = ?', [amount, route.from_planet]);
          db.run('UPDATE ships SET status = ?, cargo_resource = ?, cargo_amount = ?, progress = 0 WHERE id = ?', ['traveling', route.resource, amount, ship.id]);
        }
      }
    } else if (ship.status === 'traveling') {
      const newProgress = ship.progress + progressDelta;
      
      if (newProgress >= 1) {
        const profitStmt = db.prepare('SELECT level FROM tech WHERE name = ?');
        profitStmt.bind(['trade_profit']);
        const profit = profitStmt.step() ? profitStmt.getAsObject().level : 0;
        profitStmt.free();
        
        const profitBonus = 1 + profit * 0.1;
        const deliveredAmount = Math.floor(ship.cargo_amount * profitBonus);
        
        db.run('UPDATE planets SET ' + ship.cargo_resource + ' = ' + ship.cargo_resource + ' + ? WHERE id = ?', [deliveredAmount, route.to_planet]);
        db.run('UPDATE ships SET status = ?, cargo_resource = ?, cargo_amount = 0, progress = 0, slowed_until = 0 WHERE id = ?', ['idle', null, ship.id]);
      } else {
        db.run('UPDATE ships SET progress = ? WHERE id = ?', [newProgress, ship.id]);
      }
    }
  });

  const events = triggerRandomEvent();

  const updatedPlanets = getAllRows(db.prepare('SELECT * FROM planets'));
  const updatedShips = getAllRows(db.prepare('SELECT * FROM ships'));
  
  res.json({ planets: updatedPlanets, ships: updatedShips, events });
});

app.post('/api/reset', (req, res) => {
  db.run('DELETE FROM ships');
  db.run('DELETE FROM routes');
  db.run('DELETE FROM planets');
  db.run('DELETE FROM tech');
  db.run('DELETE FROM events');
  db.run('DELETE FROM alliances');
  db.run('DELETE FROM alliance_members');
  
  db.run(`
    INSERT OR IGNORE INTO tech (name, level, max_level, base_cost) VALUES
      ('ship_capacity', 0, 5, 200),
      ('ship_speed', 0, 5, 150),
      ('resource_efficiency', 0, 5, 180),
      ('trade_profit', 0, 5, 250),
      ('defense', 0, 5, 300),
      ('map_editor', 0, 3, 500)
  `);
  
  initGame();
  res.json({ success: true });
});

app.post('/api/alliance/create', (req, res) => {
  const { name } = req.body;
  
  if (!name) {
    return res.status(400).json({ error: '联盟名称不能为空' });
  }
  
  const allianceId = crypto.randomUUID();
  
  db.run('INSERT INTO alliances (id, name, defense_level) VALUES (?, ?, 0)', [allianceId, name]);
  
  res.json({ success: true, allianceId, name });
});

app.post('/api/alliance/:id/join', (req, res) => {
  const { id } = req.params;
  const { playerId } = req.body;
  
  const allianceStmt = db.prepare('SELECT * FROM alliances WHERE id = ?');
  allianceStmt.bind([id]);
  const alliance = allianceStmt.step() ? allianceStmt.getAsObject() : null;
  allianceStmt.free();
  
  if (!alliance) {
    return res.status(404).json({ error: '联盟不存在' });
  }
  
  const memberId = playerId || crypto.randomUUID();
  db.run('INSERT INTO alliance_members (alliance_id, player_id) VALUES (?, ?)', [id, memberId]);
  
  res.json({ success: true, memberId, allianceId: id });
});

app.post('/api/alliance/:id/upgrade', (req, res) => {
  const { id } = req.params;
  
  const allianceStmt = db.prepare('SELECT * FROM alliances WHERE id = ?');
  allianceStmt.bind([id]);
  const alliance = allianceStmt.step() ? allianceStmt.getAsObject() : null;
  allianceStmt.free();
  
  if (!alliance) {
    return res.status(404).json({ error: '联盟不存在' });
  }
  
  if (alliance.defense_level >= 10) {
    return res.status(400).json({ error: '防御已达最高等级' });
  }
  
  const cost = 500 * (alliance.defense_level + 1);
  const earthStmt = db.prepare('SELECT metal FROM planets WHERE id = 1');
  earthStmt.bind([]);
  const earth = earthStmt.step() ? earthStmt.getAsObject() : null;
  earthStmt.free();
  
  if (!earth || earth.metal < cost) {
    return res.status(400).json({ error: '资源不足' });
  }
  
  db.run('UPDATE planets SET metal = metal - ? WHERE id = 1', [cost]);
  db.run('UPDATE alliances SET defense_level = defense_level + 1 WHERE id = ?', [id]);
  
  db.run('INSERT INTO events (type, message, data) VALUES (?, ?, ?)',
    ['联盟升级', `🛡️ 联盟防御升级到 ${alliance.defense_level + 1} 级！`, JSON.stringify({ allianceId: id, newLevel: alliance.defense_level + 1 })]);
  
  res.json({ success: true, newLevel: alliance.defense_level + 1 });
});

app.get('/api/alliances', (req, res) => {
  const alliances = getAllRows(db.prepare('SELECT * FROM alliances'));
  
  const alliancesWithMembers = alliances.map(alliance => {
    const membersStmt = db.prepare('SELECT * FROM alliance_members WHERE alliance_id = ?');
    membersStmt.bind([alliance.id]);
    const members = [];
    while (membersStmt.step()) {
      members.push(membersStmt.getAsObject());
    }
    membersStmt.free();
    
    return { ...alliance, members };
  });
  
  res.json({ alliances: alliancesWithMembers });
});

app.post('/api/map/create', (req, res) => {
  const { name, description, planets } = req.body;
  
  if (!name || !planets || planets.length < 2) {
    return res.status(400).json({ error: '地图名称和至少2个星球是必需的' });
  }
  
  const mapId = crypto.randomUUID();
  const mapData = JSON.stringify({ planets });
  
  db.run(
    'INSERT INTO custom_maps (id, name, description, author, data) VALUES (?, ?, ?, ?, ?)',
    [mapId, name, description || '', '玩家', mapData]
  );
  
  res.json({ success: true, mapId });
});

app.get('/api/maps', (req, res) => {
  const maps = getAllRows(db.prepare('SELECT * FROM custom_maps ORDER BY created_at DESC'));
  res.json({ maps });
});

app.post('/api/map/:id/load', (req, res) => {
  const { id } = req.params;
  
  const mapStmt = db.prepare('SELECT * FROM custom_maps WHERE id = ?');
  mapStmt.bind([id]);
  const map = mapStmt.step() ? mapStmt.getAsObject() : null;
  mapStmt.free();
  
  if (!map) {
    return res.status(404).json({ error: '地图不存在' });
  }
  
  const mapData = JSON.parse(map.data);
  
  db.run('DELETE FROM ships');
  db.run('DELETE FROM routes');
  db.run('DELETE FROM planets WHERE is_custom = 1');
  
  mapData.planets.forEach(planet => {
    db.run(
      'INSERT INTO planets (name, x, y, metal, crystal, energy, metal_rate, crystal_rate, energy_rate, metal_consume, crystal_consume, energy_consume, is_custom, map_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
      [planet.name, planet.x, planet.y, planet.metal || 100, planet.crystal || 100, planet.energy || 100, planet.metal_rate || 0, planet.crystal_rate || 0, planet.energy_rate || 0, planet.metal_consume || 0, planet.crystal_consume || 0, planet.energy_consume || 0, id]
    );
  });
  
  res.json({ success: true, message: `地图 "${map.name}" 已加载！` });
});

app.post('/api/map/:id/like', (req, res) => {
  const { id } = req.params;
  
  db.run('UPDATE custom_maps SET likes = likes + 1 WHERE id = ?', [id]);
  
  res.json({ success: true });
});

app.get('/api/events', (req, res) => {
  const events = getAllRows(db.prepare('SELECT * FROM events ORDER BY created_at DESC LIMIT 50'));
  res.json({ events });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

initDatabase().then(() => {
  app.listen(PORT, () => {
    console.log(`服务器运行在 http://localhost:${PORT}`);
  });
});

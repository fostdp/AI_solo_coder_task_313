const request = require('supertest');
const express = require('express');
const cors = require('cors');
const initSqlJs = require('sql.js');

let app;
let db;
let upgradeLocks = new Map();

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
    { name: '地球', x: 400, y: 300, metal: 2000, crystal: 1500, energy: 2000, metal_rate: 2, crystal_rate: 0.5, energy_rate: 5, metal_consume: 1, crystal_consume: 2, energy_consume: 3 },
    { name: '火星', x: 650, y: 450, metal: 800, crystal: 100, energy: 300, metal_rate: 5, crystal_rate: 0.2, energy_rate: 1, metal_consume: 2, crystal_consume: 1, energy_consume: 4 },
    { name: '木星站', x: 200, y: 500, metal: 300, crystal: 600, energy: 500, metal_rate: 1, crystal_rate: 4, energy_rate: 2, metal_consume: 3, crystal_consume: 1, energy_consume: 2 }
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
      ('trade_profit', 0, 5, 250)
  `);
}

async function createTestApp() {
  const SQL = await initSqlJs();
  db = new SQL.Database();
  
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
      energy_consume REAL DEFAULT 0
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
      progress REAL DEFAULT 0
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
  
  upgradeLocks = new Map();
  initGame();
  
  app = express();
  app.use(cors());
  app.use(express.json());
  
  app.get('/api/game', (req, res) => {
    const planets = getAllRows(db.prepare('SELECT * FROM planets'));
    const routes = getAllRows(db.prepare('SELECT * FROM routes'));
    const ships = getAllRows(db.prepare('SELECT * FROM ships'));
    const tech = getAllRows(db.prepare('SELECT * FROM tech'));
    res.json({ planets, routes, ships, tech });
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

    ships.forEach(ship => {
      const route = routes.find(r => r.id === ship.route_id);
      if (!route) return;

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
        const progressDelta = 0.05;
        const newProgress = ship.progress + progressDelta;
        
        if (newProgress >= 1) {
          const profitStmt = db.prepare('SELECT level FROM tech WHERE name = ?');
          profitStmt.bind(['trade_profit']);
          const profit = profitStmt.step() ? profitStmt.getAsObject().level : 0;
          profitStmt.free();
          
          const profitBonus = 1 + profit * 0.1;
          const deliveredAmount = Math.floor(ship.cargo_amount * profitBonus);
          
          db.run('UPDATE planets SET ' + ship.cargo_resource + ' = ' + ship.cargo_resource + ' + ? WHERE id = ?', [deliveredAmount, route.to_planet]);
          db.run('UPDATE ships SET status = ?, cargo_resource = ?, cargo_amount = 0, progress = 0 WHERE id = ?', ['idle', null, ship.id]);
        } else {
          db.run('UPDATE ships SET progress = ? WHERE id = ?', [newProgress, ship.id]);
        }
      }
    });

    const updatedPlanets = getAllRows(db.prepare('SELECT * FROM planets'));
    const updatedShips = getAllRows(db.prepare('SELECT * FROM ships'));
    
    res.json({ planets: updatedPlanets, ships: updatedShips });
  });

  app.post('/api/reset', (req, res) => {
    db.run('DELETE FROM ships');
    db.run('DELETE FROM routes');
    db.run('DELETE FROM planets');
    db.run('DELETE FROM tech');
    
    db.run(`
      INSERT OR IGNORE INTO tech (name, level, max_level, base_cost) VALUES
        ('ship_capacity', 0, 5, 200),
        ('ship_speed', 0, 5, 150),
        ('resource_efficiency', 0, 5, 180),
        ('trade_profit', 0, 5, 250)
    `);
    
    initGame();
    res.json({ success: true });
  });
  
  return app;
}

describe('星际物流模拟 - 航线调度测试', () => {
  beforeEach(async () => {
    await createTestApp();
  });

  describe('星球增删的边界处理', () => {
    test('创建同一星球间的航线应该失败', async () => {
      const response = await request(app)
        .post('/api/route')
        .send({ from_planet: 1, to_planet: 1, resource: 'metal' });
      
      expect(response.status).toBe(400);
      expect(response.body.error).toContain('同一星球');
    });

    test('创建重复航线应该失败', async () => {
      await request(app)
        .post('/api/route')
        .send({ from_planet: 1, to_planet: 2, resource: 'metal' });
      
      const response = await request(app)
        .post('/api/route')
        .send({ from_planet: 1, to_planet: 2, resource: 'metal' });
      
      expect(response.status).toBe(400);
      expect(response.body.error).toContain('已存在');
    });

    test('删除不存在的航线应该返回404', async () => {
      const response = await request(app).delete('/api/route/9999');
      expect(response.status).toBe(404);
    });

    test('删除航线时运输中飞船的货物应该返回出发星球', async () => {
      const routeResponse = await request(app)
        .post('/api/route')
        .send({ from_planet: 1, to_planet: 2, resource: 'metal' });
      
      const routeId = routeResponse.body.routeId;
      
      const planetBeforeStmt = db.prepare('SELECT metal FROM planets WHERE id = 1');
      const metalBefore = getRow(planetBeforeStmt).metal;
      
      const shipStmt = db.prepare('SELECT id FROM ships WHERE route_id = ?');
      shipStmt.bind([routeId]);
      const ship = shipStmt.step() ? shipStmt.getAsObject() : null;
      shipStmt.free();
      
      db.run('UPDATE ships SET status = ?, cargo_resource = ?, cargo_amount = 100, progress = 0.5 WHERE id = ?', 
        ['traveling', 'metal', ship.id]);
      
      const deleteResponse = await request(app).delete(`/api/route/${routeId}`);
      expect(deleteResponse.status).toBe(200);
      expect(deleteResponse.body.returnedShips).toBe(1);
      
      const planetAfterStmt = db.prepare('SELECT metal FROM planets WHERE id = 1');
      const metalAfter = getRow(planetAfterStmt).metal;
      
      expect(metalAfter).toBe(metalBefore + 100);
    });

    test('删除空闲飞船的航线不影响资源', async () => {
      const routeResponse = await request(app)
        .post('/api/route')
        .send({ from_planet: 1, to_planet: 2, resource: 'metal' });
      
      const routeId = routeResponse.body.routeId;
      
      const planetBeforeStmt = db.prepare('SELECT metal, crystal, energy FROM planets WHERE id = 1');
      const resourcesBefore = getRow(planetBeforeStmt);
      
      const deleteResponse = await request(app).delete(`/api/route/${routeId}`);
      expect(deleteResponse.status).toBe(200);
      
      const planetAfterStmt = db.prepare('SELECT metal, crystal, energy FROM planets WHERE id = 1');
      const resourcesAfter = getRow(planetAfterStmt);
      
      expect(resourcesAfter.metal).toBe(resourcesBefore.metal);
      expect(resourcesAfter.crystal).toBe(resourcesBefore.crystal);
      expect(resourcesAfter.energy).toBe(resourcesBefore.energy);
    });
  });

  describe('科技升级幂等性测试', () => {
    test('科技升级后等级应该正确增加', async () => {
      const response = await request(app).post('/api/tech/ship_capacity');
      expect(response.status).toBe(200);
      expect(response.body.newLevel).toBe(1);
      
      const techStmt = db.prepare('SELECT level FROM tech WHERE name = ?');
      techStmt.bind(['ship_capacity']);
      const tech = techStmt.step() ? techStmt.getAsObject() : null;
      techStmt.free();
      
      expect(tech.level).toBe(1);
    });

    test('科技升级应该消耗正确的资源', async () => {
      const earthBeforeStmt = db.prepare('SELECT metal, crystal, energy FROM planets WHERE id = 1');
      const earthBefore = getRow(earthBeforeStmt);
      
      const cost = 200;
      
      await request(app).post('/api/tech/ship_capacity');
      
      const earthAfterStmt = db.prepare('SELECT metal, crystal, energy FROM planets WHERE id = 1');
      const earthAfter = getRow(earthAfterStmt);
      
      expect(earthAfter.metal).toBe(earthBefore.metal - cost);
      expect(earthAfter.crystal).toBe(earthBefore.crystal - cost / 2);
      expect(earthAfter.energy).toBe(earthBefore.energy - cost / 2);
    });

    test('满级科技不能再升级', async () => {
      for (let i = 0; i < 5; i++) {
        db.run('UPDATE planets SET metal = 2000, crystal = 1000, energy = 1000 WHERE id = 1');
        await request(app).post('/api/tech/ship_speed');
      }
      
      db.run('UPDATE planets SET metal = 2000, crystal = 1000, energy = 1000 WHERE id = 1');
      const response = await request(app).post('/api/tech/ship_speed');
      expect(response.status).toBe(400);
      expect(response.body.error).toContain('最高等级');
    });

    test('资源不足时不能升级', async () => {
      db.run('UPDATE planets SET metal = 100, crystal = 50, energy = 50 WHERE id = 1');
      
      const response = await request(app).post('/api/tech/ship_capacity');
      expect(response.status).toBe(400);
      expect(response.body.error).toContain('资源不足');
    });

    test('升级不存在的科技应该返回404', async () => {
      const response = await request(app).post('/api/tech/nonexistent_tech');
      expect(response.status).toBe(404);
    });

    test('升级锁机制应该存在', async () => {
      db.run('UPDATE planets SET metal = 5000, crystal = 2500, energy = 2500 WHERE id = 1');
      
      upgradeLocks.set('ship_capacity', true);
      
      const response = await request(app).post('/api/tech/ship_capacity');
      
      upgradeLocks.set('ship_capacity', false);
      
      expect(response.status).toBe(429);
      expect(response.body.error).toContain('升级正在进行中');
      
      const techStmt = db.prepare('SELECT level FROM tech WHERE name = ?');
      techStmt.bind(['ship_capacity']);
      const tech = techStmt.step() ? techStmt.getAsObject() : null;
      techStmt.free();
      
      expect(tech.level).toBe(0);
    });
  });

  describe('离线产量结算正确性', () => {
    test('资源更新应该正确计算生产和消耗', async () => {
      db.run('UPDATE planets SET metal = 1000, crystal = 1000, energy = 1000 WHERE id = 1');
      
      const planetStmt = db.prepare('SELECT metal_rate, crystal_rate, energy_rate, metal_consume, crystal_consume, energy_consume FROM planets WHERE id = 1');
      const rates = getRow(planetStmt);
      
      const delta = 0.1;
      const expectedMetal = 1000 + (rates.metal_rate - rates.metal_consume) * delta;
      const expectedCrystal = 1000 + (rates.crystal_rate - rates.crystal_consume) * delta;
      const expectedEnergy = 1000 + (rates.energy_rate - rates.energy_consume) * delta;
      
      await request(app).get('/api/update');
      
      const planetAfterStmt = db.prepare('SELECT metal, crystal, energy FROM planets WHERE id = 1');
      const actual = getRow(planetAfterStmt);
      
      expect(actual.metal).toBeCloseTo(expectedMetal, 5);
      expect(actual.crystal).toBeCloseTo(expectedCrystal, 5);
      expect(actual.energy).toBeCloseTo(expectedEnergy, 5);
    });

    test('资源效率科技应该增加产量', async () => {
      db.run('UPDATE planets SET metal = 1000, crystal = 1000, energy = 1000 WHERE id = 1');
      db.run('UPDATE tech SET level = 2 WHERE name = ?', ['resource_efficiency']);
      
      const planetStmt = db.prepare('SELECT metal_rate, metal_consume FROM planets WHERE id = 1');
      const rates = getRow(planetStmt);
      
      const efficiencyBonus = 1 + 2 * 0.15;
      const delta = 0.1;
      const expectedMetal = 1000 + (rates.metal_rate - rates.metal_consume) * delta * efficiencyBonus;
      
      await request(app).get('/api/update');
      
      const planetAfterStmt = db.prepare('SELECT metal FROM planets WHERE id = 1');
      const actual = getRow(planetAfterStmt);
      
      expect(actual.metal).toBeCloseTo(expectedMetal, 5);
    });

    test('资源不能低于0', async () => {
      db.run('UPDATE planets SET metal = 1, crystal = 1, energy = 1 WHERE id = 2');
      
      await request(app).get('/api/update');
      
      const planetStmt = db.prepare('SELECT metal, crystal, energy FROM planets WHERE id = 2');
      const actual = getRow(planetStmt);
      
      expect(actual.metal).toBeGreaterThanOrEqual(0);
      expect(actual.crystal).toBeGreaterThanOrEqual(0);
      expect(actual.energy).toBeGreaterThanOrEqual(0);
    });

    test('资源不能超过10000上限', async () => {
      db.run('UPDATE planets SET metal = 9999, crystal = 9999, energy = 9999 WHERE id = 1');
      
      for (let i = 0; i < 10; i++) {
        await request(app).get('/api/update');
      }
      
      const planetStmt = db.prepare('SELECT metal, crystal, energy FROM planets WHERE id = 1');
      const actual = getRow(planetStmt);
      
      expect(actual.metal).toBeLessThanOrEqual(10000);
      expect(actual.crystal).toBeLessThanOrEqual(10000);
      expect(actual.energy).toBeLessThanOrEqual(10000);
    });

    test('飞船应该自动装载并开始运输', async () => {
      db.run('UPDATE planets SET metal = 200 WHERE id = 1');
      
      const routeResponse = await request(app)
        .post('/api/route')
        .send({ from_planet: 1, to_planet: 2, resource: 'metal' });
      
      const routeId = routeResponse.body.routeId;
      
      await request(app).get('/api/update');
      
      const shipStmt = db.prepare('SELECT status, cargo_resource, cargo_amount FROM ships WHERE route_id = ?');
      shipStmt.bind([routeId]);
      const ship = shipStmt.step() ? shipStmt.getAsObject() : null;
      shipStmt.free();
      
      expect(ship.status).toBe('traveling');
      expect(ship.cargo_resource).toBe('metal');
      expect(ship.cargo_amount).toBe(50);
    });

    test('飞船完成运输后应该卸载资源', async () => {
      db.run('UPDATE planets SET metal = 200, crystal = 200, energy = 200 WHERE id = 2');
      
      const routeResponse = await request(app)
        .post('/api/route')
        .send({ from_planet: 1, to_planet: 2, resource: 'metal' });
      
      const routeId = routeResponse.body.routeId;
      
      await request(app).get('/api/update');
      
      const shipStmt = db.prepare('SELECT id, cargo_amount FROM ships WHERE route_id = ?');
      shipStmt.bind([routeId]);
      const ship = shipStmt.step() ? shipStmt.getAsObject() : null;
      shipStmt.free();
      
      db.run('UPDATE ships SET progress = 0.95 WHERE id = ?', [ship.id]);
      
      await request(app).get('/api/update');
      
      const shipAfterStmt = db.prepare('SELECT status, cargo_amount FROM ships WHERE route_id = ?');
      shipAfterStmt.bind([routeId]);
      const shipAfter = shipAfterStmt.step() ? shipAfterStmt.getAsObject() : null;
      shipAfterStmt.free();
      
      expect(shipAfter.status).toBe('idle');
      expect(shipAfter.cargo_amount).toBe(0);
      
      const planet2Stmt = db.prepare('SELECT metal FROM planets WHERE id = 2');
      const metal = getRow(planet2Stmt).metal;
      
      expect(metal).toBeGreaterThan(200);
    });

    test('贸易利润科技应该增加运输到账', async () => {
      db.run('UPDATE planets SET metal = 200, crystal = 200, energy = 200 WHERE id = 2');
      db.run('UPDATE tech SET level = 2 WHERE name = ?', ['trade_profit']);
      
      const routeResponse = await request(app)
        .post('/api/route')
        .send({ from_planet: 1, to_planet: 2, resource: 'metal' });
      
      const routeId = routeResponse.body.routeId;
      
      await request(app).get('/api/update');
      
      const shipStmt = db.prepare('SELECT cargo_amount FROM ships WHERE route_id = ?');
      shipStmt.bind([routeId]);
      const ship = shipStmt.step() ? shipStmt.getAsObject() : null;
      shipStmt.free();
      
      const cargoAmount = ship.cargo_amount;
      const profitBonus = 1 + 2 * 0.1;
      const expectedDelivery = Math.floor(cargoAmount * profitBonus);
      
      for (let i = 0; i < 50; i++) {
        await request(app).get('/api/update');
      }
      
      const planet2Stmt = db.prepare('SELECT metal FROM planets WHERE id = 2');
      const metal = getRow(planet2Stmt).metal;
      
      expect(metal).toBeGreaterThanOrEqual(200 + expectedDelivery);
    });
  });
});

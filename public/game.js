const API_BASE = '';

let gameState = {
  planets: [],
  routes: [],
  ships: [],
  tech: [],
  events: [],
  alliances: []
};

let canvas, ctx;
let editorCanvas, editorCtx;
let animationId;
let stars = [];
let particles = [];
let editorPlanets = [];
let selectedPlanetForRoute = null;
let currentPlayerId = localStorage.getItem('playerId') || null;
let currentAllianceId = localStorage.getItem('allianceId') || null;

const RESOURCE_NAMES = {
  metal: '金属',
  crystal: '水晶',
  energy: '能源'
};

const RESOURCE_COLORS = {
  metal: '#ffd700',
  crystal: '#00ffff',
  energy: '#ff6b6b'
};

const PLANET_COLORS = [
  { main: '#4a90d9', glow: '#2a5a9a', name: '蓝色星球' },
  { main: '#e74c3c', glow: '#922b21', name: '红色星球' },
  { main: '#f39c12', glow: '#9c640a', name: '橙色星球' },
  { main: '#9b59b6', glow: '#6c3483', name: '紫色星球' },
  { main: '#3498db', glow: '#1a5276', name: '青色星球' }
];

const TECH_INFO = {
  ship_capacity: { name: '货舱容量', desc: '增加飞船载货量 +20/级' },
  ship_speed: { name: '引擎速度', desc: '减少航行时间 -10%/级' },
  resource_efficiency: { name: '资源效率', desc: '提升资源产出 +15%/级' },
  trade_profit: { name: '贸易利润', desc: '运输到账 +10%/级' },
  defense: { name: '防御系统', desc: '减少事件伤害 +5%/级' },
  map_editor: { name: '地图编辑器', desc: '解锁高级编辑功能' }
};

async function fetchGameState() {
  const response = await fetch(`${API_BASE}/api/game`);
  const data = await response.json();
  gameState.planets = data.planets;
  gameState.routes = data.routes;
  gameState.ships = data.ships;
  gameState.tech = data.tech;
  gameState.events = data.events || [];
  gameState.alliances = data.alliances || [];
}

async function updateGame() {
  const response = await fetch(`${API_BASE}/api/update`);
  const data = await response.json();
  gameState.planets = data.planets;
  gameState.ships = data.ships;
  
  if (data.events && data.events.length > 0) {
    data.events.forEach(event => {
      showMessage(event.message, event.type.includes('摧毁') || event.type.includes('抢走') ? 'error' : 'success');
    });
  }
}

async function createRoute(fromPlanet, toPlanet, resource) {
  const response = await fetch(`${API_BASE}/api/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ from_planet: fromPlanet, to_planet: toPlanet, resource })
  });
  return response.json();
}

async function deleteRoute(routeId) {
  const response = await fetch(`${API_BASE}/api/route/${routeId}`, {
    method: 'DELETE'
  });
  return response.json();
}

async function upgradeTech(techName) {
  const response = await fetch(`${API_BASE}/api/tech/${techName}`, {
    method: 'POST'
  });
  return response.json();
}

async function resetGame() {
  const response = await fetch(`${API_BASE}/api/reset`, {
    method: 'POST'
  });
  return response.json();
}

async function createAlliance(name) {
  const response = await fetch(`${API_BASE}/api/alliance/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name })
  });
  return response.json();
}

async function joinAlliance(allianceId) {
  const response = await fetch(`${API_BASE}/api/alliance/${allianceId}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ playerId: currentPlayerId })
  });
  return response.json();
}

async function upgradeAllianceDefense(allianceId) {
  const response = await fetch(`${API_BASE}/api/alliance/${allianceId}/upgrade`, {
    method: 'POST'
  });
  return response.json();
}

async function fetchAlliances() {
  const response = await fetch(`${API_BASE}/api/alliances`);
  const data = await response.json();
  return data.alliances;
}

async function fetchCustomMaps() {
  const response = await fetch(`${API_BASE}/api/maps`);
  const data = await response.json();
  return data.maps;
}

async function createCustomMap(name, description, planets) {
  const response = await fetch(`${API_BASE}/api/map/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description, planets })
  });
  return response.json();
}

async function loadCustomMap(mapId) {
  const response = await fetch(`${API_BASE}/api/map/${mapId}/load`, {
    method: 'POST'
  });
  return response.json();
}

async function likeMap(mapId) {
  const response = await fetch(`${API_BASE}/api/map/${mapId}/like`, {
    method: 'POST'
  });
  return response.json();
}

function initCanvas() {
  canvas = document.getElementById('gameCanvas');
  ctx = canvas.getContext('2d');
  
  const container = canvas.parentElement;
  canvas.width = Math.min(container.clientWidth - 40, 900);
  canvas.height = Math.min(container.clientHeight - 40, 650);
  
  generateStars();
  setupEventListeners();
}

function initEditorCanvas() {
  editorCanvas = document.getElementById('editorCanvas');
  if (!editorCanvas) return;
  
  editorCtx = editorCanvas.getContext('2d');
  editorCanvas.width = 800;
  editorCanvas.height = 500;
  
  editorCanvas.addEventListener('click', (e) => {
    const rect = editorCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    
    const clickedPlanet = editorPlanets.findIndex(p => {
      const dx = p.x - x;
      const dy = p.y - y;
      return Math.sqrt(dx * dx + dy * dy) <= 25;
    });
    
    if (clickedPlanet >= 0) {
      editorPlanets.splice(clickedPlanet, 1);
      updateEditorPlanetsList();
    } else {
      const name = prompt('输入星球名称:', `星球${editorPlanets.length + 1}`);
      if (name) {
        const metalRate = parseFloat(prompt('金属产出速率 (0-10):', '2')) || 2;
        const crystalRate = parseFloat(prompt('水晶产出速率 (0-10):', '1')) || 1;
        const energyRate = parseFloat(prompt('能源产出速率 (0-10):', '2')) || 2;
        
        editorPlanets.push({
          name,
          x,
          y,
          metal: 100,
          crystal: 100,
          energy: 100,
          metal_rate: metalRate,
          crystal_rate: crystalRate,
          energy_rate: energyRate,
          metal_consume: 1,
          crystal_consume: 0.5,
          energy_consume: 1
        });
        updateEditorPlanetsList();
      }
    }
    drawEditorCanvas();
  });
  
  drawEditorCanvas();
}

function generateStars() {
  stars = [];
  for (let i = 0; i < 150; i++) {
    stars.push({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      size: Math.random() * 2 + 0.5,
      opacity: Math.random() * 0.8 + 0.2,
      twinkleSpeed: Math.random() * 0.02 + 0.01
    });
  }
}

function drawStars(time) {
  stars.forEach(star => {
    const twinkle = Math.sin(time * star.twinkleSpeed) * 0.3 + 0.7;
    ctx.fillStyle = `rgba(255, 255, 255, ${star.opacity * twinkle})`;
    ctx.beginPath();
    ctx.arc(star.x, star.y, star.size, 0, Math.PI * 2);
    ctx.fill();
  });
}

function drawParticles() {
  particles = particles.filter(p => {
    p.life -= 0.02;
    if (p.life <= 0) return false;
    
    p.x += p.vx;
    p.y += p.vy;
    
    ctx.fillStyle = `rgba(${p.color}, ${p.life})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
    ctx.fill();
    return true;
  });
}

function addParticles(x, y, color, count = 10) {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = Math.random() * 2 + 1;
    particles.push({
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      size: Math.random() * 3 + 1,
      life: 1,
      color
    });
  }
}

function drawPlanet(planet, index, time) {
  const color = PLANET_COLORS[index % PLANET_COLORS.length];
  
  ctx.save();
  
  const glowSize = 60 + Math.sin(time * 0.002) * 5;
  const gradient = ctx.createRadialGradient(planet.x, planet.y, 0, planet.x, planet.y, glowSize);
  gradient.addColorStop(0, `${color.main}40`);
  gradient.addColorStop(0.5, `${color.main}20`);
  gradient.addColorStop(1, 'transparent');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(planet.x, planet.y, glowSize, 0, Math.PI * 2);
  ctx.fill();
  
  ctx.shadowColor = color.main;
  ctx.shadowBlur = 15;
  
  const planetGradient = ctx.createRadialGradient(
    planet.x - 10, planet.y - 10, 0,
    planet.x, planet.y, 35
  );
  planetGradient.addColorStop(0, color.main);
  planetGradient.addColorStop(0.7, color.glow);
  planetGradient.addColorStop(1, '#1a1a2e');
  
  ctx.fillStyle = planetGradient;
  ctx.beginPath();
  ctx.arc(planet.x, planet.y, 35, 0, Math.PI * 2);
  ctx.fill();
  
  ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
  ctx.beginPath();
  ctx.arc(planet.x - 12, planet.y - 12, 12, 0, Math.PI * 2);
  ctx.fill();
  
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 14px Arial';
  ctx.textAlign = 'center';
  ctx.fillText(planet.name, planet.x, planet.y + 55);
  
  ctx.restore();
}

function drawRoute(route, time) {
  const fromPlanet = gameState.planets.find(p => p.id === route.from_planet);
  const toPlanet = gameState.planets.find(p => p.id === route.to_planet);
  
  if (!fromPlanet || !toPlanet) return;
  
  const color = RESOURCE_COLORS[route.resource];
  
  ctx.save();
  
  const dx = toPlanet.x - fromPlanet.x;
  const dy = toPlanet.y - fromPlanet.y;
  const distance = Math.sqrt(dx * dx + dy * dy);
  
  const gradient = ctx.createLinearGradient(fromPlanet.x, fromPlanet.y, toPlanet.x, toPlanet.y);
  gradient.addColorStop(0, `${color}80`);
  gradient.addColorStop(0.5, `${color}40`);
  gradient.addColorStop(1, `${color}80`);
  
  ctx.strokeStyle = gradient;
  ctx.lineWidth = 3;
  ctx.setLineDash([10, 5]);
  ctx.lineDashOffset = -time * 0.05;
  
  ctx.beginPath();
  ctx.moveTo(fromPlanet.x, fromPlanet.y);
  ctx.lineTo(toPlanet.x, toPlanet.y);
  ctx.stroke();
  
  ctx.setLineDash([]);
  ctx.restore();
}

function drawShip(ship, route, time) {
  const fromPlanet = gameState.planets.find(p => p.id === route.from_planet);
  const toPlanet = gameState.planets.find(p => p.id === route.to_planet);
  
  if (!fromPlanet || !toPlanet) return;
  
  const progress = ship.status === 'traveling' ? ship.progress : 0;
  const x = fromPlanet.x + (toPlanet.x - fromPlanet.x) * progress;
  const y = fromPlanet.y + (toPlanet.y - fromPlanet.y) * progress;
  
  ctx.save();
  
  ctx.shadowColor = RESOURCE_COLORS[route.resource];
  ctx.shadowBlur = 10;
  
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  
  const angle = Math.atan2(toPlanet.y - fromPlanet.y, toPlanet.x - fromPlanet.x);
  ctx.translate(x, y);
  ctx.rotate(angle);
  
  ctx.beginPath();
  ctx.moveTo(10, 0);
  ctx.lineTo(-6, -6);
  ctx.lineTo(-3, 0);
  ctx.lineTo(-6, 6);
  ctx.closePath();
  ctx.fill();
  
  if (ship.status === 'traveling') {
    ctx.fillStyle = RESOURCE_COLORS[route.resource] + '80';
    ctx.beginPath();
    ctx.moveTo(-3, 0);
    ctx.lineTo(-12 - Math.random() * 5, -3);
    ctx.lineTo(-12 - Math.random() * 5, 3);
    ctx.closePath();
    ctx.fill();
  }
  
  ctx.restore();
}

function drawResourceBars(planet) {
  const resources = [
    { key: 'metal', name: '金属', value: planet.metal, rate: planet.metal_rate - planet.metal_consume },
    { key: 'crystal', name: '水晶', value: planet.crystal, rate: planet.crystal_rate - planet.crystal_consume },
    { key: 'energy', name: '能源', value: planet.energy, rate: planet.energy_rate - planet.energy_consume }
  ];
  
  resources.forEach((res, i) => {
    const barWidth = 60;
    const barHeight = 6;
    const x = planet.x - barWidth / 2;
    const y = planet.y - 55 - i * 12;
    
    const maxValue = 10000;
    const fillWidth = (res.value / maxValue) * barWidth;
    
    ctx.fillStyle = '#333';
    ctx.fillRect(x, y, barWidth, barHeight);
    
    ctx.fillStyle = RESOURCE_COLORS[res.key];
    ctx.fillRect(x, y, Math.min(fillWidth, barWidth), barHeight);
    
    const rateColor = res.rate >= 0 ? '#00ff00' : '#ff0000';
    ctx.fillStyle = rateColor;
    ctx.font = '10px Arial';
    ctx.textAlign = 'right';
    ctx.fillText((res.rate >= 0 ? '+' : '') + res.rate.toFixed(1), x + barWidth + 5, y + barHeight);
  });
}

function render(time = 0) {
  ctx.fillStyle = '#0a0a1a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  
  drawStars(time);
  drawParticles();
  
  gameState.routes.forEach(route => drawRoute(route, time));
  
  gameState.planets.forEach((planet, index) => {
    drawPlanet(planet, index, time);
    drawResourceBars(planet);
  });
  
  gameState.ships.forEach(ship => {
    const route = gameState.routes.find(r => r.id === ship.route_id);
    if (route && ship.status === 'traveling') {
      drawShip(ship, route, time);
    }
  });
  
  animationId = requestAnimationFrame(render);
}

function drawEditorCanvas() {
  if (!editorCtx) return;
  
  editorCtx.fillStyle = '#0a0a1a';
  editorCtx.fillRect(0, 0, editorCanvas.width, editorCanvas.height);
  
  for (let i = 0; i < 100; i++) {
    editorCtx.fillStyle = `rgba(255, 255, 255, ${Math.random() * 0.5 + 0.2})`;
    editorCtx.beginPath();
    editorCtx.arc(
      Math.random() * editorCanvas.width,
      Math.random() * editorCanvas.height,
      Math.random() * 1.5 + 0.5,
      0, Math.PI * 2
    );
    editorCtx.fill();
  }
  
  editorPlanets.forEach((planet, index) => {
    const color = PLANET_COLORS[index % PLANET_COLORS.length];
    
    const gradient = editorCtx.createRadialGradient(planet.x, planet.y, 0, planet.x, planet.y, 40);
    gradient.addColorStop(0, `${color.main}60`);
    gradient.addColorStop(1, 'transparent');
    editorCtx.fillStyle = gradient;
    editorCtx.beginPath();
    editorCtx.arc(planet.x, planet.y, 40, 0, Math.PI * 2);
    editorCtx.fill();
    
    editorCtx.shadowColor = color.main;
    editorCtx.shadowBlur = 10;
    editorCtx.fillStyle = color.main;
    editorCtx.beginPath();
    editorCtx.arc(planet.x, planet.y, 25, 0, Math.PI * 2);
    editorCtx.fill();
    editorCtx.shadowBlur = 0;
    
    editorCtx.fillStyle = '#fff';
    editorCtx.font = 'bold 12px Arial';
    editorCtx.textAlign = 'center';
    editorCtx.fillText(planet.name, planet.x, planet.y + 45);
    editorCtx.fillText(`⚙️${planet.metal_rate} 💎${planet.crystal_rate} ⚡${planet.energy_rate}`, planet.x, planet.y + 60);
  });
  
  editorCtx.fillStyle = '#666';
  editorCtx.font = '14px Arial';
  editorCtx.textAlign = 'center';
  editorCtx.fillText('点击添加星球，点击已有星球删除', editorCanvas.width / 2, 30);
}

function updateResourcesPanel() {
  const panel = document.getElementById('resourcesPanel');
  panel.innerHTML = '';
  
  gameState.planets.forEach(planet => {
    const div = document.createElement('div');
    div.className = 'resource-item';
    div.innerHTML = `
      <div>
        <div class="planet-name">${planet.name}</div>
        <div class="resource-detail">
          <span class="metal">⚙️ ${Math.floor(planet.metal)}</span>
          <span class="crystal">💎 ${Math.floor(planet.crystal)}</span>
          <span class="energy">⚡ ${Math.floor(planet.energy)}</span>
        </div>
      </div>
    `;
    panel.appendChild(div);
  });
}

function updateTechPanel() {
  const panel = document.getElementById('techPanel');
  panel.innerHTML = '';
  
  gameState.tech.forEach(tech => {
    const info = TECH_INFO[tech.name];
    if (!info) return;
    
    const cost = tech.base_cost * (tech.level + 1);
    const isMaxed = tech.level >= tech.max_level;
    
    const earth = gameState.planets.find(p => p.id === 1);
    const canAfford = earth && earth.metal >= cost && earth.crystal >= cost / 2 && earth.energy >= cost / 2;
    
    const div = document.createElement('div');
    div.className = 'tech-item';
    div.innerHTML = `
      <div class="tech-info">
        <div class="tech-name">${info.name}</div>
        <div class="tech-level">等级: ${tech.level}/${tech.max_level}</div>
        <div class="tech-cost">${isMaxed ? '已满级' : `费用: ${cost}金属, ${cost/2}水晶, ${cost/2}能源`}</div>
      </div>
      <button 
        class="btn btn-primary" 
        ${isMaxed || !canAfford ? 'disabled' : ''}
        data-tech="${tech.name}"
      >
        ${isMaxed ? '已满级' : '升级'}
      </button>
    `;
    panel.appendChild(div);
  });
  
  panel.querySelectorAll('button[data-tech]').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      
      const techName = btn.dataset.tech;
      const originalText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '升级中...';
      
      try {
        const result = await upgradeTech(techName);
        if (result.success) {
          showMessage('科技升级成功！', 'success');
          await fetchGameState();
          updateAllUI();
        } else {
          showMessage(result.error || '升级失败', 'error');
          btn.disabled = false;
          btn.textContent = originalText;
        }
      } catch (err) {
        showMessage('网络错误，请重试', 'error');
        btn.disabled = false;
        btn.textContent = originalText;
      }
    });
  });
}

function updateRoutesPanel() {
  const panel = document.getElementById('routesPanel');
  panel.innerHTML = '';
  
  if (gameState.routes.length === 0) {
    panel.innerHTML = '<p style="color: #888; font-size: 13px;">暂无航线，双击星球创建航线</p>';
    return;
  }
  
  gameState.routes.forEach(route => {
    const fromPlanet = gameState.planets.find(p => p.id === route.from_planet);
    const toPlanet = gameState.planets.find(p => p.id === route.to_planet);
    
    if (!fromPlanet || !toPlanet) return;
    
    const div = document.createElement('div');
    div.className = 'route-item';
    div.innerHTML = `
      <div class="route-info">
        <span style="color: ${RESOURCE_COLORS[route.resource]}">${RESOURCE_NAMES[route.resource]}</span>
        <br>
        ${fromPlanet.name} → ${toPlanet.name}
      </div>
      <div class="route-actions">
        <button class="btn btn-danger" data-route="${route.id}">删除</button>
      </div>
    `;
    panel.appendChild(div);
  });
  
  panel.querySelectorAll('button[data-route]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const routeId = parseInt(btn.dataset.route);
      const result = await deleteRoute(routeId);
      if (result.success) {
        showMessage('航线已删除', 'success');
        await fetchGameState();
        updateAllUI();
      }
    });
  });
}

function updateShipsPanel() {
  const panel = document.getElementById('shipsPanel');
  panel.innerHTML = '';
  
  if (gameState.ships.length === 0) {
    panel.innerHTML = '<p style="color: #888; font-size: 13px;">暂无飞船</p>';
    return;
  }
  
  gameState.ships.forEach(ship => {
    const route = gameState.routes.find(r => r.id === ship.route_id);
    if (!route) return;
    
    const fromPlanet = gameState.planets.find(p => p.id === route.from_planet);
    const toPlanet = gameState.planets.find(p => p.id === route.to_planet);
    
    const statusText = ship.status === 'idle' 
      ? `⏸️ 待命中 (${fromPlanet?.name || '?'})`
      : `🚀 运输中 (${RESOURCE_NAMES[ship.cargo_resource]} x${ship.cargo_amount})`;
    
    const div = document.createElement('div');
    div.className = 'ship-item';
    div.innerHTML = `
      <div class="ship-status">
        飞船 #${ship.id}
        <br>
        ${statusText}
        ${ship.status === 'traveling' ? `
          <div class="ship-progress">
            <div class="ship-progress-bar" style="width: ${ship.progress * 100}%"></div>
          </div>
        ` : ''}
      </div>
    `;
    panel.appendChild(div);
  });
}

function updateEventsPanel() {
  const panel = document.getElementById('eventsPanel');
  panel.innerHTML = '';
  
  if (!gameState.events || gameState.events.length === 0) {
    panel.innerHTML = '<p style="color: #888; font-size: 13px;">暂无事件</p>';
    return;
  }
  
  gameState.events.slice(0, 10).forEach(event => {
    const div = document.createElement('div');
    let className = 'event-item';
    
    if (event.message.includes('摧毁')) className += ' event-destroy';
    else if (event.message.includes('抢走')) className += ' event-steal';
    else if (event.message.includes('获得')) className += ' event-bonus';
    
    div.className = className;
    div.innerHTML = event.message;
    panel.appendChild(div);
  });
}

function updateAlliancesPanel() {
  const panel = document.getElementById('alliancesPanel');
  panel.innerHTML = '';
  
  if (!gameState.alliances || gameState.alliances.length === 0) {
    panel.innerHTML = '<p style="color: #888; font-size: 13px;">暂无联盟，创建或加入一个吧！</p>';
    return;
  }
  
  gameState.alliances.forEach(alliance => {
    const div = document.createElement('div');
    div.className = 'alliance-card';
    
    const upgradeCost = 500 * (alliance.defense_level + 1);
    const earth = gameState.planets.find(p => p.id === 1);
    const canUpgrade = earth && earth.metal >= upgradeCost && alliance.defense_level < 10;
    
    div.innerHTML = `
      <h4>${alliance.name}</h4>
      <p>🛡️ 防御等级: <span class="defense-level">${alliance.defense_level}/10</span></p>
      <p>👥 成员数: <span class="member-count">${alliance.members?.length || 0}</span></p>
      <div class="alliance-actions">
        <button class="btn btn-success" data-join="${alliance.id}">加入</button>
        ${alliance.defense_level < 10 ? `
          <button class="btn btn-primary" data-upgrade="${alliance.id}" ${canUpgrade ? '' : 'disabled'} title="费用: ${upgradeCost}金属">
            升级防御
          </button>
        ` : ''}
      </div>
    `;
    panel.appendChild(div);
  });
  
  panel.querySelectorAll('button[data-join]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const allianceId = btn.dataset.join;
      const result = await joinAlliance(allianceId);
      if (result.success) {
        currentAllianceId = allianceId;
        localStorage.setItem('allianceId', allianceId);
        localStorage.setItem('playerId', result.memberId);
        currentPlayerId = result.memberId;
        showMessage(`成功加入联盟！`, 'success');
        await fetchGameState();
        updateAllUI();
        updateMyAlliancePanel();
      } else {
        showMessage(result.error || '加入失败', 'error');
      }
    });
  });
  
  panel.querySelectorAll('button[data-upgrade]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const allianceId = btn.dataset.upgrade;
      const result = await upgradeAllianceDefense(allianceId);
      if (result.success) {
        showMessage(`联盟防御升级到 ${result.newLevel} 级！`, 'success');
        await fetchGameState();
        updateAllUI();
      } else {
        showMessage(result.error || '升级失败', 'error');
      }
    });
  });
}

function updateMyAlliancePanel() {
  const panel = document.getElementById('myAlliancePanel');
  const infoDiv = document.getElementById('myAllianceInfo');
  
  if (!currentAllianceId) {
    panel.style.display = 'none';
    return;
  }
  
  const myAlliance = gameState.alliances?.find(a => a.id === currentAllianceId);
  
  if (!myAlliance) {
    panel.style.display = 'none';
    return;
  }
  
  panel.style.display = 'block';
  
  const upgradeCost = 500 * (myAlliance.defense_level + 1);
  const earth = gameState.planets.find(p => p.id === 1);
  const canUpgrade = earth && earth.metal >= upgradeCost && myAlliance.defense_level < 10;
  
  infoDiv.innerHTML = `
    <div class="alliance-card">
      <h4>🏛️ ${myAlliance.name}</h4>
      <p>🛡️ 防御等级: <span class="defense-level">${myAlliance.defense_level}/10</span></p>
      <p>👥 成员数: <span class="member-count">${myAlliance.members?.length || 0}</span></p>
      ${myAlliance.defense_level < 10 ? `
        <button class="btn btn-primary" data-upgrade-alliance="${myAlliance.id}" ${canUpgrade ? '' : 'disabled'} title="费用: ${upgradeCost}金属">
          升级防御 (${upgradeCost}金属)
        </button>
      ` : ''}
    </div>
  `;
  
  const upgradeBtn = infoDiv.querySelector('button[data-upgrade-alliance]');
  if (upgradeBtn) {
    upgradeBtn.addEventListener('click', async () => {
      const result = await upgradeAllianceDefense(myAlliance.id);
      if (result.success) {
        showMessage(`联盟防御升级到 ${result.newLevel} 级！`, 'success');
        await fetchGameState();
        updateAllUI();
        updateMyAlliancePanel();
      } else {
        showMessage(result.error || '升级失败', 'error');
      }
    });
  }
}

function updateEditorPlanetsList() {
  const list = document.getElementById('editorPlanetsList');
  if (!list) return;
  
  list.innerHTML = '';
  
  if (editorPlanets.length === 0) {
    list.innerHTML = '<p style="color: #888; font-size: 13px;">点击画布添加星球</p>';
    return;
  }
  
  editorPlanets.forEach((planet, index) => {
    const div = document.createElement('div');
    div.className = 'editor-planet-item';
    div.innerHTML = `
      <span class="planet-name">${planet.name} (⚙️${planet.metal_rate} 💎${planet.crystal_rate} ⚡${planet.energy_rate})</span>
      <button class="btn btn-danger" data-remove="${index}">删除</button>
    `;
    list.appendChild(div);
  });
  
  list.querySelectorAll('button[data-remove]').forEach(btn => {
    btn.addEventListener('click', () => {
      const index = parseInt(btn.dataset.remove);
      editorPlanets.splice(index, 1);
      updateEditorPlanetsList();
      drawEditorCanvas();
    });
  });
}

async function updateCustomMapsPanel() {
  const panel = document.getElementById('customMapsPanel');
  if (!panel) return;
  
  panel.innerHTML = '<p style="color: #888;">加载中...</p>';
  
  try {
    const maps = await fetchCustomMaps();
    
    if (maps.length === 0) {
      panel.innerHTML = `
        <div class="empty-state">
          <h3>🌌 暂无挑战地图</h3>
          <p>去地图编辑器创建你的第一个自定义地图吧！</p>
        </div>
      `;
      return;
    }
    
    panel.innerHTML = `<div class="maps-grid"></div>`;
    const grid = panel.querySelector('.maps-grid');
    
    maps.forEach(map => {
      const mapData = JSON.parse(map.data);
      const planetCount = mapData.planets?.length || 0;
      
      const div = document.createElement('div');
      div.className = 'map-card';
      div.innerHTML = `
        <h3>🗺️ ${map.name}</h3>
        <p class="map-description">${map.description || '暂无描述'}</p>
        <div class="map-info">
          <span>作者: ${map.author || '匿名'}</span>
          <span>🌍 ${planetCount}个星球</span>
          <span class="like-count">❤️ ${map.likes || 0}</span>
        </div>
        <div class="map-actions">
          <button class="btn btn-primary" data-load="${map.id}">开始挑战</button>
          <button class="btn" data-like="${map.id}">点赞</button>
        </div>
      `;
      grid.appendChild(div);
    });
    
    grid.querySelectorAll('button[data-load]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const mapId = btn.dataset.load;
        const result = await loadCustomMap(mapId);
        if (result.success) {
          showMessage(result.message, 'success');
          await fetchGameState();
          updateAllUI();
          document.querySelector('.tab-btn[data-tab="game"]').click();
        } else {
          showMessage(result.error || '加载失败', 'error');
        }
      });
    });
    
    grid.querySelectorAll('button[data-like]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const mapId = btn.dataset.like;
        await likeMap(mapId);
        showMessage('已点赞！', 'success');
        updateCustomMapsPanel();
      });
    });
  } catch (err) {
    panel.innerHTML = '<p style="color: #f5576c;">加载地图失败</p>';
  }
}

function updateAllUI() {
  updateResourcesPanel();
  updateTechPanel();
  updateRoutesPanel();
  updateShipsPanel();
  updateEventsPanel();
  updateAlliancesPanel();
  updateMyAlliancePanel();
}

function showMessage(text, type = 'success') {
  const message = document.getElementById('message');
  message.textContent = text;
  message.className = `message ${type}`;
  
  setTimeout(() => {
    message.classList.add('hidden');
  }, 3000);
}

function getPlanetAtPosition(x, y) {
  return gameState.planets.find(planet => {
    const dx = planet.x - x;
    const dy = planet.y - y;
    return Math.sqrt(dx * dx + dy * dy) <= 35;
  });
}

function setupEventListeners() {
  canvas.addEventListener('dblclick', async (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    
    const planet = getPlanetAtPosition(x, y);
    if (planet) {
      openRouteModal(planet.id);
    }
  });
  
  canvas.addEventListener('click', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    
    const planet = getPlanetAtPosition(x, y);
    if (planet) {
      addParticles(planet.x, planet.y, '255, 255, 255', 5);
    }
  });
  
  document.getElementById('resetBtn').addEventListener('click', async () => {
    if (confirm('确定要重置游戏吗？所有进度将丢失！')) {
      await resetGame();
      await fetchGameState();
      updateAllUI();
      showMessage('游戏已重置', 'success');
    }
  });
  
  document.getElementById('cancelRouteBtn').addEventListener('click', () => {
    document.getElementById('routeModal').classList.add('hidden');
  });
  
  document.getElementById('createRouteBtn').addEventListener('click', async () => {
    const fromPlanet = parseInt(document.getElementById('fromPlanet').value);
    const toPlanet = parseInt(document.getElementById('toPlanet').value);
    const resource = document.getElementById('resourceType').value;
    
    const result = await createRoute(fromPlanet, toPlanet, resource);
    if (result.success) {
      showMessage('航线创建成功！', 'success');
      document.getElementById('routeModal').classList.add('hidden');
      await fetchGameState();
      updateAllUI();
    } else {
      showMessage(result.error || '创建失败', 'error');
    }
  });
  
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      document.getElementById(`${tab}-tab`).classList.add('active');
      
      if (tab === 'editor') {
        setTimeout(() => {
          initEditorCanvas();
          updateEditorPlanetsList();
        }, 100);
      } else if (tab === 'maps') {
        updateCustomMapsPanel();
      }
    });
  });
  
  document.getElementById('createAllianceBtn')?.addEventListener('click', async () => {
    const nameInput = document.getElementById('allianceName');
    const name = nameInput?.value?.trim();
    
    if (!name) {
      showMessage('请输入联盟名称', 'error');
      return;
    }
    
    const result = await createAlliance(name);
    if (result.success) {
      showMessage(`联盟 "${name}" 创建成功！`, 'success');
      currentAllianceId = result.allianceId;
      localStorage.setItem('allianceId', result.allianceId);
      
      await joinAlliance(result.allianceId);
      
      await fetchGameState();
      updateAllUI();
      updateMyAlliancePanel();
      nameInput.value = '';
    } else {
      showMessage(result.error || '创建失败', 'error');
    }
  });
  
  document.getElementById('addPlanetBtn')?.addEventListener('click', () => {
    const name = prompt('输入星球名称:', `星球${editorPlanets.length + 1}`);
    if (name) {
      const x = 100 + Math.random() * 600;
      const y = 100 + Math.random() * 300;
      
      const metalRate = parseFloat(prompt('金属产出速率 (0-10):', '2')) || 2;
      const crystalRate = parseFloat(prompt('水晶产出速率 (0-10):', '1')) || 1;
      const energyRate = parseFloat(prompt('能源产出速率 (0-10):', '2')) || 2;
      
      editorPlanets.push({
        name,
        x,
        y,
        metal: 100,
        crystal: 100,
        energy: 100,
        metal_rate: metalRate,
        crystal_rate: crystalRate,
        energy_rate: energyRate,
        metal_consume: 1,
        crystal_consume: 0.5,
        energy_consume: 1
      });
      
      updateEditorPlanetsList();
      drawEditorCanvas();
    }
  });
  
  document.getElementById('saveMapBtn')?.addEventListener('click', async () => {
    const nameInput = document.getElementById('mapName');
    const descInput = document.getElementById('mapDescription');
    
    if (editorPlanets.length < 2) {
      showMessage('至少需要2个星球才能创建地图', 'error');
      return;
    }
    
    const name = nameInput?.value?.trim();
    if (!name) {
      showMessage('请输入地图名称', 'error');
      return;
    }
    
    const result = await createCustomMap(name, descInput?.value || '', editorPlanets);
    if (result.success) {
      showMessage('地图发布成功！', 'success');
      editorPlanets = [];
      nameInput.value = '';
      if (descInput) descInput.value = '';
      updateEditorPlanetsList();
      drawEditorCanvas();
    } else {
      showMessage(result.error || '发布失败', 'error');
    }
  });
}

function openRouteModal(selectedFromId = null) {
  const modal = document.getElementById('routeModal');
  const fromSelect = document.getElementById('fromPlanet');
  const toSelect = document.getElementById('toPlanet');
  
  fromSelect.innerHTML = '';
  toSelect.innerHTML = '';
  
  gameState.planets.forEach(planet => {
    fromSelect.innerHTML += `<option value="${planet.id}" ${planet.id === selectedFromId ? 'selected' : ''}>${planet.name}</option>`;
    toSelect.innerHTML += `<option value="${planet.id}">${planet.name}</option>`;
  });
  
  if (selectedFromId && toSelect.options.length > 1) {
    toSelect.selectedIndex = (toSelect.selectedIndex + 1) % toSelect.options.length;
  }
  
  modal.classList.remove('hidden');
}

async function gameLoop() {
  try {
    await updateGame();
    updateAllUI();
  } catch (err) {
    console.error('游戏循环错误:', err);
  }
}

async function init() {
  initCanvas();
  
  await fetchGameState();
  updateAllUI();
  
  render();
  
  setInterval(gameLoop, 500);
}

window.addEventListener('resize', () => {
  if (canvas) {
    const container = canvas.parentElement;
    canvas.width = Math.min(container.clientWidth - 40, 900);
    canvas.height = Math.min(container.clientHeight - 40, 650);
    generateStars();
  }
});

init();

/* ============================================================
   CONFIG — Point to live backend when ready.
   Falls back seamlessly to mock data on error.
   ============================================================ */
const API_BASE = "http://127.0.0.1:8000"; // FastAPI local backend server

async function apiGet(path, fallback) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const r = await fetch(API_BASE + path, { signal: controller.signal });
    clearTimeout(timer);
    if (!r.ok) throw new Error("bad status");
    return await r.json();
  } catch (e) {
    return fallback;
  }
}

async function apiPost(path, payload, fallback) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const r = await fetch(API_BASE + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timer);
    if (!r.ok) throw new Error("bad status");
    return await r.json();
  } catch (e) {
    return fallback;
  }
}

/* ============================================================
   MOCK / SEED DATA
   ============================================================ */
let equipment = [
  { id: "EQX1001", type: "Excavator", site: "S003", checkIn: "2025-04-01", checkOut: "2025-04-16", engineHrs: 1.5, idleHrs: 10,  rentalDays: 15, operator: "OP101" },
  { id: "EQX1002", type: "Crane",     site: null,   checkIn: "2025-03-10", checkOut: "2025-03-30", engineHrs: 0,   idleHrs: 11,  rentalDays: 20, operator: null },
  { id: "EQX1003", type: "Bulldozer", site: "S002", checkIn: "2025-02-15", checkOut: "2025-03-11", engineHrs: 7.5, idleHrs: 0.5, rentalDays: 25, operator: "OP203" },
  { id: "EQX1004", type: "Excavator", site: "S004", checkIn: "2025-05-05", checkOut: "2025-05-15", engineHrs: 2,   idleHrs: 9,   rentalDays: 10, operator: "OP106" },
  { id: "EQX1005", type: "Bulldozer", site: "S006", checkIn: "2025-01-01", checkOut: "2025-01-31", engineHrs: 8,   idleHrs: 0,   rentalDays: 30, operator: "OP301" },
  { id: "EQX1006", type: "Grader",    site: "S001", checkIn: "2025-04-05", checkOut: "2025-04-23", engineHrs: 3,   idleHrs: 6,   rentalDays: 18, operator: "OP114" },
  { id: "EQX1007", type: "Excavator", site: null,   checkIn: "2025-03-20", checkOut: "2025-04-01", engineHrs: 0,   idleHrs: 12,  rentalDays: 12, operator: null }
];

function computeStatus(eq) {
  if ((!eq.site || !eq.operator) && eq.engineHrs === 0) return "overdue";       // Unassigned + never run
  if (eq.idleHrs > eq.engineHrs) return "idle-flagged";                         // Idling > working
  return "active";
}

function buildAlertsFromEquipment(list) {
  const alerts = [];
  list.forEach(eq => {
    const status = computeStatus(eq);
    if (status === "overdue") {
      alerts.push({
        id: "AL-" + eq.id,
        severity: "crit",
        title: `${eq.id} unaccounted — 0 engine hours logged`,
        desc: `${eq.type} has no assigned site or operator and shows zero engine hours across a ${eq.rentalDays}-day rental. Likely lost, idle in a yard, or mis-logged.`,
        equipment: eq.id,
        meta: [eq.site ? `SITE ${eq.site}` : "SITE UNASSIGNED", eq.operator ? `OP ${eq.operator}` : "OPERATOR UNASSIGNED", `${eq.rentalDays}d rental`]
      });
    } else if (status === "idle-flagged") {
      alerts.push({
        id: "AL-" + eq.id,
        severity: "warn",
        title: `${eq.id} idling more than it's working`,
        desc: `${eq.type} at ${eq.site || "an unassigned site"} logs ${eq.idleHrs}h idle vs ${eq.engineHrs}h engine per day — a strong under-utilization signal worth reallocating.`,
        equipment: eq.id,
        meta: [`IDLE ${eq.idleHrs}h/day`, `ENGINE ${eq.engineHrs}h/day`, eq.operator ? `OP ${eq.operator}` : "OPERATOR UNASSIGNED"]
      });
    }
  });
  return alerts;
}

function mockForecast() {
  const types = ["Excavator", "Bulldozer", "Crane", "Grader"];
  const weeks = ["Wk 1", "Wk 2", "Wk 3", "Wk 4"];
  const series = {};
  types.forEach((t, i) => {
    series[t] = weeks.map((_, w) => Math.round(4 + i * 1.6 + w * 1.3 + Math.sin(i + w) * 1.5));
  });
  return { weeks, series };
}

function mockSiteUtilization(list) {
  const bySite = {};
  list.forEach(eq => {
    const key = eq.site || "Unassigned";
    if (!bySite[key]) bySite[key] = { engine: 0, idle: 0 };
    bySite[key].engine += eq.engineHrs;
    bySite[key].idle += eq.idleHrs;
  });
  return bySite;
}

/* ============================================================
   STATE
   ============================================================ */
let state = {
  equipment: [],
  alerts: [],
  forecast: null,
  activity: [
    { type: "in",  msg: "EQX1003 checked in at S002", who: "OP203", when: "2d ago" },
    { type: "out", msg: "EQX1005 checked out from S006", who: "OP301", when: "4d ago" }
  ]
};

/* ============================================================
   RENDERERS
   ============================================================ */
function fmtStatus(s) {
  const label = s === "idle-flagged" ? "Idle Flagged" : s.charAt(0).toUpperCase() + s.slice(1);
  return `<span class="status ${s}">${label}</span>`;
}

function renderGauges() {
  const list = state.equipment;
  const total = list.length;
  const active = list.filter(e => computeStatus(e) === "active").length;
  const flagged = list.filter(e => computeStatus(e) === "idle-flagged").length;
  const overdue = list.filter(e => computeStatus(e) === "overdue").length;
  const totalRentalDays = list.reduce((a, e) => a + e.rentalDays, 0);
  const avgUtil = Math.round(100 * list.reduce((a, e) => a + (e.engineHrs / (Math.max(e.engineHrs + e.idleHrs, 0.01))), 0) / Math.max(total, 1));

  document.getElementById("summaryGauges").innerHTML = `
    <div class="gauge"><div class="label">Fleet Size</div><div class="value">${total}<span class="unit">units</span></div><div class="foot">Across ${new Set(list.map(e => e.site).filter(Boolean)).size} active sites</div></div>
    <div class="gauge"><div class="label">Active</div><div class="value moss">${active}<span class="unit">units</span></div><div class="foot">Working within expected range</div></div>
    <div class="gauge"><div class="label">Idle Flagged</div><div class="value amber">${flagged}<span class="unit">units</span></div><div class="foot">Idle time exceeds engine time</div></div>
    <div class="gauge"><div class="label">Overdue / Unaccounted</div><div class="value ember">${overdue}<span class="unit">units</span></div><div class="foot">No site, operator, or usage</div></div>
    <div class="gauge"><div class="label">Avg. Utilization</div><div class="value yellow">${avgUtil}<span class="unit">%</span></div><div class="foot">${totalRentalDays} total rental days</div></div>
  `;
}

function renderAssetsTable() {
  const rows = state.equipment.map(eq => {
    const status = computeStatus(eq);
    const util = Math.round(100 * eq.engineHrs / Math.max(eq.engineHrs + eq.idleHrs, 0.01));
    return `
      <tr>
        <td class="eqid">${eq.id}</td>
        <td>${eq.type}</td>
        <td class="mono ${!eq.site ? 'dim' : ''}">${eq.site || "— UNASSIGNED —"}</td>
        <td>${fmtStatus(status)}</td>
        <td class="mono-cell">${eq.engineHrs}h</td>
        <td class="mono-cell">${eq.idleHrs}h</td>
        <td>
          <div class="bar-cell">
            <div class="bar-track"><div class="bar-fill" style="width:${util}%; background:${status === 'overdue' ? 'var(--ember)' : status === 'idle-flagged' ? 'var(--amber)' : 'var(--moss)'}"></div></div>
            <span class="mono-cell">${util}%</span>
          </div>
        </td>
        <td class="mono ${!eq.operator ? 'dim' : ''}">${eq.operator || "— NONE —"}</td>
        <td>${eq.rentalDays}d</td>
      </tr>`;
  }).join("");

  document.getElementById("assetsTableWrap").innerHTML = `
    <table>
      <thead><tr>
        <th>Equipment</th><th>Type</th><th>Site</th><th>Status</th>
        <th>Engine Hrs/Day</th><th>Idle Hrs/Day</th><th>Utilization</th><th>Last Operator</th><th>Rental Days</th>
      </tr></thead>
      <tbody>${rows || `<tr><td colspan="9"><div class="empty">No equipment records.</div></td></tr>`}</tbody>
    </table>
  `;

  document.getElementById("assetsCardWrap").innerHTML = `
    <div class="cardgrid">
      ${state.equipment.map(eq => {
        const status = computeStatus(eq);
        return `
        <div class="eqcard">
          <div class="top">
            <div>
              <div class="type">${eq.type}</div>
              <div class="id">${eq.id}</div>
            </div>
            ${fmtStatus(status)}
          </div>
          <div class="rows">
            <div>Site &nbsp; <b>${eq.site || "UNASSIGNED"}</b></div>
            <div>Operator &nbsp; <b>${eq.operator || "NONE"}</b></div>
            <div>Engine / Idle &nbsp; <b>${eq.engineHrs}h / ${eq.idleHrs}h</b> per day</div>
            <div>Rental &nbsp; <b>${eq.rentalDays} days</b></div>
          </div>
        </div>`;
      }).join("")}
    </div>
  `;
}

function renderCheckinForm() {
  document.getElementById("fEquipment").innerHTML = state.equipment.map(eq => `<option value="${eq.id}">${eq.id} — ${eq.type}</option>`).join("");
}

function renderActivity() {
  document.getElementById("activityFeed").innerHTML = state.activity.map(a => `
    <div class="activity-item">
      <span class="tag ${a.type}">${a.type === 'in' ? 'Check-In' : 'Check-Out'}</span>
      <div class="msg">${a.msg}<div class="who">Operator ${a.who}</div></div>
      <div class="when">${a.when}</div>
    </div>
  `).join("");
}

function renderAlerts() {
  const list = state.alerts;
  document.getElementById("navAlertCount").textContent = list.length;
  document.getElementById("alertList").innerHTML = list.length ? list.map(a => `
    <div class="alertcard ${a.severity}">
      <div class="aicon">${a.severity === 'crit' ? '⛔' : '⚠'}</div>
      <div class="body">
        <div class="head"><div class="title">${a.title}</div><div class="time">Flagged from historical log</div></div>
        <div class="desc">${a.desc}</div>
        <div class="meta">${a.meta.map(m => `<span>${m}</span>`).join("")}</div>
      </div>
    </div>
  `).join("") : `<div class="empty">No anomalies detected — fleet looks healthy.</div>`;
}

let forecastChartRef, siteChartRef;
function renderForecastChart() {
  const f = state.forecast;
  const ctx = document.getElementById("forecastChart");
  if (forecastChartRef) forecastChartRef.destroy();
  const colors = ["#FFC423", "#4FAE6D", "#F2A93C", "#FF4E32"];
  forecastChartRef = new Chart(ctx, {
    type: "line",
    data: {
      labels: f.weeks,
      datasets: Object.keys(f.series).map((type, i) => ({
        label: type,
        data: f.series[type],
        borderColor: colors[i % colors.length],
        backgroundColor: colors[i % colors.length] + "22",
        tension: 0.35,
        fill: true,
        pointRadius: 3,
        pointBackgroundColor: colors[i % colors.length],
      }))
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { labels: { color: "#EDEBE3", font: { family: "IBM Plex Mono", size: 11 } } } },
      scales: {
        x: { ticks: { color: "#93969C", font: { family: "IBM Plex Mono", size: 10.5 } }, grid: { color: "#34373D" } },
        y: { ticks: { color: "#93969C", font: { family: "IBM Plex Mono", size: 10.5 } }, grid: { color: "#34373D" }, title: { display: true, text: "Predicted units needed", color: "#93969C", font: { size: 11 } } }
      }
    }
  });

  const util = mockSiteUtilization(state.equipment);
  const sites = Object.keys(util);
  const ctx2 = document.getElementById("siteChart");
  if (siteChartRef) siteChartRef.destroy();
  siteChartRef = new Chart(ctx2, {
    type: "bar",
    data: {
      labels: sites,
      datasets: [
        { label: "Engine Hrs/Day", data: sites.map(s => util[s].engine), backgroundColor: "#FFC423" },
        { label: "Idle Hrs/Day", data: sites.map(s => util[s].idle), backgroundColor: "#3A3D42" }
      ]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { labels: { color: "#EDEBE3", font: { family: "IBM Plex Mono", size: 11 } } } },
      scales: {
        x: { stacked: true, ticks: { color: "#93969C", font: { family: "IBM Plex Mono", size: 10.5 } }, grid: { display: false } },
        y: { stacked: true, ticks: { color: "#93969C", font: { family: "IBM Plex Mono", size: 10.5 } }, grid: { color: "#34373D" } }
      }
    }
  });

  document.getElementById("prepositionList").innerHTML = Object.keys(f.series).map(type => {
    const trend = f.series[type];
    const delta = trend[trend.length - 1] - trend[0];
    return `
      <div style="display:flex; justify-content:space-between; align-items:center; padding:10px 12px; background:var(--panel-2); border-radius:6px; border:1px solid var(--line);">
        <div>
          <div style="font-weight:600; font-size:13px;">${type}</div>
          <div style="font-size:11.5px; color:var(--muted);">Wk4 projected demand: ${trend[trend.length - 1]} units</div>
        </div>
        <div class="mono-cell" style="color:${delta >= 0 ? 'var(--moss)' : 'var(--ember)'}; font-weight:600;">${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta)}</div>
      </div>`;
  }).join("");
}

function renderAll() {
  renderGauges();
  renderAssetsTable();
  renderCheckinForm();
  renderActivity();
  renderAlerts();
  renderForecastChart();
}

/* ============================================================
   NAV & CONTROLS
   ============================================================ */
const titles = {
  assets: ["Asset Dashboard", "Live status across every rented unit, pulled from /equipment"],
  checkinout: ["Check-In / Check-Out", "Simulated QR / RFID entry — writes to /checkin and /checkout"],
  alerts: ["Alerts", "Anomalies surfaced from historical usage — long idle hours, unassigned equipment"],
  forecast: ["Demand Forecast", "Projected equipment demand per site, pulled from /forecast"]
};

document.querySelectorAll(".nav button").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav button").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
    document.getElementById("view-" + btn.dataset.view).classList.add("active");
    document.getElementById("pageTitle").textContent = titles[btn.dataset.view][0];
    document.getElementById("pageSub").textContent = titles[btn.dataset.view][1];
  });
});

document.getElementById("toggleTable").addEventListener("click", () => {
  document.getElementById("assetsTableWrap").style.display = "";
  document.getElementById("assetsCardWrap").style.display = "none";
  document.getElementById("toggleTable").classList.add("active-toggle");
  document.getElementById("toggleCards").classList.remove("active-toggle");
});

document.getElementById("toggleCards").addEventListener("click", () => {
  document.getElementById("assetsTableWrap").style.display = "none";
  document.getElementById("assetsCardWrap").style.display = "";
  document.getElementById("toggleCards").classList.add("active-toggle");
  document.getElementById("toggleTable").classList.remove("active-toggle");
});

/* ============================================================
   CHECK-IN / CHECK-OUT SIMULATION
   ============================================================ */
const scanBox = document.getElementById("scanBox");
scanBox.addEventListener("click", () => {
  scanBox.classList.add("scanning");
  document.getElementById("scanTxt").textContent = "Scanning…";
  setTimeout(() => {
    const eq = state.equipment[Math.floor(Math.random() * state.equipment.length)];
    document.getElementById("fEquipment").value = eq.id;
    document.getElementById("fSite").value = eq.site || "";
    document.getElementById("fOperator").value = eq.operator || "";
    document.getElementById("scanTxt").textContent = `Scanned tag — ${eq.id}`;
    scanBox.classList.remove("scanning");
  }, 900);
});

function logActivity(type, eqId, operator) {
  state.activity.unshift({
    type,
    msg: `${eqId} checked ${type === 'in' ? 'in' : 'out'}${document.getElementById("fSite").value ? ' at ' + document.getElementById("fSite").value : ''}`,
    who: operator || "—",
    when: "just now"
  });
  state.activity = state.activity.slice(0, 8);
  renderActivity();
}

document.getElementById("btnCheckIn").addEventListener("click", async () => {
  const eqId = document.getElementById("fEquipment").value;
  const operator = document.getElementById("fOperator").value.trim();
  const site = document.getElementById("fSite").value.trim();
  await apiPost("/checkin", { equipmentId: eqId, operatorId: operator, siteId: site }, null);
  const eq = state.equipment.find(e => e.id === eqId);
  if (eq) { eq.site = site || eq.site; eq.operator = operator || eq.operator; }
  logActivity("in", eqId, operator);
  renderGauges();
  renderAssetsTable();
});

document.getElementById("btnCheckOut").addEventListener("click", async () => {
  const eqId = document.getElementById("fEquipment").value;
  const operator = document.getElementById("fOperator").value.trim();
  await apiPost("/checkout", { equipmentId: eqId, operatorId: operator }, null);
  logActivity("out", eqId, operator);
  renderGauges();
  renderAssetsTable();
});

/* ============================================================
   BOOT
   ============================================================ */
async function boot() {
  const [eqData, alertsData, forecastData] = await Promise.all([
    apiGet("/equipment", null),
    apiGet("/alerts", null),
    apiGet("/forecast", null)
  ]);
  state.equipment = eqData || equipment;
  state.alerts = alertsData || buildAlertsFromEquipment(state.equipment);
  state.forecast = forecastData || mockForecast();

  const isConnected = eqData !== null;
  document.getElementById("apiModeLabel").textContent = isConnected ? "LIVE API" : "MOCK DATA";

  renderAll();

  setInterval(() => { document.getElementById("syncClock").textContent = "just now"; }, 15000);
}

boot();
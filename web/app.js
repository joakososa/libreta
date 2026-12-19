// Libreta PWA. Plain JS, no build step (ADR-0003). Specs: docs/specs/cards.md (CARD-*), docs/specs/views.md
// (VIEW-*), docs/specs/projects.md (PRJ-*), docs/specs/capture.md (CAP-*).
// - Cards come from /api/cards (behind Cloudflare Access), refreshed on open and whenever the app comes back to
//   the front (ADR-0009). Not live.
// - Own changes show at once and are sent with the version they read; a 409 means "changed elsewhere" (ADR-0005).
// - New cards written offline wait in a local queue and are sent when the connection returns (ADR-0007).
// Identifiers are in English; text shown to the user is in Spanish (ADR-0010).

const $ = (selector) => document.querySelector(selector);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const CACHE_KEY = "libreta.cards";
const PENDING_KEY = "libreta.pending";
const TAB_KEY = "libreta.tab";
const PROJECTS_KEY = "libreta.projects";
const PENDING_PROJECTS_KEY = "libreta.pendingProjects"; // projects created offline (CAP-08)
const SHARE_KEY = "libreta.lastShare";
const TZ = "America/Argentina/Buenos_Aires"; // CARD-11: dates follow Argentina time
const ARCHIVE_SHOWN = 40; // VIEW-12
const STATE_LABEL = {
  inbox: "Inbox",
  week: "Esta semana",
  backlog: "Pila",
  reference: "Referencia",
  done: "Hecho",
  discarded: "Descartado",
};
const MOVED_TO = { week: "Esta semana", backlog: "la Pila", reference: "Referencias", inbox: "el Inbox" };
const ADD_TO = { inbox: "el Inbox", hoy: "Hoy", semana: "Esta semana", pila: "la Pila", referencias: "Referencias" };
const TABS = ["inbox", "hoy", "semana", "pila", "proyectos", "reporte", "referencias", "archivo"];
// The API's palette (src/projects.ts), named in Spanish; CSS gives each one a light and a dark shade.
const COLOR_LABEL = {
  red: "Rojo",
  orange: "Naranja",
  amber: "Ámbar",
  green: "Verde",
  teal: "Verde azulado",
  cyan: "Celeste",
  blue: "Azul",
  indigo: "Índigo",
  purple: "Violeta",
  pink: "Rosa",
};

let cards = [];
let projects = [];
let tab = "inbox";
let openProject = null; // id of the project whose page is open in Proyectos (PRJ-11)
let projectForm = null; // { id } editing a project, or { parentId } creating a sub-project
let archivedOpen = false; // the "Archivados" list in Proyectos is unfolded (PRJ-12)
let completedOpen = false; // the "Completados" list in Proyectos is unfolded (PRJ-32)
let completing = null; // id of the project whose "Completar" is asking about its open cards (PRJ-30)
let badge = null; // the projects counter's list is open: "hover" or "click" (PRJ-14)
let pilaFilter = null; // PRJ-34: the Pila shows only this project's subtree ("" = cards without a project); kept until the app closes
let query = "";
let editing = null; // id of the card open in the full editor
let otherDay = null; // id of the card whose day selector shows the calendar ("Otra fecha…", CARD-33)
let reportWeek = null; // Monday of the week the Reporte tab shows; null = the current week (REP-02)
let discardAsk = null; // id of the repeating card asking "Saltear esta" or "Terminar repetición" (CARD-40)
let inline = null; // { id, field } being edited in place
let picking = null; // id of the card whose project is being chosen in the sheet (PRJ-27)
let drag = null;
let dirty = false; // a refresh arrived while editing or dragging (VIEW-15)
let loading = false;
let netDown = false; // the last request found no network (CAP-07)
let queuedOffline = false; // something written down is waiting for the network (CAP-06)
const isOffline = () => !navigator.onLine || netDown;
const chains = {}; // writes to the same card go one after the other, each with the latest version

// ---------- dates (Argentina time) ----------

const isoFormat = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const isoDay = (date) => isoFormat.format(date); // YYYY-MM-DD in Argentina
const todayISO = () => isoDay(new Date());
const toUTC = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const addDays = (iso, n) => new Date(toUTC(iso) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (fromIso, toIso) => Math.round((toUTC(toIso) - toUTC(fromIso)) / 86400000);
const DAY_NAMES = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const weekday = (iso) => new Date(toUTC(iso)).getUTCDay();
const shortDate = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const fmtShort = (iso) => shortDate.format(new Date(toUTC(iso))).replace(/\./g, "").replace(/,/g, "");

/** The next 7 days, today included, labelled as the day selector shows them (CARD-11). */
function rolling() {
  const today = todayISO();
  return Array.from({ length: 7 }, (_, k) => {
    const iso = addDays(today, k);
    const name = `${DAY_NAMES[weekday(iso)]} ${Number(iso.slice(8))}`;
    return { iso, label: name + (k === 0 ? " · hoy" : k === 1 ? " · mañana" : "") };
  });
}

/** "15 ene": a date in the scheduled chip and the toasts (CARD-33). */
const dayMonthFormat = new Intl.DateTimeFormat("es-AR", { timeZone: "UTC", day: "numeric", month: "short" });
const dayMonth = (iso) => dayMonthFormat.format(new Date(toUTC(iso))).replace(/\./g, "");

/** CARD-26: a day within the next 7 days (or passed) is this week's; a later one is scheduled in the Pila. */
const isFar = (iso) => iso > addDays(todayISO(), 6);

// ---------- repeating cards (CARD-37 to CARD-41) ----------

const WD_NAMES = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const WD_SHORT = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];
const WD_PLURAL = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábados", "domingos"];
/** ISO weekday: 1 = Monday … 7 = Sunday. */
const isoWeekday = (iso) => weekday(iso) || 7;

/** `day` of the month `months` after the month of `iso`, or that month's last day (CARD-42). */
function monthDate(iso, months, day) {
  const [y, m] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(day, last))).toISOString().slice(0, 10);
}

/** CARD-37: the first date the rule gives from today on, to fill an empty "Día". */
function firstOccurrence(rule, today = todayISO()) {
  if (rule.unit === "week") {
    for (let k = 0; k < 7; k++) if (rule.weekdays.includes(isoWeekday(addDays(today, k)))) return addDays(today, k);
  }
  if (rule.unit === "month") {
    const here = monthDate(today, 0, rule.monthDay);
    return here >= today ? here : monthDate(today, 1, rule.monthDay);
  }
  return today;
}

/** CARD-38: "↻ todos los lunes", "↻ cada 2 semanas (lun, jue)", "↻ todos los 1°", "↻ cada 3 días", "↻ todos los años". */
function repeatLabel(rule) {
  const n = rule.every;
  const ordinal = (d) => (d === 1 ? "1°" : String(d));
  switch (rule.unit) {
    case "day":
      return n === 1 ? "↻ todos los días" : `↻ cada ${n} días`;
    case "week": {
      const days = rule.weekdays.map((d) => WD_SHORT[d - 1]).join(", ");
      if (n === 1) return rule.weekdays.length === 1 ? `↻ todos los ${WD_PLURAL[rule.weekdays[0] - 1]}` : `↻ cada semana (${days})`;
      return `↻ cada ${n} semanas (${days})`;
    }
    case "month":
      return n === 1 ? `↻ todos los ${ordinal(rule.monthDay)}` : `↻ cada ${n} meses (el ${ordinal(rule.monthDay)})`;
    default:
      return n === 1 ? "↻ todos los años" : `↻ cada ${n} años`;
  }
}

/** The editor's "Repetir" fields (CARD-37). */
function repeatFields(card) {
  const r = card.repeat;
  const unit = r?.unit ?? "";
  const options = [
    ["", "No se repite"],
    ["day", "Cada N días"],
    ["week", "Cada N semanas"],
    ["month", "Cada N meses"],
    ["year", "Cada año"],
  ];
  const show = (want) => (want.includes(unit) ? "" : " hidden");
  return `<label>Repetir<select name="repeatUnit" aria-label="Repetir" data-rp>${options
      .map(([v, l]) => `<option value="${v}" ${unit === v ? "selected" : ""}>${esc(l)}</option>`)
      .join("")}</select></label>
    <label data-rp-show="day week month year"${show(["day", "week", "month", "year"])}>Cada<input type="number" name="repeatEvery" min="1" max="99" value="${r?.every ?? 1}" data-rp></label>
    <fieldset class="full weekdays" data-rp-show="week"${show(["week"])}><legend>Qué días</legend>${WD_NAMES.map(
      (name, k) =>
        `<label class="wd"><input type="checkbox" name="repeatWd" value="${k + 1}" aria-label="${name}" data-rp ${r?.weekdays?.includes(k + 1) ? "checked" : ""}><span>${WD_SHORT[k]}</span></label>`,
    ).join("")}</fieldset>
    <label data-rp-show="month"${show(["month"])}>Todos los<input type="number" name="repeatMonthDay" min="1" max="31" value="${r?.monthDay ?? ""}" data-rp></label>`;
}

/** The rule the editor's "Repetir" fields describe, or null; `undefined` while it is incomplete. */
function readRepeat(form) {
  const f = form.elements;
  const unit = f.repeatUnit.value;
  if (!unit) return null;
  const rule = { every: Number(f.repeatEvery.value) || 1, unit };
  if (unit === "week") {
    rule.weekdays = [...form.querySelectorAll('input[name="repeatWd"]:checked')].map((x) => Number(x.value));
    if (!rule.weekdays.length) return undefined;
  }
  if (unit === "month") {
    rule.monthDay = Number(f.repeatMonthDay.value);
    if (!(rule.monthDay >= 1 && rule.monthDay <= 31)) return undefined;
  }
  return rule;
}

/** CARD-37: a change in "Repetir" shows its fields, fills sensible defaults and, while "Día" is empty or was
 * filled by the editor, fills it with the first date the rule gives. */
function repeatChanged(form, changed) {
  const f = form.elements;
  const unit = f.repeatUnit.value;
  for (const el of form.querySelectorAll("[data-rp-show]")) el.hidden = !el.dataset.rpShow.split(" ").includes(unit);
  const base = f.day.value || todayISO();
  if (changed === f.repeatUnit) {
    if (unit === "week" && !form.querySelector('input[name="repeatWd"]:checked')) {
      form.querySelector(`input[name="repeatWd"][value="${isoWeekday(base)}"]`).checked = true;
    }
    if (unit === "month" && !f.repeatMonthDay.value) f.repeatMonthDay.value = String(Number(base.slice(8)));
  }
  const rule = readRepeat(form);
  if (rule && (!f.day.value || form.dataset.autoDay === "1")) {
    f.day.value = firstOccurrence(rule);
    form.dataset.autoDay = "1";
  }
}

function dayLabel(iso) {
  const r = rolling().find((x) => x.iso === iso);
  return r ? r.label : `${DAY_NAMES[weekday(iso)]} ${Number(iso.slice(8))}`;
}

// ---------- local storage (best effort: it can be unavailable or cleared) ----------

function readLocal(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocal(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

const pending = () => readLocal(PENDING_KEY, []);
const savePending = (value) => writeLocal(PENDING_KEY, value);
const pendingProjects = () => readLocal(PENDING_PROJECTS_KEY, []);
const savePendingProjects = (value) => writeLocal(PENDING_PROJECTS_KEY, value);
const saveCache = () => writeLocal(CACHE_KEY, cards);
const saveProjects = () => writeLocal(PROJECTS_KEY, projects);

// ---------- API ----------

class SessionExpired extends Error {}
class Offline extends Error {}

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: "same-origin",
      redirect: "manual", // Access answers an expired session with a redirect to its login page
    });
  } catch {
    netDown = true;
    throw new Offline();
  }
  netDown = false;
  if (res.type === "opaqueredirect" || res.status === 401 || res.status === 403) throw new SessionExpired();
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

// ---------- notices and toasts ----------

function showNotice(text, action) {
  $("#notice-text").textContent = text;
  const button = $("#notice-action");
  button.hidden = !action;
  if (action) {
    button.textContent = action.label;
    button.onclick = action.run;
  }
  $("#notice").hidden = false;
}

const clearNotice = () => ($("#notice").hidden = true);

function handleError(error) {
  if (error instanceof SessionExpired) {
    showNotice("Tu sesión venció.", { label: "Entrar de nuevo", run: () => location.reload() });
  } else if (error instanceof Offline) {
    showNotice("Sin conexión. Lo nuevo se guarda acá y se envía cuando vuelva la señal.");
  } else {
    showNotice("Algo salió mal. Probá de nuevo.");
    console.error(error);
  }
}

function toast(message, action, html = false) {
  const t = $("#toast");
  t.innerHTML = `<span>${html ? message : esc(message)}</span>`;
  if (action) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = action.label;
    b.addEventListener("click", () => {
      t.hidden = true;
      action.run();
    });
    t.appendChild(b);
  }
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), action ? 6000 : 2600);
}

// ---------- reading cards ----------

const find = (id) => cards.find((c) => c.id === id);
const hasPos = (c) => typeof c.position === "number";
/** Manual order first (CARD-21); cards without a place go after, in the section's own order. */
const byPosition = (fallback) => (a, b) =>
  (hasPos(a) ? 0 : 1) - (hasPos(b) ? 0 : 1) || (hasPos(a) && hasPos(b) ? a.position - b.position : 0) || fallback(a, b);
const oldest = (a, b) => String(a.stateSince).localeCompare(String(b.stateSince)) || String(a.createdAt).localeCompare(String(b.createdAt));
const newest = (a, b) => oldest(b, a);
const byDay = (a, b) => String(a.day).localeCompare(String(b.day)) || oldest(a, b);
const byDue = (a, b) => String(a.dueDate).localeCompare(String(b.dueDate)) || oldest(a, b);
const byTime = (a, b) => String(a.time).localeCompare(String(b.time)) || oldest(a, b);

const isOverdue = (c) => c.state === "week" && c.day && c.day < todayISO();
const isToday = (c) => c.state === "week" && c.day === todayISO();
const inHoy = (c) => isOverdue(c) || isToday(c);
const active = (c) => c.state === "inbox" || c.state === "week" || c.state === "backlog";
/** CARD-24: due within 7 days (or overdue) and still without a day. */
const needsDay = (c) => active(c) && c.dueDate && !c.day && daysBetween(todayISO(), c.dueDate) <= 7;

const siteName = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// ---------- reading projects (PRJ-*) ----------

const findProject = (id) => (id ? projects.find((p) => p.id === id) : undefined);
const byName = (a, b) => a.name.localeCompare(b.name, "es", { sensitivity: "base" });

/** The project and its parents, top level first. */
function lineage(project) {
  const out = [];
  for (let p = project; p && out.length < 50 && !out.includes(p); p = findProject(p.parentId)) out.unshift(p);
  return out;
}
const pathOf = (p) => lineage(p).map((x) => x.name);
const topOf = (p) => lineage(p)[0];
/** PRJ-03: a project without a colour shows its parent's, and so on up. */
const colorOf = (p) => [...lineage(p)].reverse().find((x) => x.color)?.color ?? null;
/** Archived or completed, or inside such a project (PRJ-12, PRJ-32): out of the lists, counters and the sheet. */
const hiddenProject = (p) => lineage(p).some((x) => x.archivedAt || x.completedAt);
const archivedProject = (p) => lineage(p).some((x) => x.archivedAt);
/** PRJ-29: a maintenance project (and everything in it) never ends. */
const isMaint = (p) => (p.kind ?? topOf(p)?.kind) === "maintenance";
const hasPlace = (p) => typeof p.position === "number";
/** PRJ-28: priority order among siblings (no place last), maintenance after, then alphabetical. */
const bySibling = (a, b) =>
  (isMaint(a) ? 1 : 0) - (isMaint(b) ? 1 : 0) ||
  (hasPlace(a) ? 0 : 1) - (hasPlace(b) ? 0 : 1) ||
  (hasPlace(a) && hasPlace(b) ? a.position - b.position : 0) ||
  byName(a, b);
/** Active projects right below `id`, plus the ones created offline and not sent yet (CAP-08). */
const childrenOf = (id) =>
  [
    ...projects.filter((p) => p.parentId === id && !p.archivedAt && !p.completedAt),
    ...pendingProjects()
      .filter((p) => (p.parentId ?? null) === id && !findProject(p.id))
      .map((p) => ({ ...p, description: "", color: null, archivedAt: null, pending: true })),
  ].sort(bySibling);

/** The project and everything below it, archived or not. */
function subtree(id) {
  const ids = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of projects) if (p.parentId && ids.has(p.parentId) && !ids.has(p.id)) ids.add(p.id), (grew = true);
  }
  return ids;
}

/** Active projects below `parentId` (or all, from the top) as a tree: parent first, in priority order at each level. */
function tree(parentId = null, depth = 0) {
  return childrenOf(parentId).flatMap((p) => [{ project: p, depth }, ...tree(p.id, depth + 1)]);
}

const inProject = (p) => {
  const ids = subtree(p.id);
  return cards.filter((c) => c.projectId && ids.has(c.projectId));
};
/** PRJ-08: done cards of the project and of all its sub-projects. */
const doneCount = (p) => inProject(p).filter((c) => c.state === "done").length;
/** PRJ-10: open tasks, this week and Pila, sub-projects included. */
const openCount = (p) => inProject(p).filter((c) => c.state === "week" || c.state === "backlog").length;

// ---------- rendering ----------

const ICON = {
  up: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10l4-4 4 4"/></svg>`,
  down: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>`,
  wrench: `<svg class="wrench" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.2 2.2a3.4 3.4 0 0 0-4 4.4L2.3 10.5a1.5 1.5 0 0 0 2.1 2.1l3.9-3.9a3.4 3.4 0 0 0 4.4-4L10.6 6.8 9.2 5.4z"/></svg>`,
  grip: `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="6" cy="3.5" r="1.3"/><circle cx="10" cy="3.5" r="1.3"/><circle cx="6" cy="8" r="1.3"/><circle cx="10" cy="8" r="1.3"/><circle cx="6" cy="12.5" r="1.3"/><circle cx="10" cy="12.5" r="1.3"/></svg>`,
};

const dot = (p) => `<span class="dot" style="background: var(--pc-${colorOf(p) ?? "none"})" aria-hidden="true"></span>`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** PRJ-29: the wrench before a maintenance project's name (an icon, not an emoji). */
const wrench = (p) => (isMaint(p) ? ICON.wrench : "");
const completedDay = (iso) =>
  new Intl.DateTimeFormat("es-AR", { timeZone: TZ, day: "numeric", month: "short" }).format(new Date(iso)).replace(".", "");

/**
 * A row of projects (PRJ-10, PRJ-11): place, colour, name, star, open tasks; tapping it opens the project.
 * With a group, the rail of PRJ-28 reorders it among its siblings.
 */
function projectRow(p, depth, { group = null, rank = null } = {}) {
  if (p.pending) {
    // CAP-08: shown at once, but it cannot be opened until the server has it.
    return `<div class="prow pending" data-depth="${depth}" style="--depth: ${depth}">${dot(p)}<span class="pname">${esc(p.name)}</span><span class="chip">Pendiente de envío</span></div>`;
  }
  const open = openCount(p);
  const row = `<button type="button" class="prow" data-project="${esc(p.id)}" data-depth="${depth}" style="--depth: ${depth}">
    ${rank ? `<span class="prank">#${rank}</span>` : ""}${dot(p)}${wrench(p)}<span class="pname">${esc(p.name)}</span>
    <span class="star" title="Tareas hechas">★ ${doneCount(p)}</span>
    <span class="open">${open ? plural(open, "abierta", "abiertas") : ""}</span>
  </button>`;
  if (!group || isOffline()) return row;
  const id = esc(p.id);
  return `<div class="pitem sortable" data-group="${esc(group)}" data-item="${id}">${row}<div class="rail">
      <button type="button" data-act="up" data-id="${id}" aria-label="Subir">${ICON.up}</button>
      <button type="button" class="grip" data-grip="${id}" aria-label="Arrastrar para reordenar" title="Arrastrá para reordenar">${ICON.grip}</button>
      <button type="button" data-act="down" data-id="${id}" aria-label="Bajar">${ICON.down}</button>
    </div></div>`;
}

/** PRJ-06: active projects as a tree, plus the card's own project if it is archived. */
function projectOptions(selectedId) {
  const own = findProject(selectedId);
  const list = tree().map(({ project }) => project).filter((p) => !p.pending);
  const extra = own && hiddenProject(own) ? [own] : [];
  const note = (p) => (!extra.includes(p) ? "" : archivedProject(p) ? " (archivado)" : " (completado)");
  return (
    `<option value="">Sin proyecto</option>` +
    [...list, ...extra]
      .map(
        (p) =>
          `<option value="${esc(p.id)}" ${p.id === selectedId ? "selected" : ""}>${esc(pathOf(p).join(" › "))}${note(p)}</option>`,
      )
      .join("")
  );
}

/** PRJ-07: the project's path in its colour; shortened in the middle by fitChips() when it does not fit. */
function projectChip(card) {
  const p = findProject(card.projectId);
  // PRJ-27: open cards and references can get a project in one tap; done and discarded ones keep theirs.
  const canPick = ["inbox", "week", "backlog", "reference"].includes(card.state) && !card.pending;
  const off = isOffline() ? " disabled" : ""; // CAP-07
  if (!p) {
    return canPick
      ? `<button type="button" class="chip pick-add" data-act="pick" data-id="${esc(card.id)}"${off}>+ proyecto</button>`
      : "";
  }
  const path = pathOf(p);
  const chip = `<button type="button" class="chip project" data-chip="project" data-project="${esc(p.id)}" data-path="${esc(JSON.stringify(path))}" title="${esc(path.join(" › "))}" style="--pc: var(--pc-${colorOf(p) ?? "none"})">${wrench(p)}<span class="ctext">${esc(path.join(" › "))}</span></button>`;
  if (!canPick) return chip;
  return `<span class="pchip-row">${chip}<button type="button" class="chip pick-more" data-act="pick" data-id="${esc(card.id)}" aria-label="Cambiar proyecto" title="Cambiar proyecto" style="--pc: var(--pc-${colorOf(p) ?? "none"})"${off}>▾</button></span>`;
}

function fitChips() {
  for (const chip of document.querySelectorAll('#view [data-chip="project"]')) {
    const path = JSON.parse(chip.dataset.path);
    if (path.length > 2 && chip.scrollWidth > chip.clientWidth) {
      chip.querySelector(".ctext").textContent = `${path[0]} › … › ${path[path.length - 1]}`;
    }
  }
}

/** CARD-11 / CARD-33: the next 7 days, the card's own later date if it is scheduled, and "Otra fecha…", which
 * swaps the selector for a calendar. */
function daySelect(card, placeholder) {
  const off = isOffline() ? " disabled" : "";
  if (otherDay === card.id) {
    return `<input type="date" class="other-day" data-act="otherday" data-id="${esc(card.id)}" min="${todayISO()}" aria-label="Otra fecha"${off}>`;
  }
  const none = card.state === "week" ? "Sin día" : placeholder;
  const scheduled = card.day && isFar(card.day);
  // CARD-42: a repeating card needs its day, so "Sin día" is not offered for it.
  const noneOption = card.repeat && card.state === "week" ? "" : `<option value="">${esc(none)}</option>`;
  return `<select data-act="day" data-id="${esc(card.id)}" aria-label="Día"${off}>
    ${noneOption}
    ${rolling()
      .map((r) => `<option value="${r.iso}" ${card.day === r.iso ? "selected" : ""}>${esc(r.label)}</option>`)
      .join("")}
    ${scheduled ? `<option value="${esc(card.day)}" selected>para el ${esc(dayMonth(card.day))}</option>` : ""}
    <option value="other">Otra fecha…</option>
  </select>`;
}

function dueChip(card) {
  if (!card.dueDate || card.state === "done" || card.state === "discarded") return "";
  const left = daysBetween(todayISO(), card.dueDate);
  const text =
    left < 0
      ? `venció hace ${-left} d`
      : left === 0
        ? "vence hoy"
        : left === 1
          ? "vence mañana"
          : `vence ${fmtShort(card.dueDate)} · ${left} d`;
  return `<span class="chip${left <= 3 ? " due" : ""}" data-chip="due">${esc(text)}</span>`;
}

/** CARD-12: whole days in the current state, in Argentina time. */
function stageChip(card) {
  if (!active(card) || !card.stateSince) return "";
  const days = Math.max(0, daysBetween(isoDay(new Date(card.stateSince)), todayISO()));
  return `<span class="chip stage" data-chip="stage" title="Días en ${esc(STATE_LABEL[card.state])}">${days === 0 ? "hoy" : `${days} d`}</span>`;
}

function linksBlock(card) {
  const links = card.links ?? [];
  if (links.length === 0) return "";
  const a = (l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.title || siteName(l.url))}</a>`;
  if (links.length === 1) return `<div class="links">${a(links[0])}</div>`;
  return `<details class="links"><summary>${links.length} links</summary><ul>${links.map((l) => `<li>${a(l)}</li>`).join("")}</ul></details>`;
}

/** CARD-20: the prompt that "Trabajar con Claude" opens and copies. */
function claudePrompt(card) {
  const links = (card.links ?? []).slice(0, 12).map((l) => `${l.title ? l.title + " " : ""}${l.url}`).join("\n");
  return (
    `Quiero trabajar en esta tarjeta de mi Libreta (conector "Libreta", id ${card.id}).\n\n` +
    `Tarjeta: ${card.text}\n` +
    (card.note ? `Contexto: ${card.note}\n` : "") +
    (card.dueDate ? `Fecha límite: ${card.dueDate}\n` : "") +
    (links ? `\nLinks:\n${links}\n` : "") +
    `\nAyudame a avanzar con esto. Si cambiamos el alcance o la terminamos, actualizá la tarjeta con el conector de la Libreta.`
  );
}

function editorHtml(card) {
  const id = esc(card.id);
  const states = ["inbox", "week", "backlog", "reference", "done", "discarded"];
  return `<form class="editor" data-form="${id}">
    <label class="full">Qué es<input name="text" value="${esc(card.text)}" maxlength="500" required></label>
    <label class="full">Nota / para qué<textarea name="note" maxlength="5000">${esc(card.note)}</textarea></label>
    <label>Dónde va<select name="state">${states
      .map((s) => `<option value="${s}" ${card.state === s ? "selected" : ""}>${esc(STATE_LABEL[s])}</option>`)
      .join("")}</select></label>
    <label>Día<input type="date" name="day" value="${esc(card.day ?? "")}"></label>
    <label>Hora<input type="time" name="time" value="${esc(card.time ?? "")}"></label>
    ${repeatFields(card)}
    <label>Fecha límite<input type="date" name="dueDate" value="${esc(card.dueDate ?? "")}"></label>
    <label class="full">Proyecto<select name="projectId" aria-label="Proyecto">${projectOptions(card.projectId)}</select></label>
    <div class="full editor-block"><span class="lbl">Links</span>
      <ul class="lk-list" data-lklist>${(card.links ?? [])
        .map(
          (l) =>
            `<li data-url="${esc(l.url)}" data-title="${esc(l.title)}"><span>${l.title ? esc(l.title) + " · " : ""}<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(siteName(l.url))}</a></span><button type="button" class="ghost danger" data-act="lkdel">Quitar</button></li>`,
        )
        .join("")}</ul>
      <div class="lk-add"><input name="lkUrl" type="url" placeholder="https://…" aria-label="Link nuevo"><input name="lkTitle" placeholder="Título (opcional)" aria-label="Título del link"><button type="button" data-act="lkadd">Agregar link</button></div>
    </div>
    <div class="actions full"><button class="primary" type="submit">Guardar</button><button type="button" class="ghost" data-act="cancel">Cancelar</button></div>
  </form>`;
}

/**
 * One card. `ctx` decides its buttons (CARD-04 to CARD-07); `group` makes it sortable (CARD-21);
 * `todayList` marks Hoy's own section (time field, CARD-22).
 */
function cardHtml(card, { group = null, todayList = false } = {}) {
  const id = esc(card.id);
  if (card.pending) {
    return `<div class="item pending" data-item="${id}"><div class="txt">${esc(card.text)}</div><div class="meta"><span class="chip">Pendiente de envío</span></div></div>`;
  }
  if (editing === card.id) return `<div class="item" data-item="${id}">${editorHtml(card)}</div>`;

  const s = card.state;
  const off = isOffline() ? " disabled" : ""; // CAP-07: only writing down works without connection
  const check = s === "inbox" || s === "week" || s === "backlog";
  const checkbox = check
    ? `<input type="checkbox" class="check" data-act="done" data-id="${id}" aria-label="Marcar como hecha"${off}>`
    : "";
  const text =
    inline?.id === card.id && inline.field === "text"
      ? `<textarea class="txt-input" data-inline="${id}" data-field="text" rows="1" maxlength="500" aria-label="Editar texto">${esc(card.text)}</textarea>`
      : `<div class="txt" data-act="inline" data-field="text" data-id="${id}" title="Tocá para editar">${esc(card.text)}</div>`;
  const note =
    inline?.id === card.id && inline.field === "note"
      ? `<textarea class="txt-input note-input" data-inline="${id}" data-field="note" rows="2" maxlength="5000" aria-label="Editar nota">${esc(card.note)}</textarea>`
      : card.note
        ? `<div class="note" data-act="inline" data-field="note" data-id="${id}" title="Tocá para editar">${esc(card.note)}</div>`
        : `<div class="note note-add" data-act="inline" data-field="note" data-id="${id}">+ agregar nota</div>`;
  // CARD-33 / CARD-22: a scheduled card says when, with its time; a this-week card shows its time outside Hoy.
  const timeChip =
    s === "backlog" && card.day
      ? `<span class="chip time" data-chip="scheduled">para el ${esc(dayMonth(card.day))}${card.time ? ` · ${esc(card.time)}` : ""}</span>`
      : card.time && !todayList
        ? `<span class="chip time" data-chip="time">${esc(card.time)}</span>`
        : "";
  const repeatChip = card.repeat ? `<span class="chip repeat" data-chip="repeat">${esc(repeatLabel(card.repeat))}</span>` : "";
  const meta = [stageChip(card), timeChip, repeatChip, dueChip(card)].join("");

  let actions = "";
  const btn = (label, act, extra = "", cls = "") =>
    `<button type="button" class="${cls}" data-act="${act}" data-id="${id}" ${extra}${off}>${esc(label)}</button>`;
  if (s === "inbox") {
    actions =
      btn("Semana", "to", 'data-to="week"') +
      btn("Pila", "to", 'data-to="backlog"') +
      btn("Referencia", "to", 'data-to="reference"') +
      btn("Descartar", "to", 'data-to="discarded"', "ghost danger");
  } else if (discardAsk === card.id) {
    // CARD-40: discarding a repeating card asks whether to skip this one or end the repetition.
    actions =
      btn("Saltear esta", "skip", "", "danger") +
      btn("Terminar repetición", "endrepeat", "", "ghost danger") +
      btn("Cancelar", "discardcancel", "", "ghost");
  } else if (s === "week") {
    const timeInput =
      todayList && isToday(card)
        ? `<input type="time" class="time-in" data-act="time" data-id="${id}" value="${esc(card.time ?? "")}" aria-label="Hora para hoy" title="¿A qué hora lo hacés hoy?"${off}>`
        : "";
    actions =
      timeInput +
      daySelect(card, "Sin día") +
      (card.repeat ? "" : btn("Volver a la Pila", "to", 'data-to="backlog"')) +
      btn("Descartar", "to", 'data-to="discarded"', "ghost danger");
  } else if (s === "backlog") {
    actions =
      daySelect(card, "A esta semana…") +
      (card.repeat ? "" : btn("Esta semana", "to", 'data-to="week"')) +
      btn("Descartar", "to", 'data-to="discarded"', "ghost danger");
  } else if (s === "reference") {
    actions = btn("A la Pila", "to", 'data-to="backlog"') + btn("Descartar", "to", 'data-to="discarded"', "ghost danger");
  } else {
    actions = btn("A la Pila", "to", 'data-to="backlog"');
  }
  actions += btn("Editar", "edit", "", "ghost");
  if (off) actions += `<span class="offline-note">Sin conexión</span>`;
  actions += `<a class="btn-claude" href="https://claude.ai/new?q=${encodeURIComponent(claudePrompt(card))}" target="_blank" rel="noopener" data-copy="${id}">Trabajar con Claude</a>`;

  const g = group && !query && !off ? esc(group) : "";
  const rail = g
    ? `<div class="rail">
        <button type="button" data-act="up" data-id="${id}" aria-label="Subir">${ICON.up}</button>
        <button type="button" class="grip" data-grip="${id}" aria-label="Arrastrar para reordenar" title="Arrastrá para reordenar">${ICON.grip}</button>
        <button type="button" data-act="down" data-id="${id}" aria-label="Bajar">${ICON.down}</button>
      </div>`
    : "";
  const addLink = `<button type="button" class="link-add" data-act="addlink" data-id="${id}"${off}>+ link</button>`;
  return `<div class="item${s === "done" ? " done" : ""}${g ? " sortable" : ""}${check ? " checkable" : ""}" data-item="${id}"${g ? ` data-group="${g}"` : ""}>
    ${rail}${checkbox}${text}${note}${linksBlock(card)}${addLink}${projectChip(card)}
    ${meta.trim() ? `<div class="meta">${meta}</div>` : ""}
    <div class="actions">${actions}</div>
  </div>`;
}

const section = (title, list, group, opts = {}) =>
  list.length ? `<div class="sec"><h3>${esc(title)}</h3></div>${opts.hint ? `<p class="hint">${esc(opts.hint)}</p>` : ""}${list.map((c) => cardHtml(c, { group, ...opts })).join("")}` : "";
/** PRJ-26: the open project's page, when the box writes tasks into it. */
const boxProject = () => {
  if (tab !== "proyectos" || query) return null;
  const p = findProject(openProject);
  return p && !hiddenProject(p) ? p : null;
};
const empty = (title, body) => `<div class="empty"><strong>${esc(title)}</strong>${esc(body)}</div>`;

/** Cards written here and not confirmed by the server yet, shown where they will land. */
function pendingFor(state, dayIso) {
  const known = new Set(cards.map((c) => c.id));
  return pending()
    .filter((p) => !known.has(p.id) && p.state === state && (dayIso === undefined || p.day === dayIso))
    .map((p) => ({ ...p, pending: true, stateSince: p.createdAt }));
}

function renderInbox() {
  const list = [...pendingFor("inbox"), ...cards.filter((c) => c.state === "inbox").sort(byPosition(oldest))];
  if (!list.length) return empty("Inbox vacío.", " Lo que anotes arriba cae acá.");
  return section("Inbox", list, "inbox");
}

function renderHoy() {
  const over = cards.filter(isOverdue).sort(byPosition((a, b) => a.day.localeCompare(b.day) || oldest(a, b)));
  const today = cards.filter(isToday);
  const timed = today.filter((c) => c.time).sort(byTime);
  const untimed = [...pendingFor("week", todayISO()), ...today.filter((c) => !c.time).sort(byPosition(oldest))];
  if (!over.length && !timed.length && !untimed.length) {
    return badgeHtml(cards.filter(inHoy)) + empty("Nada para hoy.", " Desde Esta semana o la Pila elegí «hoy» en el día, o anotá arriba y cae directo acá.");
  }
  let html = badgeHtml(cards.filter(inHoy)) + section("Atrasadas", over, "hoy:atrasadas");
  if (timed.length || untimed.length) {
    html += `<div class="sec"><h3>${esc(dayLabel(todayISO()).replace(" · hoy", ""))}</h3></div>`;
    html += `<p class="hint">Lo que tiene hora va primero. Lo demás lo ordenás vos.</p>`;
    html += timed.map((c) => cardHtml(c, { todayList: true })).join("");
    html += untimed.map((c) => cardHtml(c, { todayList: true, group: "hoy:hoy" })).join("");
  }
  return html;
}

function renderSemana() {
  const open = cards.filter((c) => c.state === "week" && !inHoy(c));
  const hoyCount = cards.filter(inHoy).length;
  let html = badgeHtml(cards.filter((c) => c.state === "week"));
  html += hoyCount
    ? `<p class="hint top">Lo de hoy está en <button type="button" class="linkish" data-gotab="hoy">Hoy (${hoyCount})</button>.</p>`
    : "";
  const noDay = [...pendingFor("week", null), ...open.filter((c) => !c.day)];
  if (!open.length && !noDay.length) {
    return html + empty("Semana sin planificar.", " Pasá cosas desde la Pila o el Inbox. Asignarles día es opcional: lo que no tiene día queda en «Cuando pueda».");
  }
  const days = [...new Set(open.filter((c) => c.day).map((c) => c.day))].sort();
  for (const day of days) {
    html += section(dayLabel(day), open.filter((c) => c.day === day).sort(byPosition(oldest)), `semana:${day}`);
  }
  html += section("Cuando pueda", noDay.sort(byPosition(oldest)), "semana:cuando");
  return html;
}

function renderPila() {
  const all = cards.filter((c) => c.state === "backlog");
  const waiting = pendingFor("backlog");
  if (!all.length && !waiting.length) {
    return empty("La Pila está vacía.", " Acá va todo lo pendiente que no es de esta semana.");
  }
  // PRJ-34: a project chosen in the badge list narrows the Pila to it and its sub-projects.
  const filterProject = pilaFilter ? findProject(pilaFilter) : null;
  if (pilaFilter && (!filterProject || hiddenProject(filterProject))) pilaFilter = null;
  const ids = filterProject ? subtree(filterProject.id) : null;
  const keep = (c) => pilaFilter === null || (pilaFilter === "" ? !c.projectId : ids.has(c.projectId));
  const pila = all.filter(keep);
  const scheduled = pila.filter((c) => c.day);
  const rest = pila.filter((c) => !c.day);
  const undated = [...waiting.filter(keep), ...rest.filter((c) => !c.dueDate).sort(byPosition(oldest))];
  let html = badgeHtml(all, { filter: true });
  if (pilaFilter !== null) {
    const shown = pila.length + waiting.filter(keep).length;
    const name = filterProject ? filterProject.name : "Sin proyecto";
    html += `<div class="pfilter"><span>Filtrando: <strong>${esc(name)}</strong></span><button type="button" class="pfilter-x" data-pfilter-clear aria-label="Quitar filtro">✕</button></div>
      <p class="hint pfilter-hint">${shown} de ${all.length + waiting.length} tarjetas</p>`;
    if (!shown) return html + empty("Nada acá.", " No hay tarjetas de este proyecto en la Pila.");
  }
  return (
    html +
    section("Programadas", scheduled.sort(byPosition(byDay)), "pila:prog") +
    section("Con fecha límite", rest.filter((c) => c.dueDate).sort(byPosition(byDue)), "pila:fecha") +
    section("Sin fecha", undated, "pila:sin")
  );
}

// ---------- projects: tab, page, counter (PRJ-*) ----------

/** PRJ-10: En curso, Prioridad, Mantenimiento, then Completados and Archivados, folded. */
function renderProyectos() {
  const p = findProject(openProject);
  if (p) return renderProjectPage(p);
  const tops = tree()
    .filter(({ depth }) => depth === 0)
    .map(({ project }) => project);
  const prio = tops.filter((x) => !isMaint(x));
  const maint = tops.filter(isMaint);
  const rank = new Map(prio.filter((x) => !x.pending).map((x, k) => [x.id, k + 1]));
  const sec = (title) => `<div class="sec"><h3>${esc(title)}</h3></div>`;
  let html = "";

  // PRJ-31: the tiles follow this week's cards, in priority order with maintenance after.
  const live = tops.filter((x) => !x.pending && enCurso(x));
  if (live.length) {
    html += sec("En curso esta semana") + `<div class="ptiles">${live
      .map((x) => {
        const week = inProject(x).filter((c) => c.state === "week").length;
        const mark = isMaint(x) ? ICON.wrench : `<span class="prank">#${rank.get(x.id)}</span>`;
        return `<button type="button" class="ptile" data-project="${esc(x.id)}" style="--pc: var(--pc-${colorOf(x) ?? "none"})">
          <span class="ptile-top">${mark}<span class="star" title="Tareas hechas">★ ${doneCount(x)}</span></span>
          <span class="pname">${esc(x.name)}</span><span class="pweek">${week} esta semana</span></button>`;
      })
      .join("")}</div>`;
  }
  if (prio.length) {
    html += sec("Prioridad") + `<div class="prio ptree">${prio.map((x) => projectRow(x, 0, { group: "prj:top", rank: rank.get(x.id) })).join("")}</div>`;
  }
  if (maint.length) {
    html += sec("Mantenimiento") + `<div class="mchips">${[...maint]
      .sort(byName)
      .map(
        (x) =>
          `<button type="button" class="mchip${enCurso(x) ? " en-curso" : ""}" data-project="${esc(x.id)}" style="--pc: var(--pc-${colorOf(x) ?? "none"})">${ICON.wrench}<span class="pname">${esc(x.name)}</span></button>`,
      )
      .join("")}</div>`;
  }
  if (!tops.length) html += empty("Sin proyectos.", " Escribí arriba el nombre de uno para crearlo.");

  // PRJ-32: the top of each completed branch, most recent first.
  const done = projects
    .filter((x) => x.completedAt && !archivedProject(x) && !findProject(x.parentId)?.completedAt)
    .sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)));
  if (done.length) {
    html += `<details class="completed"${completedOpen ? " open" : ""}><summary>Completados (${done.length})</summary>${done
      .map(
        (x) =>
          `<div class="crow">${dot(x)}<span class="pname">${esc(pathOf(x).join(" › "))}</span><span class="cdate">completado el ${completedDay(x.completedAt)}</span><span class="star">★ ${doneCount(x)}</span><button type="button" data-pact="reopen" data-pid="${esc(x.id)}">Reabrir</button></div>`,
      )
      .join("")}</details>`;
  }
  const archived = projects.filter((x) => x.archivedAt && !findProject(x.parentId)?.archivedAt).sort(byName);
  if (archived.length) {
    html += `<details class="archived"${archivedOpen ? " open" : ""}><summary>Archivados (${archived.length})</summary>${archived
      .map(
        (x) =>
          `<div class="arow">${dot(x)}<span class="pname">${esc(x.name)}</span><span class="star">★ ${doneCount(x)}</span><button type="button" data-pact="restore" data-pid="${esc(x.id)}">Restaurar</button></div>`,
      )
      .join("")}</details>`;
  }
  return html;
}

function projectFormHtml(p) {
  const top = !p.parentId;
  // PRJ-25: the palette as named circles; a sub-project can also follow its parent.
  const swatch = (value, label, colour, extra = "") =>
    `<label class="swatch${extra}" style="background: var(--pc-${colour})" title="${esc(label)}"><input type="radio" name="color" value="${value}" aria-label="${esc(label)}" ${(p.color ?? "") === value ? "checked" : ""}></label>`;
  const parentColour = top ? null : colorOf(findProject(p.parentId)) ?? "none";
  const inherit = top
    ? ""
    : `<div class="swatch-inherit">${swatch("", "Igual que el padre", parentColour, " inherit")}<span aria-hidden="true">Igual que el padre</span></div>`;
  const chosen = p.color ? COLOR_LABEL[p.color] : top ? "" : "Igual que el padre";
  const colors = `<fieldset class="colors full" role="radiogroup" aria-label="Color">
      <legend class="color-legend">Color · <span class="color-name">${esc(chosen)}</span></legend>
      ${inherit}<div class="swatches">${Object.entries(COLOR_LABEL).map(([value, label]) => swatch(value, label, value)).join("")}</div>
    </fieldset>`;
  const below = subtree(p.id);
  const parents = tree()
    .filter(({ project }) => !below.has(project.id) && !project.pending)
    .map(({ project }) => `<option value="${esc(project.id)}" ${project.id === p.parentId ? "selected" : ""}>${esc(pathOf(project).join(" › "))}</option>`)
    .join("");
  return `<form class="editor" data-pform="${esc(p.id)}">
    <label class="full">Nombre<input name="name" value="${esc(p.name)}" maxlength="80" required></label>
    <label class="full">Descripción<textarea name="description" maxlength="2000">${esc(p.description)}</textarea></label>
    ${colors}
    ${top ? `<label>Tipo<select name="kind" aria-label="Tipo"><option value="project">Proyecto</option><option value="maintenance" ${isMaint(p) ? "selected" : ""}>Mantenimiento</option></select></label>` : ""}
    <label>Dentro de<select name="parentId" aria-label="Dentro de"><option value="">Ninguno (arriba de todo)</option>${parents}</select></label>
    <div class="actions full"><button class="primary" type="submit">Guardar</button><button type="button" class="ghost" data-pact="close">Cancelar</button></div>
  </form>`;
}

/** PRJ-11: path, name, description, sub-projects and the project's own cards. */
function renderProjectPage(p) {
  const path = lineage(p);
  const crumbs = [`<button type="button" class="linkish" data-project="">Proyectos</button>`]
    .concat(path.slice(0, -1).map((x) => `<button type="button" class="linkish" data-project="${esc(x.id)}">${esc(x.name)}</button>`))
    .concat(`<span>${esc(p.name)}</span>`)
    .join(" › ");
  let html = `<div class="ppage">
    <nav class="ppath" aria-label="Ruta del proyecto">${crumbs}</nav>
    <div class="phead">${dot(p)}${wrench(p)}<h2 class="ptitle">${esc(p.name)}</h2><span class="star" title="Tareas hechas">★ ${doneCount(p)}</span></div>
    ${p.description ? `<p class="pdesc">${esc(p.description)}</p>` : ""}`;
  if (projectForm?.id === p.id) {
    html += projectFormHtml(p);
  } else if (projectForm?.parentId === p.id) {
    html += `<form class="add sub" data-newsub="${esc(p.id)}" autocomplete="off">
      <input name="name" aria-label="Nombre del subproyecto" placeholder="Nombre del subproyecto" maxlength="80" required>
      <button class="primary" type="submit">Crear</button><button type="button" class="ghost" data-pact="close">Cancelar</button>
    </form>`;
  } else if (!hiddenProject(p)) {
    html += `<div class="actions">
      <button type="button" data-pact="edit" data-pid="${esc(p.id)}">Editar</button>
      <button type="button" data-pact="newsub" data-pid="${esc(p.id)}">Nuevo subproyecto</button>
      ${isMaint(p) ? "" : `<button type="button" data-pact="complete" data-pid="${esc(p.id)}">Completar</button>`}
      <button type="button" class="ghost" data-pact="archive" data-pid="${esc(p.id)}">Archivar</button>
    </div>`;
    if (completing === p.id) {
      // PRJ-30: open cards are asked about before completing.
      const n = openCards(p).length;
      const title = n === 1 ? "Queda 1 tarea abierta" : `Quedan ${n} tareas abiertas`;
      html += `<div class="pconfirm" role="dialog" aria-label="${title}">
        <strong>${title}</strong>
        <p>Podés descartarlas o completar igual: quedan donde están, con su proyecto.</p>
        <div class="actions">
          <button type="button" class="primary" data-pact="complete-discard" data-pid="${esc(p.id)}">Descartarlas y completar</button>
          <button type="button" data-pact="complete-keep" data-pid="${esc(p.id)}">Completar igual</button>
          <button type="button" class="ghost" data-pact="complete-cancel" data-pid="${esc(p.id)}">Cancelar</button>
        </div>
      </div>`;
    }
  } else if (p.completedAt && !archivedProject(p)) {
    html += `<p class="hint top">Completado el ${completedDay(p.completedAt)}. <button type="button" class="linkish" data-pact="reopen" data-pid="${esc(p.id)}">Reabrir</button></p>`;
  }
  const subs = tree(p.id);
  if (subs.length) {
    // PRJ-11, PRJ-28: sub-projects in their priority order, reordered among their siblings.
    html += `<div class="psubs"><h4>Subproyectos</h4><div class="ptree">${subs
      .map(({ project, depth }) => projectRow(project, depth, { group: `prj:${project.parentId}` }))
      .join("")}</div></div>`;
  }
  html += `</div>`;
  const own = cards.filter((c) => c.projectId === p.id);
  const known = new Set(cards.map((c) => c.id));
  const waiting = pending()
    .filter((x) => x.projectId === p.id && !known.has(x.id))
    .map((x) => ({ ...x, pending: true, stateSince: x.createdAt })); // PRJ-26, CAP-06
  const sorted = (state) => own.filter((c) => c.state === state).sort(oldest);
  const week = own.filter((c) => c.state === "week").sort((a, b) => String(a.day ?? "9").localeCompare(String(b.day ?? "9")) || oldest(a, b));
  const done = own.filter((c) => c.state === "done").sort(newest);
  const body = section("Esta semana", week, null) + section("Pila", [...waiting, ...sorted("backlog")], null) + section("Inbox", sorted("inbox"), null) + section("Hechas", done, null);
  return html + (body || `<p class="hint top">Todavía no hay tareas en este proyecto. Elegilo en «Proyecto» al editar una tarjeta.</p>`);
}

/**
 * PRJ-13/14: how many top-level projects have cards in this tab, and a list of them on tap or hover.
 * Archived projects (and their cards) are left out.
 */
function badgeHtml(list, { filter = false } = {}) {
  const counted = list.filter((c) => {
    const p = findProject(c.projectId);
    return p && !hiddenProject(p);
  });
  if (!counted.length) return "";
  const countIn = (p) => {
    const ids = subtree(p.id);
    return counted.filter((c) => ids.has(c.projectId)).length;
  };
  const tops = [...new Set(counted.map((c) => topOf(findProject(c.projectId))))]
    .map((p) => ({ p, n: countIn(p) }))
    .sort((a, b) => bySibling(a.p, b.p)); // PRJ-14: priority order, maintenance after
  const inner = (p, n) => `${dot(p)}${wrench(p)}<span class="pname">${esc(p.name)}</span><span class="pcount">${n}</span>`;
  // PRJ-34: in the Pila each line is a button that filters; the arrow of a line with sub-projects still unfolds them.
  const pick = (p, n, depth) =>
    `<button type="button" class="pop-row pop-pick" data-pfilter="${esc(p.id)}" aria-label="Filtrar: ${esc(p.name)}" data-depth="${depth}" style="--depth: ${depth}">${inner(p, n)}</button>`;
  const row = (p, n, depth) =>
    filter ? pick(p, n, depth) : `<div class="pop-row" data-depth="${depth}" style="--depth: ${depth}">${inner(p, n)}</div>`;
  const head = (p, n) =>
    filter
      ? `<summary class="pop-sum"><span class="pop-toggle" aria-hidden="true"></span>${pick(p, n, 0)}</summary>`
      : `<summary class="pop-row" data-depth="0" style="--depth: 0">${inner(p, n)}</summary>`;
  const rows = tops
    .map(({ p, n }) => {
      const subs = tree(p.id)
        .map(({ project, depth }) => ({ project, depth: depth + 1, n: countIn(project) }))
        .filter((x) => x.n > 0);
      if (!subs.length) return row(p, n, 0);
      return `<details>${head(p, n)}${subs.map((x) => row(x.project, x.n, x.depth)).join("")}</details>`;
    })
    .join("");
  const none = list.filter((c) => !c.projectId && !c.pending).length;
  const noneLine = filter
    ? `<button type="button" class="pop-none pop-pick" data-pfilter="" aria-label="Filtrar: Sin proyecto">Sin proyecto: ${none}</button>`
    : `<div class="pop-none">Sin proyecto: ${none}</div>`;
  return `<div class="pbar"><div class="pbadge-wrap">
    <button type="button" class="pbadge" aria-expanded="${badge ? "true" : "false"}">${plural(tops.length, "proyecto", "proyectos")}</button>
    <div class="ppop"${badge ? "" : " hidden"}>${rows}${noneLine}</div>
  </div></div>`;
}

function setBadge(state) {
  badge = state;
  const pop = document.querySelector(".ppop");
  if (!pop) return;
  pop.hidden = !state;
  document.querySelector(".pbadge")?.setAttribute("aria-expanded", String(!!state));
}

function renderReferencias() {
  const list = [...pendingFor("reference"), ...cards.filter((c) => c.state === "reference").sort(byPosition(newest))];
  if (!list.length) return empty("Sin referencias.", " Lo que quieras guardar para consultar, no para hacer, va acá.");
  return section("Referencias", list, "referencias");
}

// ---------- weekly report (REP-*) ----------

const MONTH_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"];
/** REP-01: Monday of the week `iso` is in (weeks run Monday to Sunday, Argentina time). */
const mondayOf = (iso) => addDays(iso, 1 - isoWeekday(iso));
/** REP-03: the cards marked done in the week starting on `mon`. */
const doneIn = (mon) => {
  const sun = addDays(mon, 6);
  return cards.filter((c) => c.state === "done" && c.stateSince && isoDay(new Date(c.stateSince)) >= mon && isoDay(new Date(c.stateSince)) <= sun);
};

/** REP-02: "Semana del 14 al 20 de dic", or "Semana del 28 dic al 3 ene" across two months. */
function weekTitle(mon) {
  const sun = addDays(mon, 6);
  const d = (iso) => Number(iso.slice(8));
  const m = (iso) => MONTH_SHORT[Number(iso.slice(5, 7)) - 1];
  return m(mon) === m(sun) ? `Semana del ${d(mon)} al ${d(sun)} de ${m(sun)}` : `Semana del ${d(mon)} ${m(mon)} al ${d(sun)} ${m(sun)}`;
}

/** REP-04: "+2 vs. la semana pasada (18)", "−3 vs. …" or "igual que la semana pasada". */
function weekDelta(now, before) {
  if (now === before) return "igual que la semana pasada";
  return `${now > before ? "+" : "−"}${Math.abs(now - before)} vs. la semana pasada (${before})`;
}

function renderReporte() {
  const current = mondayOf(todayISO());
  const mon = reportWeek ?? current;
  const done = doneIn(mon);
  const nav = `<div class="rep-nav">
    <button type="button" class="ghost" data-week="-1" aria-label="Semana anterior">‹</button>
    <h3 class="rep-title">${esc(weekTitle(mon))}</h3>
    <button type="button" class="ghost" data-week="1" aria-label="Semana siguiente"${mon >= current ? " disabled" : ""}>›</button>
  </div>`;

  // REP-06: projects completed that week.
  const sun = addDays(mon, 6);
  const completedNow = projects
    .filter((p) => p.completedAt && isoDay(new Date(p.completedAt)) >= mon && isoDay(new Date(p.completedAt)) <= sun)
    .sort(byName);
  const completedHtml = completedNow.length
    ? `<div class="sec"><h3>Completados esta semana</h3></div><div class="rep-completed">${completedNow
        .map((p) => `<div class="rep-row">${dot(p)}<span class="rep-name">${esc(p.name)}</span><span class="star">★ ${doneCount(p)}</span></div>`)
        .join("")}</div>`
    : "";

  if (!done.length) return nav + empty("Ninguna tarea hecha esta semana.", "") + completedHtml; // REP-07

  const totalHtml = `<div class="rep-head"><span class="rep-total">${done.length}</span><span class="rep-label">tareas hechas</span>
    <span class="rep-delta">${esc(weekDelta(done.length, doneIn(addDays(mon, -7)).length))}</span></div>`;

  // REP-05: by top-level project (sub-projects counted in it), most first, ties by priority; "Sin proyecto" last.
  const byTop = new Map();
  const loose = [];
  for (const c of [...done].sort(oldest)) {
    const p = findProject(c.projectId);
    if (!p) {
      loose.push(c);
      continue;
    }
    const top = topOf(p);
    if (!byTop.has(top.id)) byTop.set(top.id, { top, cards: [], own: new Map() });
    const entry = byTop.get(top.id);
    entry.cards.push(c);
    if (!entry.own.has(p.id)) entry.own.set(p.id, []);
    entry.own.get(p.id).push(c);
  }
  const rows = [...byTop.values()].sort((a, b) => b.cards.length - a.cards.length || bySibling(a.top, b.top));
  const max = Math.max(loose.length, ...rows.map((r) => r.cards.length));
  const bar = (n, color) =>
    `<span class="rep-bar" style="--pc: var(--pc-${color ?? "none"})"><i style="width: ${Math.round((100 * n) / max)}%"></i></span>`;
  const row = (p, name, n, cls = "rep-row") =>
    `<div class="${cls}">${p ? dot(p) + wrench(p) : `<span class="dot" aria-hidden="true"></span>`}<span class="rep-name">${esc(name)}</span><span class="rep-n">${n}</span>${bar(n, p ? colorOf(p) : null)}</div>`;
  // REP-08: the tasks behind a number, in the order they were done, with the day.
  const tasks = (list) =>
    `<ul class="rep-tasks">${list
      .map((c) => `<li><span class="rep-task">${esc(c.text)}</span><span class="rep-when">${esc(fmtShort(isoDay(new Date(c.stateSince))).replace(/ \S+$/, ""))}</span></li>`)
      .join("")}</ul>`;
  const opens = (p, name, list, cls) => `<details><summary>${row(p, name, list.length, cls)}</summary>${tasks(list)}</details>`;
  const projectsHtml = rows
    .map(({ top, cards: list, own }) => {
      const subs = [...own.entries()].filter(([id]) => id !== top.id);
      if (!subs.length) return opens(top, top.name, list);
      const subRows = subs
        .map(([id, l]) => ({ p: findProject(id), l }))
        .sort((a, b) => b.l.length - a.l.length || bySibling(a.p, b.p))
        .map(({ p, l }) => opens(p, pathOf(p).slice(1).join(" › "), l, "rep-row rep-sub"));
      const direct = own.get(top.id) ? opens(top, `Directas en ${top.name}`, own.get(top.id), "rep-row rep-sub") : "";
      return `<details><summary>${row(top, top.name, list.length)}</summary>${subRows.join("")}${direct}</details>`;
    })
    .join("");
  const looseHtml = loose.length ? opens(null, "Sin proyecto", loose) : "";

  return (
    nav +
    totalHtml +
    `<div class="sec"><h3>Por proyecto</h3></div><div class="rep-projects">${projectsHtml}${looseHtml}</div>` +
    completedHtml
  );
}

function renderArchivo() {
  const old = cards
    .filter((c) => c.state === "done" || c.state === "discarded")
    .sort(newest)
    .slice(0, ARCHIVE_SHOWN);
  if (!old.length) return empty("Archivo vacío.", " Lo hecho y lo descartado queda acá.");
  return `<div class="sec"><h3>Hecho y descartado</h3></div><p class="hint">Los últimos ${ARCHIVE_SHOWN}. La búsqueda encuentra los anteriores.</p>${old.map((c) => cardHtml(c)).join("")}`;
}

function renderSearch() {
  const q = fold(query);
  const projectNames = (c) => {
    const p = findProject(c.projectId);
    return p ? pathOf(p) : [];
  };
  const hay = (c) => fold([c.text, c.note, ...(c.links ?? []).flatMap((l) => [l.title, l.url]), ...projectNames(c)].join(" ")).includes(q);
  const found = cards.filter(hay);
  if (!found.length) return empty("Sin resultados.", ` No hay nada que diga «${query}».`);
  return Object.keys(STATE_LABEL)
    .map((s) => section(STATE_LABEL[s], found.filter((c) => c.state === s).sort(oldest), null))
    .join("");
}

/** PRJ-33: in Proyectos the box looks through projects (name and description), grouped; a result opens its page. */
function renderProjectSearch() {
  const q = fold(query);
  const found = projects.filter((p) => !p.pending && fold(`${p.name} ${p.description ?? ""}`).includes(q));
  if (!found.length) return empty("Sin resultados.", ` Ningún proyecto dice «${query}».`);
  const byPath = (a, b) => pathOf(a).join(" › ").localeCompare(pathOf(b).join(" › "), "es", { sensitivity: "base" });
  const group = (title, list) =>
    list.length
      ? `<div class="sec"><h3>${esc(title)}</h3></div><div class="presults">${list
          .sort(byPath)
          .map((p) => `<button type="button" class="presult" data-project="${esc(p.id)}">${dot(p)}<span>${esc(pathOf(p).join(" › "))}</span></button>`)
          .join("")}</div>`
      : "";
  return (
    group("Activos", found.filter((p) => !hiddenProject(p))) +
    group("Completados", found.filter((p) => hiddenProject(p) && !archivedProject(p))) +
    group("Archivados", found.filter(archivedProject))
  );
}

function renderSoon() {
  const list = cards.filter(needsDay).sort(byDue);
  const el = $("#soon");
  if (!list.length) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.hidden = false;
  el.innerHTML =
    `<h2>Vence en los próximos 7 días · ubicalo en un día</h2>` +
    list
      .map((c) => {
        const left = daysBetween(todayISO(), c.dueDate);
        const when = left < 0 ? `venció hace ${-left} d` : left === 0 ? "hoy" : left === 1 ? "mañana" : fmtShort(c.dueDate);
        return `<div class="row" data-soon="${esc(c.id)}"><span><strong>${esc(c.text)}</strong> · ${esc(when)}</span>${daySelect(c, "¿Qué día lo hacés?")}</div>`;
      })
      .join("");
}

function render() {
  if (inline || editing || drag || projectForm) {
    dirty = true; // VIEW-15: never interrupt an edit or a drag
    return;
  }
  draw();
}

function draw() {
  if (drag) {
    dirty = true; // redrawing now would drop the card being dragged; endDrag draws
    return;
  }
  dirty = false;
  const canAdd = tab !== "archivo" && tab !== "reporte";
  const input = $("#add-input");
  input.disabled = !canAdd;
  $("#add-btn").disabled = !canAdd;
  const host = boxProject();
  input.placeholder = host
    ? `Nueva tarea en ${host.name}…` // PRJ-26
    : tab === "proyectos"
      ? "Nuevo proyecto…"
      : canAdd
        ? `Anotá en ${ADD_TO[tab]}…`
        : "Elegí otra pestaña para anotar";
  $("#add-btn").textContent = host ? "Agregar" : "Anotar";
  $("#search-input").placeholder = tab === "proyectos" ? "Buscar proyectos…" : "Buscar en toda la libreta…"; // PRJ-33
  for (const b of document.querySelectorAll("nav.tabs button")) {
    b.setAttribute("aria-selected", String((!query || tab === "proyectos") && b.dataset.tab === tab));
  }
  const count = (n) => (n ? String(n) : "");
  $("#c-inbox").textContent = count(cards.filter((c) => c.state === "inbox").length + pendingFor("inbox").length);
  $("#c-hoy").textContent = count(cards.filter(inHoy).length + pendingFor("week", todayISO()).length);
  $("#c-semana").textContent = count(cards.filter((c) => c.state === "week" && !inHoy(c)).length + pendingFor("week", null).length);
  $("#c-pila").textContent = count(cards.filter((c) => c.state === "backlog").length + pendingFor("backlog").length);
  $("#c-proyectos").textContent = count(tree().filter(({ depth }) => depth === 0).length); // PRJ-35
  renderSoon();
  const views = {
    inbox: renderInbox,
    hoy: renderHoy,
    semana: renderSemana,
    pila: renderPila,
    proyectos: renderProyectos,
    reporte: renderReporte,
    referencias: renderReferencias,
    archivo: renderArchivo,
  };
  $("#view").innerHTML = !query ? views[tab]() : tab === "proyectos" ? renderProjectSearch() : renderSearch();
  markEnds();
  fitChips();
}

const groupEls = (g) => [...document.querySelectorAll("#view [data-group]")].filter((el) => el.dataset.group === g);

/** ▲ off on the first card, ▼ off on the last; no rail on a section with one card (CARD-21). */
function markEnds() {
  const seen = new Set();
  for (const el of document.querySelectorAll("#view [data-group]")) {
    const g = el.dataset.group;
    if (seen.has(g)) continue;
    seen.add(g);
    const els = groupEls(g);
    els.forEach((x, k) => {
      if (els.length === 1) {
        x.classList.remove("sortable");
        x.querySelector(".rail")?.remove();
        return;
      }
      x.querySelector('.rail [data-act="up"]').disabled = k === 0;
      x.querySelector('.rail [data-act="down"]').disabled = k === els.length - 1;
    });
  }
}

// ---------- writing ----------

/** Sends a change with the card's latest version. Shows it at once; the server's answer replaces it. */
function write(id, patch) {
  if (isOffline()) {
    toast("Sin conexión. Esto se puede hacer cuando vuelva la señal."); // CAP-07
    render();
    return Promise.resolve(null);
  }
  const prior = find(id);
  const run = async () => {
    const card = find(id);
    if (!card) return null;
    try {
      const { status, data } = await api("PATCH", `/api/cards/${id}`, { ...patch, version: card.version });
      if (status === 200) {
        replace(data);
        clearNotice();
        return data;
      }
      if (status === 409) {
        replace(data.current);
        toast("Esta tarjeta cambió en otro lado. Te muestro la versión actual."); // CARD-17
      } else if (status === 404) {
        cards = cards.filter((c) => c.id !== id);
        toast("Esa tarjeta ya no existe.");
      } else {
        toast(`No se pudo guardar: ${data?.error ?? status}`);
        await load();
      }
    } catch (error) {
      handleError(error);
      if (error instanceof Offline && prior) replace(prior); // CAP-07: nothing half-saved on screen
      else await load();
    }
    return null;
  };
  const optimistic = find(id);
  if (optimistic) replace({ ...optimistic, ...patch }, false);
  chains[id] = (chains[id] ?? Promise.resolve()).then(run, run);
  return chains[id];
}

function replace(card, persist = true) {
  cards = cards.map((c) => (c.id === card.id ? card : c));
  if (persist) saveCache();
  render();
}

const MOVE_TOAST = { week: "Movido a Esta semana", backlog: "Movido a la Pila", reference: "Movido a Referencias", discarded: "Descartado" };

/** What "Deshacer" needs to put a card back exactly as it was (CARD-08, CARD-05). */
function snapshot(card) {
  const before = { state: card.state, stateSince: card.stateSince, position: card.position ?? null };
  if (card.day) Object.assign(before, { day: card.day, time: card.time ?? null });
  if (card.repeat) before.repeat = card.repeat; // CARD-41: a closed card no longer repeats, so undo sends it back
  return before;
}

/** CARD-39 / CARD-40: after a change that made the next repetition, reload and say when it is. */
async function nextAfter(card, written) {
  if (!(await written)) return "";
  await load();
  const next = cards.find((c) => c.repeatOf === card.id && active(c));
  return next?.day ? `la próxima: ${fmtShort(next.day)}` : "";
}

/** CARD-41: "Deshacer" puts the card back and the server takes the next one back (CARD-44); reload to show it. */
function undoRepeating(card, before) {
  return async () => {
    if (await write(card.id, before)) await load();
    toast("Vuelve a donde estaba");
  };
}

/** CARD-40: "Saltear esta" (discard, the next one is created) or "Terminar repetición" (discard, nothing more). */
async function discardRepeating(card, skip) {
  discardAsk = null;
  const before = snapshot(card);
  const written = write(card.id, skip ? { state: "discarded" } : { state: "discarded", repeat: null });
  const undo = { label: "Deshacer", run: undoRepeating(card, before) };
  if (!skip) return toast("Repetición terminada", undo);
  const next = await nextAfter(card, written);
  toast(next ? `Salteada · ${next}` : "Salteada", undo);
}

function moveTo(card, state) {
  if (state === "discarded" && card.repeat) {
    discardAsk = card.id;
    return render();
  }
  if (state === "discarded" && card.state === "week") {
    // CARD-05: discarding from the week can be taken back for 6 seconds.
    const before = snapshot(card);
    write(card.id, { state });
    return toast("Descartado", {
      label: "Deshacer",
      run: () => {
        write(card.id, before);
        toast("Vuelve a donde estaba");
      },
    });
  }
  const patch = { state };
  if (card.day) patch.day = null; // CARD-36: a card that changes place loses its day, so it is not scheduled
  write(card.id, patch);
  toast(MOVE_TOAST[state] ?? "Movido"); // CARD-10
}

/** CARD-08: done, with "Deshacer" that puts the card back exactly as it was. */
function markDone(card) {
  const before = snapshot(card);
  const written = write(card.id, { state: "done" });
  if (card.repeat) {
    // CARD-39: the server created the next one; the toast says when it is.
    return nextAfter(card, written).then((next) =>
      toast(next ? `Hecho · ${next}` : "Hecho", { label: "Deshacer", run: undoRepeating(card, before) }),
    );
  }
  const project = findProject(card.projectId);
  const top = project && topOf(project);
  const message = top
    ? `Hecho · <span class="star pop">★ ${doneCount(top)}</span> en ${esc(top.name)}` // PRJ-09: the reward
    : "Hecho · pasó al Archivo";
  toast(message, {
    label: "Deshacer",
    run: () => {
      write(card.id, before);
      toast("Vuelve a donde estaba");
    },
  }, true);
}

/** CARD-33: the warning when the planned day falls after the due date (saved anyway). */
const lateWarning = (day, dueDate) =>
  day && dueDate && day > dueDate ? `Queda después de la fecha límite (vence ${dayMonth(dueDate)})` : "";

/** CARD-11 / CARD-33: choosing a day. One of the next 7 moves an Inbox or Pila card to this week; a later one
 * schedules the card in the Pila. */
function chooseDay(card, day) {
  otherDay = null;
  if (day === "other") {
    otherDay = card.id;
    render();
    const input = document.querySelector(`[data-act="otherday"][data-id="${CSS.escape(card.id)}"]`);
    input?.focus();
    try {
      input?.showPicker?.();
    } catch {
      /* not every browser opens it without a click */
    }
    return;
  }
  if (!day) {
    if (card.state === "week") write(card.id, { day: null });
    else render();
    if (card.state === "week") toast("Sin día");
    return;
  }
  if (isFar(day)) {
    write(card.id, { state: "backlog", day });
    toast(lateWarning(day, card.dueDate) || `Programada para el ${dayMonth(day)} · está en la Pila`);
    return;
  }
  write(card.id, card.state === "week" ? { day } : { state: "week", day });
  toast(
    lateWarning(day, card.dueDate) ||
      (day === todayISO() ? "Anotado para hoy · está en la pestaña Hoy" : `Anotado para el ${dayLabel(day).toLowerCase()}`),
  );
}

/** CARD-21: saves the visible order of a section, only on the cards whose place changed. */
function saveOrder(ids, group = "") {
  if (group.startsWith("prj:")) return saveProjectOrder(ids);
  ids.forEach((id, k) => {
    const c = find(id);
    if (c && c.position !== k) write(id, { position: k });
  });
}

// ---------- writing projects (PRJ-*): the server answers before the screen changes; creating also works offline ----------

/** PRJ-28: the new order shows at once; only the projects whose place changed are sent, one after the other. */
async function saveProjectOrder(ids) {
  const moved = ids.map((id, k) => [findProject(id), k]).filter(([p, k]) => p && p.position !== k);
  for (const [p, k] of moved) putProject({ ...p, position: k });
  draw();
  for (const [p, k] of moved) await changeProject({ ...p, position: k }, { position: k });
  draw();
}

const isOpenCard = (c) => c.state === "inbox" || c.state === "week" || c.state === "backlog";
const openCards = (p) => inProject(p).filter(isOpenCard);

/** PRJ-30: completes the branch (discarding its open cards if asked), celebrates, and offers "Deshacer". */
async function completeProject(project, discard) {
  completing = null;
  const putBack = discard ? openCards(project).map((c) => ({ id: c.id, before: snapshot(c) })) : [];
  const result = await changeProject(project, discard ? { completed: true, discardOpenCards: true } : { completed: true });
  if (result !== "ok") return draw();
  if (discard) await load();
  openProject = null;
  draw();
  const done = findProject(project.id) ?? project;
  celebrate(done, async () => {
    const now = findProject(project.id);
    if (now && (await changeProject(now, { completed: false })) === "ok") {
      for (const { id, before } of putBack) write(id, before);
      toast("Vuelve a donde estaba");
    }
    draw();
  });
}

/** PRJ-30: confetti (unless the device asks for reduced motion), the name and its stars, and "Deshacer" for 6 s. */
function celebrate(project, undo) {
  document.querySelector(".celebrate")?.remove();
  const stars = doneCount(project);
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const colours = ["red", "amber", "green", "cyan", "blue", "purple", "pink"];
  const pieces = calm
    ? ""
    : `<div class="confetti" aria-hidden="true">${Array.from({ length: 36 }, (_, k) => {
        const style = `--x: ${Math.round(Math.random() * 100)}vw; --d: ${(0.9 + Math.random() * 1.2).toFixed(2)}s; --r: ${Math.round(Math.random() * 720 - 360)}deg; background: var(--pc-${colours[k % colours.length]})`;
        return `<i style="${style}"></i>`;
      }).join("")}</div>`;
  const el = document.createElement("div");
  el.className = "celebrate";
  el.innerHTML = `${pieces}<div class="celebrate-card" role="status">
      <strong>¡Proyecto completado!</strong>
      <span class="cname">${esc(project.name)}</span>
      <span class="star">★ ${stars} ${stars === 1 ? "tarea hecha" : "tareas hechas"}</span>
      <button type="button">Deshacer</button>
    </div>`;
  el.querySelector("button").addEventListener("click", () => {
    el.remove();
    undo();
  });
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 6000);
}

const NAME_TAKEN = "Ya hay un proyecto con ese nombre ahí."; // PRJ-05

function putProject(project) {
  projects = [...projects.filter((p) => p.id !== project.id), project];
  saveProjects();
}

/** CAP-08: without connection the new project waits on the device, like a card written down. */
function queueProject(entry) {
  savePendingProjects([...pendingProjects(), entry]);
  queuedOffline = true;
  toast("Sin conexión. Se crea cuando vuelva la señal.");
  return entry;
}

async function createProject(name, parentId = null) {
  if (name.length > 80) return toast("El nombre puede tener hasta 80 caracteres."), null;
  // PRJ-05: a sibling's name (archived and pending ones included) is refused before sending anything.
  const siblings = [...projects, ...pendingProjects()].filter((p) => (p.parentId ?? null) === parentId);
  if (siblings.some((p) => p.name.toLowerCase() === name.toLowerCase())) return toast(NAME_TAKEN), null;
  // ADR-0007: the id makes a retry of this creation create nothing new.
  const entry = { id: crypto.randomUUID(), name, parentId, createdAt: new Date().toISOString() };
  if (isOffline()) return queueProject(entry);
  try {
    const body = { id: entry.id, name };
    if (parentId) body.parentId = parentId;
    const { status, data } = await api("POST", "/api/projects", body);
    if (status === 201 || status === 200) {
      putProject(data);
      toast("Proyecto creado");
      return data;
    }
    toast(status === 409 ? NAME_TAKEN : `No se pudo crear: ${data?.error ?? status}`);
  } catch (error) {
    if (error instanceof Offline) return queueProject(entry);
    handleError(error);
  }
  return null;
}

/**
 * Sends a change with the project's version (ADR-0005). Archiving and restoring carry the sub-projects along.
 * Answers "ok", "taken" (PRJ-05: nothing saved, keep the form) or "failed" (the screen shows the server's version).
 */
async function changeProject(project, patch) {
  try {
    const { status, data } = await api("PATCH", `/api/projects/${project.id}`, { ...patch, version: project.version });
    if (status === 200) {
      // These change other projects of the branch too (PRJ-22, PRJ-36 to PRJ-38).
      if (["archived", "completed", "kind", "parentId"].some((k) => k in patch)) await loadProjects();
      else putProject(data);
      return "ok";
    }
    if (status === 409 && data?.current) {
      putProject(data.current);
      toast("Este proyecto cambió en otro lado. Te muestro la versión actual.");
    } else if (status === 409) {
      toast(NAME_TAKEN);
      return "taken";
    } else {
      toast(`No se pudo guardar: ${data?.error ?? status}`);
      await loadProjects();
    }
  } catch (error) {
    handleError(error);
  }
  return "failed";
}

// ---------- creating (offline-capable, CAP-06 and CAP-08) ----------

/** CAP-06/CAP-08: "Se enviaron 2 tarjetas anotadas y 1 proyecto creado sin conexión". */
function sentMessage(cardCount, projectCount) {
  const parts = [];
  if (cardCount) parts.push(cardCount === 1 ? "1 tarjeta anotada" : `${cardCount} tarjetas anotadas`);
  if (projectCount) parts.push(projectCount === 1 ? "1 proyecto creado" : `${projectCount} proyectos creados`);
  return `Se ${cardCount + projectCount === 1 ? "envió" : "enviaron"} ${parts.join(" y ")} sin conexión`;
}

/** Sends a request of the queue; losing the network again keeps everything queued. */
async function sendQueued(path, body) {
  try {
    return await api("POST", path, body);
  } catch (error) {
    if (error instanceof Offline) queuedOffline = true;
    throw error;
  }
}

/**
 * Sends what waits on the device: projects first, then cards (CAP-06, CAP-08). Answers true when it left a notice
 * on screen (something could not be created), so that the caller does not clear it.
 */
async function sendPending() {
  let warned = false;
  let sentProjects = 0;
  for (const p of pendingProjects()) {
    const body = { id: p.id, name: p.name };
    if (p.parentId) body.parentId = p.parentId;
    const { status, data } = await sendQueued("/api/projects", body);
    if (status === 201 || status === 200) {
      sentProjects += 1;
      putProject(data);
    } else if (status >= 400 && status < 500) {
      // CAP-08: e.g. a sibling took the name meanwhile (409 without `current`, PRJ-19). Nothing is created.
      const why = status === 409 && !data?.current ? "ya hay uno con ese nombre ahí." : data?.error ?? status;
      showNotice(`No se creó el proyecto «${p.name}»: ${why}`);
      warned = true;
    } else {
      return warned; // server problem: keep it queued
    }
    savePendingProjects(pendingProjects().filter((x) => x.id !== p.id));
  }
  let sent = 0;
  for (const p of pending()) {
    const body = { id: p.id, text: p.text, state: p.state };
    if (p.day) body.day = p.day;
    if (p.links?.length) body.links = p.links;
    if (p.projectId) body.projectId = p.projectId;
    const { status, data } = await sendQueued("/api/cards", body);
    if (status === 201 || status === 200) {
      sent += 1;
      cards = [...cards.filter((c) => c.id !== data.id), data];
    } else if (status >= 400 && status < 500) {
      showNotice(`No se pudo guardar algo que anotaste: ${data?.error ?? status}`);
      warned = true;
    } else {
      return warned; // server problem: keep it queued
    }
    savePending(pending().filter((x) => x.id !== p.id));
    saveCache();
  }
  // CAP-06/CAP-08: say how many waited for the connection.
  if ((sent || sentProjects) && queuedOffline) toast(sentMessage(sent, sentProjects));
  if (!pending().length && !pendingProjects().length) queuedOffline = false;
  return warned;
}

// ---------- sharing from other apps (CAP-02 to CAP-04) ----------

/**
 * Android's share sheet opens "/?title=…&text=…&url=…" (manifest share_target). The shared thing becomes an
 * Inbox card through the same queue as writing down, so it also works offline (CAP-06).
 */
function takeShare() {
  const q = new URLSearchParams(location.search);
  if (!["title", "text", "url"].some((k) => q.get(k))) return;
  history.replaceState(null, "", "/"); // reloading must not share again
  const title = (q.get("title") ?? "").trim();
  let text = (q.get("text") ?? "").trim();
  let url = (q.get("url") ?? "").trim();
  if (!url) url = text.match(/https?:\/\/\S+/i)?.[0] ?? ""; // many apps send the link inside the text
  if (url) text = text.split(url).join(" ").replace(/\s+/g, " ").trim();
  const name = (title || text).slice(0, 500);
  tab = "inbox";
  writeLocal(TAB_KEY, tab);

  // CAP-04: the same share again within a minute creates nothing.
  const key = `${name}\n${url}`;
  const last = readLocal(SHARE_KEY, null);
  if (last?.key === key && Date.now() - last.at < 60_000) return toast("Ya estaba en el Inbox");
  writeLocal(SHARE_KEY, { key, at: Date.now() });

  // Only a link: the server names the card after the site (CARD-27).
  const entry = { id: crypto.randomUUID(), text: name || url, state: "inbox", day: null, createdAt: new Date().toISOString() };
  if (name && url) entry.links = [{ url, title: "" }];
  savePending([...pending(), entry]);
  toast("Guardado en el Inbox");
}

$("#add-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = $("#add-input");
  const text = input.value.trim();
  if (!text || tab === "archivo" || tab === "reporte") return; // CARD-03
  const host = boxProject();
  if (host) {
    // PRJ-26: on a project's page the box writes a task down in that project's Pila.
    input.value = "";
    savePending([...pending(), { id: crypto.randomUUID(), text, state: "backlog", day: null, projectId: host.id, createdAt: new Date().toISOString() }]);
    render();
    toast(`Anotado en la Pila de ${host.name}`);
    try {
      if (!(await sendPending())) clearNotice();
    } catch (error) {
      handleError(error);
    }
    return render();
  }
  if (tab === "proyectos" && !query) {
    // PRJ-01: in Proyectos the box creates a top-level project.
    if (await createProject(text)) input.value = "";
    return render();
  }
  input.value = "";
  const target = { inbox: ["inbox"], hoy: ["week", todayISO()], semana: ["week", null], pila: ["backlog"], referencias: ["reference"] }[tab];
  const [state, day = null] = target;
  if (query) clearSearch();
  savePending([...pending(), { id: crypto.randomUUID(), text, state, day, createdAt: new Date().toISOString() }]);
  render();
  toast(`Anotado en ${ADD_TO[tab]}`); // CARD-01
  try {
    if (!(await sendPending())) clearNotice();
  } catch (error) {
    handleError(error);
  }
  render();
});

// ---------- loading ----------

async function load() {
  if (loading) return;
  loading = true;
  try {
    const warned = await sendPending();
    const [cardList, projectList] = await Promise.all([api("GET", "/api/cards"), api("GET", "/api/projects")]);
    if (cardList.status === 200) {
      cards = cardList.data;
      saveCache();
    }
    if (projectList.status === 200) {
      projects = projectList.data;
      saveProjects();
    }
    if (cardList.status === 200 && projectList.status === 200) {
      if (!warned) clearNotice();
      document.body.dataset.synced = "1";
    }
  } catch (error) {
    handleError(error);
  } finally {
    loading = false;
    render();
  }
}

async function loadProjects() {
  const { status, data } = await api("GET", "/api/projects");
  if (status === 200) {
    projects = data;
    saveProjects();
  }
}

// ---------- events ----------

function setTab(t) {
  tab = TABS.includes(t) ? t : "inbox";
  editing = null;
  otherDay = null;
  discardAsk = null;
  reportWeek = null; // REP-02: the tab opens on the current week
  inline = null;
  openProject = null;
  projectForm = null;
  archivedOpen = false;
  completedOpen = false;
  completing = null;
  badge = null;
  if (query) clearSearch(false);
  writeLocal(TAB_KEY, tab); // VIEW-03
  draw();
}

function clearSearch(redraw = true) {
  query = "";
  $("#search-input").value = "";
  if (redraw) draw();
}

document.addEventListener("click", (event) => {
  // PRJ-14: the counter's list opens on tap and closes on a tap outside it.
  if (event.target.closest(".pbadge")) return setBadge(badge === "click" ? null : "click");
  if (badge && !event.target.closest(".ppop")) setBadge(null);
  const pf = event.target.closest("[data-pfilter]");
  if (pf) {
    event.preventDefault(); // inside a <summary>: filter, do not unfold
    pilaFilter = pf.dataset.pfilter; // PRJ-34
    badge = null;
    draw();
    return window.scrollTo(0, 0);
  }
  if (event.target.closest("[data-pfilter-clear]")) {
    pilaFilter = null;
    return draw();
  }

  const toProject = event.target.closest("[data-project]");
  if (toProject) {
    // A row of the tree, a project chip on a card (PRJ-07) or a part of the path (PRJ-11).
    tab = "proyectos";
    writeLocal(TAB_KEY, tab);
    openProject = toProject.dataset.project || null;
    projectForm = null;
    editing = null;
    inline = null;
    badge = null;
    if (query) clearSearch(false);
    draw();
    return window.scrollTo(0, 0);
  }
  const pact = event.target.closest("[data-pact]");
  if (pact) return projectAction(pact.dataset.pact, findProject(pact.dataset.pid));

  const copy = event.target.closest("a[data-copy]");
  if (copy) {
    const card = find(copy.dataset.copy);
    if (card && navigator.clipboard) navigator.clipboard.writeText(claudePrompt(card)).catch(() => {});
    toast("Abriendo Claude. El pedido también quedó copiado.");
    return;
  }
  const week = event.target.closest("[data-week]");
  if (week && !week.disabled) {
    // REP-02: ‹ and › move one week; never past the current one.
    const current = mondayOf(todayISO());
    const next = addDays(reportWeek ?? current, 7 * Number(week.dataset.week));
    reportWeek = next >= current ? null : next;
    return draw();
  }
  const go = event.target.closest("[data-gotab]");
  if (go) return setTab(go.dataset.gotab);
  const tabBtn = event.target.closest("nav.tabs button[data-tab]");
  if (tabBtn) return setTab(tabBtn.dataset.tab);

  const el = event.target.closest("[data-act]");
  if (!el || el.tagName === "SELECT" || el.tagName === "INPUT") return;
  const act = el.dataset.act;
  const card = find(el.dataset.id);
  if (isOffline() && ["up", "down", "to", "inline", "edit", "addlink", "pick", "skip", "endrepeat"].includes(act)) return; // CAP-07

  if ((act === "up" || act === "down") && (card || findProject(el.dataset.id))) {
    // CARD-21 for cards, PRJ-28 for projects.
    const id = el.dataset.id;
    const item = el.closest("[data-group]");
    const els = groupEls(item.dataset.group);
    const k = els.indexOf(item);
    const j = act === "up" ? k - 1 : k + 1;
    if (k < 0 || j < 0 || j >= els.length) return;
    const ids = els.map((x) => x.dataset.item);
    [ids[k], ids[j]] = [ids[j], ids[k]];
    saveOrder(ids, item.dataset.group);
    draw();
    const again = document.querySelector(`[data-item="${CSS.escape(id)}"] .rail [data-act="${act}"]`);
    if (again && !again.disabled) again.focus();
    else document.querySelector(`[data-item="${CSS.escape(id)}"] .grip`)?.focus();
  } else if (act === "to" && card) {
    moveTo(card, el.dataset.to);
  } else if ((act === "skip" || act === "endrepeat") && card) {
    discardRepeating(card, act === "skip");
  } else if (act === "discardcancel") {
    discardAsk = null;
    render();
  } else if (act === "pick" && card) {
    openSheet(card);
  } else if (act === "inline" && card) {
    if (event.target.closest("a")) return;
    editing = null;
    inline = { id: card.id, field: el.dataset.field };
    draw();
    const ta = document.querySelector(`textarea[data-inline="${CSS.escape(card.id)}"]`);
    if (ta) {
      autosize(ta);
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  } else if (act === "edit" && card) {
    inline = null;
    editing = card.id;
    draw();
    document.querySelector(`form[data-form="${CSS.escape(card.id)}"] input[name="text"]`)?.focus();
  } else if (act === "addlink" && card) {
    inline = null;
    editing = card.id;
    draw();
    const f = document.querySelector(`form[data-form="${CSS.escape(card.id)}"] input[name="lkUrl"]`);
    if (f) {
      f.scrollIntoView({ block: "center" });
      f.focus();
    }
  } else if (act === "lkdel") {
    el.closest("li")?.remove();
  } else if (act === "lkadd") {
    const form = el.closest("form");
    const url = form.elements.lkUrl.value.trim();
    const title = form.elements.lkTitle.value.trim();
    if (!/^https?:\/\//i.test(url)) return toast("Pegá un link que empiece con http:// o https://");
    const li = document.createElement("li");
    li.dataset.url = url;
    li.dataset.title = title;
    li.innerHTML = `<span>${title ? esc(title) + " · " : ""}<a href="${esc(url)}" target="_blank" rel="noopener">${esc(siteName(url))}</a></span><button type="button" class="ghost danger" data-act="lkdel">Quitar</button>`;
    form.querySelector("[data-lklist]").appendChild(li);
    form.elements.lkUrl.value = "";
    form.elements.lkTitle.value = "";
    form.elements.lkUrl.focus();
  } else if (act === "cancel") {
    editing = null;
    draw();
  }
});

document.addEventListener("change", (event) => {
  const el = event.target;
  const card = find(el.dataset?.id);
  if (!card) return;
  if (el.dataset.act === "done" && el.checked) markDone(card);
  else if (el.dataset.act === "day") chooseDay(card, el.value);
  else if (el.dataset.act === "otherday") {
    if (el.value) chooseDay(card, el.value);
  }
  else if (el.dataset.act === "time") {
    write(card.id, { time: el.value || null });
    toast(el.value ? `A las ${el.value}` : "Sin hora");
  }
});

async function projectAction(act, project) {
  if (act === "close") {
    projectForm = null;
    return draw();
  }
  if (!project) return;
  if (act === "edit" || act === "newsub") {
    projectForm = act === "edit" ? { id: project.id } : { parentId: project.id };
    draw();
    document.querySelector('[data-pform] input[name="name"], [data-newsub] input[name="name"]')?.focus();
  } else if (act === "archive") {
    // PRJ-12: hides it and its sub-projects; nothing is deleted.
    if ((await changeProject(project, { archived: true })) === "ok") {
      openProject = null;
      toast(`Archivado: ${project.name}`);
    }
    draw();
  } else if (act === "restore") {
    if ((await changeProject(project, { archived: false })) === "ok") toast(`Restaurado: ${project.name}`);
    draw();
  } else if (act === "complete") {
    // PRJ-30: with open cards, ask first.
    if (openCards(project).length) {
      completing = project.id;
      return draw();
    }
    await completeProject(project, false);
  } else if (act === "complete-discard" || act === "complete-keep") {
    await completeProject(project, act === "complete-discard");
  } else if (act === "complete-cancel") {
    completing = null;
    draw();
  } else if (act === "reopen") {
    // PRJ-32: the project and its sub-projects are active again.
    if ((await changeProject(project, { completed: false })) === "ok") toast(`Reabierto: ${project.name}`);
    draw();
  }
}

document.addEventListener("toggle", (event) => {
  if (event.target.matches?.("details.archived")) archivedOpen = event.target.open;
  if (event.target.matches?.("details.completed")) completedOpen = event.target.open;
}, true);

// PRJ-14: with a mouse, hovering the counter opens its list too.
document.addEventListener("pointerover", (event) => {
  if (event.pointerType !== "mouse") return;
  const inside = !!event.target.closest?.(".pbadge-wrap");
  if (inside && !badge) setBadge("hover");
  else if (!inside && badge === "hover") setBadge(null);
});

document.addEventListener("submit", async (event) => {
  const form = event.target.closest("form[data-pform], form[data-newsub]");
  if (!form) return;
  event.preventDefault();
  if (form.dataset.newsub) {
    const name = form.elements.name.value.trim();
    if (!name) return;
    if (await createProject(name, form.dataset.newsub)) projectForm = null;
    return draw();
  }
  const project = findProject(form.dataset.pform);
  if (!project) return;
  const f = form.elements;
  const next = {
    name: f.name.value.trim(),
    description: f.description.value.trim(),
    color: f.color.value || null,
    parentId: f.parentId.value || null,
  };
  if (f.kind) next.kind = f.kind.value; // PRJ-29: only top-level projects have "Tipo"
  if (!next.name) return toast("Escribí el nombre.");
  const patch = {};
  const stored = (k) => project[k] ?? (k === "description" ? "" : k === "kind" ? "project" : null);
  for (const [k, v] of Object.entries(next)) if (v !== stored(k)) patch[k] = v;
  if (patch.parentId === null && !next.color) delete patch.color; // to the top level: the server picks a colour (PRJ-02)
  const result = Object.keys(patch).length ? await changeProject(project, patch) : "none";
  if (result !== "taken") projectForm = null;
  draw();
  if (result === "ok") toast("Guardado");
});

/** CARD-16: the full editor sends only what changed. */
document.addEventListener("submit", (event) => {
  const form = event.target.closest("form[data-form]");
  if (!form) return;
  event.preventDefault();
  const card = find(form.dataset.form);
  if (!card) return;
  const f = form.elements;
  const links = [...form.querySelectorAll("[data-lklist] li")].map((li) => ({ url: li.dataset.url, title: li.dataset.title ?? "" }));
  const pendingUrl = f.lkUrl.value.trim();
  if (/^https?:\/\//i.test(pendingUrl)) links.push({ url: pendingUrl, title: f.lkTitle.value.trim() });
  const next = {
    text: f.text.value.trim(),
    note: f.note.value.trim(),
    state: f.state.value,
    dueDate: f.dueDate.value || null,
    projectId: f.projectId.value || null,
    links,
  };
  if (!next.text) return toast("Escribí qué es.");
  // CARD-37: the repeat, for an open card with a day.
  const rule = readRepeat(form);
  if (rule === undefined) return toast(f.repeatUnit.value === "week" ? "Elegí qué días se repite." : "Elegí el día del mes.");
  if (rule && !["inbox", "week", "backlog"].includes(next.state)) return toast("Solo se repite lo que está pendiente.");
  if (rule && !f.day.value) return toast("Elegí un día para que se repita.");
  next.repeat = rule;
  // CARD-26: open cards keep a day (any date, CARD-33) and a time only with it; the server places them by the day.
  if (["inbox", "week", "backlog"].includes(next.state)) {
    next.day = f.day.value || null;
    next.time = next.day ? f.time.value || null : null;
  }
  const patch = {};
  for (const [k, v] of Object.entries(next)) {
    if (JSON.stringify(v) !== JSON.stringify(card[k] ?? (k === "links" ? [] : k === "note" ? "" : null))) patch[k] = v;
  }
  if (patch.day !== undefined && patch.time === undefined && next.time) patch.time = next.time;
  editing = null;
  if (Object.keys(patch).length) {
    write(card.id, patch);
    toast(lateWarning(next.day, next.dueDate) ? `Guardado · ${lateWarning(next.day, next.dueDate)}` : "Guardado");
  } else {
    draw();
  }
});

function autosize(ta) {
  ta.style.height = "auto";
  ta.style.height = `${ta.scrollHeight}px`;
}

/** A touch screen with no mouse or trackpad, so no physical keyboard is assumed (CARD-15). */
const touchOnly = () => matchMedia("(hover: none) and (pointer: coarse)").matches;

/** CARD-15: Enter or leaving the field saves, Escape cancels. */
function finishInline(ta, save) {
  if (!inline || inline.id !== ta.dataset.inline) return;
  const { id, field } = inline;
  inline = null;
  const card = find(id);
  if (save && card) {
    const value = field === "text" ? ta.value.replace(/\s*\n\s*/g, " ").trim() : ta.value.trim();
    if ((field === "note" || value) && value !== (card[field] ?? "")) write(id, { [field]: value });
  }
  draw();
}

document.addEventListener("input", (event) => {
  if (event.target.dataset?.inline) autosize(event.target);
  const form = event.target.closest?.("form[data-form]");
  if (form && event.target.dataset?.rp !== undefined) repeatChanged(form, event.target);
  else if (form && event.target.name === "day") form.dataset.autoDay = "0"; // CARD-37: a day chosen by hand stays
});
document.addEventListener("keydown", (event) => {
  const ta = event.target;
  if (ta.dataset?.inline) {
    const note = ta.dataset.field === "note";
    if (event.key === "Enter" && note && event.ctrlKey && !event.isComposing) {
      // CARD-15: Ctrl+Enter is a line break in the note (Shift+Enter already is, natively).
      event.preventDefault();
      ta.setRangeText("\n", ta.selectionStart, ta.selectionEnd, "end");
      autosize(ta);
    } else if (event.key === "Enter" && note && touchOnly()) {
      // CARD-15: no Ctrl on a phone's keyboard, so Enter is a line break there; leaving the field saves.
    } else if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      finishInline(ta, true);
    } else if (event.key === "Escape") {
      event.preventDefault();
      finishInline(ta, false);
    }
    return;
  }
  if (event.key === "Enter" && event.ctrlKey && ta.closest?.("form[data-form]")) {
    // CARD-16: Ctrl+Enter saves the full editor; Enter in its note is a line break.
    event.preventDefault();
    return ta.closest("form[data-form]").requestSubmit();
  }
  const grip = ta.closest?.(".grip");
  if (grip && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
    event.preventDefault();
    grip
      .closest(".rail")
      ?.querySelector(`[data-act="${event.key === "ArrowUp" ? "up" : "down"}"]:not(:disabled)`)
      ?.click();
    document.querySelector(`[data-item="${CSS.escape(grip.dataset.grip)}"] .grip`)?.focus();
  }
});
document.addEventListener("focusout", (event) => {
  if (event.target.dataset?.inline) finishInline(event.target, true);
});

let searchTimer;
$("#search-input").addEventListener("input", (event) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    query = event.target.value.trim();
    editing = null;
    draw();
  }, 120);
});

// PRJ-25: the chosen colour's name beside the label.
document.addEventListener("change", (event) => {
  const radio = event.target.closest?.('form[data-pform] input[name="color"]');
  if (!radio) return;
  const name = radio.closest("fieldset").querySelector(".color-name");
  name.textContent = radio.getAttribute("aria-label");
});

// ---------- choosing a project in one tap (PRJ-27) ----------

/** PRJ-31: a project is en curso when it or a sub-project has a this-week card. */
const enCurso = (p) => inProject(p).some((c) => c.state === "week");

function sheetRows(q) {
  const active = tree()
    .map(({ project }) => project)
    .filter((p) => !p.pending);
  const match = (p) => !q || fold(pathOf(p).join(" › ")).includes(fold(q));
  const row = (p) =>
    `<button type="button" class="sheet-row" data-pick="${esc(p.id)}"><span class="dot" style="background: var(--pc-${colorOf(p) ?? "none"})" aria-hidden="true"></span>${wrench(p)}<span class="sheet-name">${esc(pathOf(p).join(" › "))}</span></button>`;
  const groups = [
    ["En curso", active.filter((p) => enCurso(p))],
    ["Por prioridad", active.filter((p) => !enCurso(p) && !isMaint(p))],
    ["Mantenimiento", active.filter((p) => !enCurso(p) && isMaint(p))],
  ];
  const html = groups
    .map(([title, list]) => [title, list.filter(match)])
    .filter(([, list]) => list.length)
    .map(([title, list]) => `<div class="sheet-group">${esc(title)}</div>${list.map(row).join("")}`)
    .join("");
  return html || `<p class="sheet-empty">Ningún proyecto dice «${esc(q)}».</p>`;
}

function openSheet(card) {
  picking = card.id;
  let el = $("#sheet");
  if (!el) {
    el = document.createElement("div");
    el.id = "sheet";
    document.body.appendChild(el);
  }
  el.innerHTML = `<div class="sheet-backdrop" data-sheet="close"></div>
    <div class="sheet-panel" role="dialog" aria-modal="true" aria-label="Elegir proyecto">
      <div class="sheet-handle" aria-hidden="true"></div>
      <p class="sheet-for">Proyecto para <strong>${esc(card.text)}</strong></p>
      <input type="search" class="search sheet-search" aria-label="Buscar proyecto" placeholder="Buscar proyecto…" autocomplete="off">
      <div class="sheet-list">${sheetRows("")}</div>
      <div class="sheet-foot"><span class="hint-inline">Un toque guarda</span><button type="button" class="ghost" data-pick="">Sin proyecto</button></div>
    </div>`;
  el.hidden = false;
  document.body.classList.add("sheet-open");
  el.querySelector(".sheet-search").focus({ preventScroll: true });
}

function closeSheet() {
  picking = null;
  const el = $("#sheet");
  if (el) {
    el.hidden = true;
    el.innerHTML = "";
  }
  document.body.classList.remove("sheet-open");
}

document.addEventListener("input", (event) => {
  if (!event.target.matches?.(".sheet-search")) return;
  $("#sheet .sheet-list").innerHTML = sheetRows(event.target.value.trim());
});
document.addEventListener("click", (event) => {
  if (!picking) return;
  if (event.target.closest('[data-sheet="close"]')) return closeSheet();
  const pick = event.target.closest("[data-pick]");
  if (!pick) return;
  const card = find(picking);
  const projectId = pick.dataset.pick || null;
  closeSheet();
  if (!card || (card.projectId ?? null) === projectId) return;
  write(card.id, { projectId }); // keeps its days in stage and its place (PRJ-23); CARD-17 on a stale version
  const p = findProject(projectId);
  toast(p ? `Proyecto: ${pathOf(p).join(" › ")}` : "Sin proyecto");
});
document.addEventListener("keydown", (event) => {
  if (picking && event.key === "Escape") {
    event.preventDefault();
    closeSheet();
  }
});

// ---------- drag to reorder (CARD-21) ----------

document.addEventListener("pointerdown", (event) => {
  const grip = event.target.closest(".grip");
  if (!grip || event.button > 0 || isOffline()) return;
  const item = grip.closest("[data-group]");
  if (!item) return;
  event.preventDefault();
  const rect = item.getBoundingClientRect();
  const placeholder = document.createElement("div");
  placeholder.className = "drop-ph";
  placeholder.style.height = `${rect.height}px`;
  item.before(placeholder);
  const group = item.dataset.group;
  const before = groupEls(group).map((x) => x.dataset.item);
  Object.assign(item.style, { position: "fixed", left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, margin: "0" });
  item.classList.add("lifting");
  document.body.classList.add("is-dragging");
  drag = { item, placeholder, group, before, offset: event.clientY - rect.top, pointer: event.pointerId };
  grip.setPointerCapture?.(event.pointerId);
});

document.addEventListener("pointermove", (event) => {
  if (!drag || event.pointerId !== drag.pointer) return;
  event.preventDefault();
  drag.item.style.top = `${event.clientY - drag.offset}px`;
  const others = groupEls(drag.group).filter((x) => x !== drag.item);
  const target = others.find((x) => {
    const r = x.getBoundingClientRect();
    return event.clientY < r.top + r.height / 2;
  });
  if (target) {
    if (target.previousElementSibling !== drag.placeholder) target.before(drag.placeholder);
  } else if (others.length) {
    others[others.length - 1].after(drag.placeholder);
  }
  const edge = 70;
  if (event.clientY < edge) window.scrollBy(0, -12);
  else if (event.clientY > window.innerHeight - edge) window.scrollBy(0, 12);
});

function endDrag(cancel) {
  if (!drag) return;
  const { item, placeholder, group, before } = drag;
  placeholder.replaceWith(item);
  item.removeAttribute("style");
  item.classList.remove("lifting");
  document.body.classList.remove("is-dragging");
  drag = null;
  dirty = false;
  const after = groupEls(group).map((x) => x.dataset.item);
  if (!cancel && after.join() !== before.join()) saveOrder(after, group);
  draw();
}

document.addEventListener("pointerup", (event) => drag && event.pointerId === drag.pointer && endDrag(false));
document.addEventListener("pointercancel", () => endDrag(true));

// ---------- startup ----------

$("#today").textContent = new Intl.DateTimeFormat("es-AR", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" }).format(new Date());
tab = TABS.includes(readLocal(TAB_KEY, "inbox")) ? readLocal(TAB_KEY, "inbox") : "inbox";
cards = readLocal(CACHE_KEY, []);
projects = readLocal(PROJECTS_KEY, []);
takeShare();
draw();
load();

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") load();
});
window.addEventListener("online", () => {
  netDown = false;
  load();
});
window.addEventListener("offline", render);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch((error) => console.warn("Service worker:", error));
}

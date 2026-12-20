// Precios del Convenio Marco y del mercado privado. Loads data/data.json, written by
// fa_vs_f88_site.py in the 2nd-year-paper repo, and draws the filters and the tabs:
// Modelos, Evolución, Compradores, Proveedores, Alertas, Mapa and Tienda 2025 (which
// loads data/tienda.json, from the same script, when it first opens).

const REGION_ORDER = [15, 1, 2, 3, 4, 5, 13, 6, 7, 16, 8, 9, 14, 10, 11, 12]; // north to south
const ALL = "all";
// Sorted A-Z on a first click
const TEXT_KEYS = new Set(["model", "sector", "unit", "product", "region_name", "version",
  "dealer", "link"]);
const fmtInt = new Intl.NumberFormat("es-CL");
const fmt1 = new Intl.NumberFormat("es-CL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtGap = new Intl.NumberFormat("es-CL",
  { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "exceptZero" });
const fmtDate = new Intl.DateTimeFormat("es-CL",
  { day: "numeric", month: "long", year: "numeric" });
const TABS = ["modelos", "evolucion", "compradores", "proveedores", "alertas", "mapa",
  "tienda"];
// Alertas tab: a purchase can be flagged only when its model had at least this many
// private sales with a price in its region and year; the rules a visitor can choose
const FLAG_MIN_PRIVATE = 30;
const overP90 = p => p.share_less >= 90;  // paid more than 90 % of private buyers
const over15 = p => p.gap > 15;           // more than 15 % above the private mean
const FLAG_RULES = new Map([
  ["p90", ["sobre el percentil 90 privado", overP90]],
  ["gap15", ["más de 15 % sobre la media privada", over15]],
  ["ambas", ["sobre el percentil 90 y más de 15 % sobre la media privada",
    p => overP90(p) && over15(p)]],
]);
const PRIVATE_END = "2026-10-19";  // last sale date in the F88 extract from the TGR
const MIN_TREND_YEARS = 3;  // the trend tab lists models bought in at least this many years
// Tienda 2025 tab: a model's private prices are shown, and compared, only when it had at
// least this many private sales with a price (as in fa_vs_f88_site.py); store pages
const STORE_MIN_PRIVATE = 20;
const STORE_URL = "https://conveniomarco4.mercadopublico.cl/vehiculos2025/";
// A purchase order's public page in Mercado Público, followed by its code
const ORDER_URL =
  "https://www.mercadopublico.cl/PurchaseOrder/Modules/PO/DetailsPurchaseOrder.aspx?codigoOC=";
let STORE = null;          // data/tienda.json: date, cells, offers and private cells
let STORE_PRIV = null;     // its private cells by "region|model"; region 0 = whole country
let storeLoad = null;      // the load of data/tienda.json, once started
let selectedStore = null;  // the clicked store row, as "region|model"
let DATA = null;
let YEARS = null;   // years with purchases, oldest first
let CELLS = null;   // private cells by "region|model|year"; region 0 is the whole country
let BUYERS = null;  // buying unit code -> its latest unit name, institution and sector
let DEALERS = null; // dealer RUT -> its latest name
let GEO = null;     // the 16 regions' outlines (data/regiones.geojson)
let REGION_NAMES = null;  // region code -> name
// Open tab: from the address (#modelos, #evolucion, ...), else Modelos
let currentTab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : "modelos";

const byId = id => document.getElementById(id);
// Private cell of a region (0 = whole country), model and year; undefined if none
const cellOf = (region, model, year) => CELLS.get(`${region}|${model}|${year}`);
// Selected year, and the region whose private cells apply (0 for "Todas las regiones")
const selectedYear = () => Number(byId("year").value);
const cellRegion = () => {
  const region = byId("region").value;
  return region === ALL ? 0 : Number(region);
};
// Lower case without accents, for the buyer search
const fold = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

// State: the clicked model, buyer unit and dealer (RUT), and each table's sort column
// and direction (-1 = largest first)
let selectedModel = null;
let selectedBuyer = null;
let selectedDealer = null;
const sorts = {
  models: { key: "faCars", dir: -1 },
  sectors: { key: "cars", dir: -1 },
  buyers: { key: "cars", dir: -1 },
  dealers: { key: "cars", dir: -1 },
  flags: { key: "gap", dir: -1 },
  store: { key: "gap", dir: -1 },
  offers: { key: "price", dir: 1 },
};

// Table columns: key in a row, header, and how a value is shown (text or a DOM node)
const pesos = v => fmtInt.format(Math.round(v));
const gapText = v => `${fmtGap.format(v)} %`;
const pctText = v => `${fmt1.format(v)} %`;
const MODEL_COLUMNS = [
  ["model", "Modelo", v => v],
  ["faCars", "Autos CM", v => fmtInt.format(v)],
  ["privCars", "Autos privados", v => fmtInt.format(v)],
  ["faMean", "Precio CM medio", pesos],
  ["privMean", "Precio privado medio", pesos],
  ["gap", "Diferencia", gapText],
  ["share", "% de privados que pagaron menos", pctText],
];
const GROUP_COLUMNS = [  // shared by the sector and buyer tables
  ["cars", "Autos CM", v => fmtInt.format(v)],
  ["models", "Modelos", v => fmtInt.format(v)],
  ["faMean", "Precio CM medio", pesos],
  ["privMean", "Precio privado medio, mismos modelos", pesos],
  ["gap", "Diferencia", gapText],
  ["share", "% de privados que pagaron menos", pctText],
];
const SECTOR_COLUMNS = [["sector", "Sector", v => v], ...GROUP_COLUMNS];
const BUYER_COLUMNS = [
  ["unit", "Unidad de compra", (v, row) => unitCell(row)],
  ["sector", "Sector", v => v],
  ...GROUP_COLUMNS,
];
const DEALER_COLUMNS = [["dealer", "Proveedor", (v, row) => withSub(v, row.rut)],
  ...GROUP_COLUMNS];
// One purchase line per row; its share of private buyers who paid less is shown as
// "más de 95 %" or "menos de 5 %" outside the percentiles' range
const shareText = row => (row.share_label.startsWith(">") ? "más de 95 %"
  : row.share_label.startsWith("<") ? "menos de 5 %" : pctText(row.share_less));
const FLAG_COLUMNS = [
  ["date", "Fecha y orden de compra",
    (v, row) => withSub(v, externalLink(ORDER_URL + encodeURIComponent(row.order), row.order))],
  ["unit", "Unidad de compra", (v, row) => unitCell(row)],
  ["region_name", "Región", v => shortRegion(v)],
  ["product", "Producto", v => v],
  ["cars", "Autos", v => fmtInt.format(v)],
  ["net", "Precio CM", pesos],
  ["private_mean", "Precio privado medio", pesos],
  ["gap", "Diferencia", gapText],
  ["share_less", "% de privados que pagaron menos", (v, row) => shareText(row)],
];
// Store tab: one row per model and region (the region column only for "Todas las
// regiones"); then one row per offer of the clicked row
const STORE_COLUMNS = [
  ["model", "Modelo", v => v],
  ["region_name", "Región", v => shortRegion(v)],
  ["offers", "Ofertas", v => fmtInt.format(v)],
  ["price", "Precio más bajo", pesos],
  ["private_cars", "Ventas privadas en la región", v => fmtInt.format(v)],
  ["private_mean", "Precio privado medio, región", pesos],
  ["gap", "Diferencia", gapText],
  ["share_less", "% de privados que pagaron menos", (v, row) => shareText(row)],
  ["country_mean", "Precio privado medio, país", pesos],
];
const OFFER_COLUMNS = [
  ["version", "Versión", v => v],
  ["dealer", "Proveedor", v => v],
  ["price", "Precio", pesos],
  ["link", "Ficha", v => externalLink(STORE_URL + v, "Ver en la tienda")],
];

// Link opening another site in a new tab; a click on it does not also select its row
function externalLink(href, text) {
  const a = document.createElement("a");
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener";
  a.textContent = text;
  a.addEventListener("click", e => e.stopPropagation());
  return a;
}

// A table cell's text with a second line underneath (text or a link), smaller and gray
function withSub(text, subText) {
  const cell = document.createDocumentFragment();
  const sub = document.createElement("span");
  sub.className = "sub";
  sub.append(subText);
  cell.append(text, sub);
  return cell;
}
// A unit's name with its institution underneath
const unitCell = row => withSub(row.unit, row.institution);

// Adds one <option> per [value, label] pair to a <select>, marking `selected`
function fillSelect(select, options, selected) {
  for (const [value, label] of options) {
    select.add(new Option(label, value, false, String(value) === String(selected)));
  }
}

// Purchases of the selected year and region ("all" keeps every region; the trend tab
// shows every year, the map tab every region) and, unless left out, of the selected
// sector, buyer unit and dealer
function selection({ sector = true, buyer = true, dealer = true } = {}) {
  const year = currentTab === "evolucion" ? ALL : selectedYear();
  const region = currentTab === "mapa" ? ALL : byId("region").value;
  const sec = byId("sector").value;
  return DATA.purchases.filter(p => (year === ALL || p.year === year)
    && (region === ALL || p.region === Number(region))
    && (!sector || sec === ALL || p.sector === sec)
    && (!buyer || selectedBuyer === null || p.buyer_code === selectedBuyer)
    && (!dealer || selectedDealer === null || p.dealer_rut === selectedDealer));
}

// Purchase lines grouped by the value of `key`, as a Map from value to lines
function groupBy(lines, key) {
  const groups = new Map();
  for (const p of lines) {
    if (!groups.has(p[key])) groups.set(p[key], []);
    groups.get(p[key]).push(p);
  }
  return groups;
}

// Car-weighted mean of `field` over the lines that have it; null when none does
function carMean(lines, field) {
  const has = lines.filter(p => p[field] !== null);
  const cars = has.reduce((sum, p) => sum + p.cars, 0);
  return cars ? has.reduce((sum, p) => sum + p.cars * p[field], 0) / cars : null;
}

// One row per model in the selection, with the private cell of the selected region, or
// of the whole country for "Todas las regiones", in `year` (the selected one by default)
function modelRows(rows, year = selectedYear()) {
  return [...groupBy(rows, "model")].map(([model, lines]) => {
    const cell = cellOf(cellRegion(), model, year);
    const faMean = carMean(lines, "net");
    const privMean = cell ? cell.price_mean : null;
    return {
      model,
      faCars: lines.reduce((sum, p) => sum + p.cars, 0),
      privCars: cell ? cell.n_with_price : 0,
      faMean,
      privMean,
      gap: privMean ? 100 * (faMean / privMean - 1) : null,  // difference of the means
      share: carMean(lines, "share_less"),
    };
  });
}

// Figures of a sector or buyer: cars and models bought and, over the lines with a
// private price, the car-weighted mean price paid, the car-weighted mean of the private
// means of the same model, region and year, their difference, and the mean share of
// private buyers who paid less
function groupStats(lines) {
  const compared = lines.filter(p => p.private_mean !== null);
  const faMean = carMean(compared, "net");
  const privMean = carMean(compared, "private_mean");
  return {
    cars: lines.reduce((sum, p) => sum + p.cars, 0),
    models: new Set(lines.map(p => p.model)).size,
    faMean,
    privMean,
    gap: privMean ? 100 * (faMean / privMean - 1) : null,
    share: carMean(compared, "share_less"),
  };
}

// Order of two rows under a table's sort: empty values always last
function compareRows(a, b, sort) {
  const x = a[sort.key], y = b[sort.key];
  if (x === null || y === null) return (x === null) - (y === null);
  const order = typeof x === "string" ? x.localeCompare(y, "es") : x - y;
  return order * sort.dir;
}

// Header cell with a button that sorts its table by the column (a second click reverses)
function headerCell(key, label, sort) {
  const th = document.createElement("th");
  const button = document.createElement("button");
  const arrow = key === sort.key ? (sort.dir < 0 ? " ▼" : " ▲") : "";
  button.textContent = label + arrow;
  button.addEventListener("click", () => {
    sort.dir = key === sort.key ? -sort.dir : (TEXT_KEYS.has(key) ? 1 : -1);
    sort.key = key;
    render();
  });
  if (key === sort.key) th.setAttribute("aria-sort", sort.dir < 0 ? "descending" : "ascending");
  th.append(button);
  return th;
}

// Sortable table in its own scroll area. `isSelected` marks a row; `onSelect` runs when
// a row is clicked or Enter is pressed on it
function sortableTable(columns, rows, sort, isSelected, onSelect) {
  rows.sort((a, b) => compareRows(a, b, sort));
  const table = document.createElement("table");
  const head = table.createTHead().insertRow();
  for (const [key, label] of columns) head.append(headerCell(key, label, sort));
  const body = table.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    tr.tabIndex = 0;
    if (isSelected(row)) tr.classList.add("selected");
    for (const [key, , show] of columns) {
      tr.insertCell().append(row[key] === null ? "—" : show(row[key], row));
    }
    tr.addEventListener("click", () => onSelect(row));
    tr.addEventListener("keydown", e => { if (e.key === "Enter") onSelect(row); });
  }
  const scroll = document.createElement("div");
  scroll.className = "table-scroll";
  scroll.append(table);
  return scroll;
}

// Models table of the selection; clicking a row shows that model in the chart
function renderTable(rows) {
  const section = byId("table");
  section.replaceChildren();
  if (!rows.length) {
    section.textContent = "No hay compras del Convenio Marco para esta selección.";
    return;
  }
  const models = modelRows(rows).sort((a, b) => compareRows(a, b, sorts.models));
  // The chart shows the clicked model, or the first row when it is not in the selection
  if (!models.some(m => m.model === selectedModel)) selectedModel = models[0].model;
  const note = document.createElement("p");
  note.className = "note";
  note.textContent = "Precios netos de IVA, en pesos; medias ponderadas por autos. " +
    "Diferencia: precio CM medio respecto del precio privado medio. Con «Todas las " +
    "regiones», las medias son de todo el país. % de privados que pagaron menos: " +
    "promedio de la proporción de compradores privados del mismo modelo, región y año " +
    "que pagaron menos que cada compra (bajo el percentil 5 cuenta como 5 y sobre el " +
    "95 como 95).";
  section.append(sortableTable(MODEL_COLUMNS, models, sorts.models,
    m => m.model === selectedModel, m => { selectedModel = m.model; render(); }), note);
}

// Pesos as millions with one decimal, for chart labels
const millions = v => `${fmt1.format(v / 1e6)} millones`;
// Text from the data goes into Plotly's hover labels, which read <...> as markup
const plain = s => String(s).replace(/[<>]/g, "");
// A color role from style.css, so the chart follows the light or dark theme
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
// A date in words, e.g. "30 de noviembre de 2026"
const day = iso => fmtDate.format(new Date(`${iso}T12:00`));
// A private cell's percentiles 5, 25, 50, 75 and 95 (positions in its p5-p95 list)
const FIVE = [0, 4, 9, 14, 18];
const fivePct = cell => FIVE.map(i => fmt1.format(cell.pct[i] / 1e6)).join("; ");

// A private cell's prices as a horizontal box at height y: whiskers p5-p95, box p25-p75,
// line at the median
function privateBox(cell, y) {
  const [p5, p25, p50, p75, p95] = FIVE.map(i => cell.pct[i] / 1e6);
  return { type: "box", orientation: "h", y: [y], lowerfence: [p5], q1: [p25],
    median: [p50], q3: [p75], upperfence: [p95], width: 0.5, hoverinfo: "skip",
    line: { color: css("--series-1"), width: 2 }, fillcolor: css("--series-1") + "33" };
}

// Dashed reference line at a mean, labeled with its name and value at the top. The
// label sits on the outer side of its line so the two labels never overlap
function meanLine(value, name, outerRight) {
  const shape = { type: "line", x0: value / 1e6, x1: value / 1e6, yref: "paper",
    y0: 0, y1: 1, line: { dash: "dash", width: 1.5, color: css("--ink-2") } };
  const label = { x: value / 1e6, yref: "paper", y: 1, yanchor: "bottom",
    xanchor: outerRight ? "left" : "right", showarrow: false,
    text: `${name}: ${millions(value)}`, font: { color: css("--ink-2"), size: 12 } };
  return [shape, label];
}

// Price chart of the selected model in the selected region (or the whole country) and
// year: the private market's distribution as a box (whiskers p5-p95, box p25-p75, line
// at the median), each Convenio Marco purchase line as a dot (area grows with its
// cars), and the two car-weighted means as dashed lines
function renderChart(rows) {
  const section = byId("chart");
  section.replaceChildren();
  if (!rows.length) return;
  const year = selectedYear();
  const lines = rows.filter(p => p.model === selectedModel);
  const title = document.createElement("h2");
  const note = document.createElement("p");
  note.className = "note";
  const place = cellRegion() === 0 ? "todo el país" : lines[0].region_name;
  title.textContent = `${selectedModel}, ${place}, ${year}`;
  section.append(title);
  const cell = cellOf(cellRegion(), selectedModel, year);
  const priced = cell && cell.price_mean !== null;
  const faMean = carMean(lines, "net");
  const traces = [];
  const shapes = [], labels = [];
  if (priced) {
    traces.push(privateBox(cell, 1));
    const privateRight = cell.price_mean > faMean;
    for (const [value, name, right] of [[cell.price_mean, "Media privada", privateRight],
                                        [faMean, "Media CM", !privateRight]]) {
      const [shape, label] = meanLine(value, name, right);
      shapes.push(shape);
      labels.push(label);
    }
  } else {
    const [shape, label] = meanLine(faMean, "Media CM", true);
    shapes.push(shape);
    labels.push(label);
  }
  // Purchase dots spread vertically (golden-ratio steps) so equal prices stay visible
  traces.push({ type: "scatter", mode: "markers",
    x: lines.map(p => p.net / 1e6),
    y: lines.map((p, i) => -0.3 + 0.6 * ((i * 0.618034) % 1)),
    marker: { size: lines.map(p => Math.min(36, 10 * Math.sqrt(p.cars))),
      color: css("--series-2"), line: { width: 2, color: css("--surface") } },
    customdata: lines.map(p => [fmtInt.format(p.net), plain(p.unit), plain(p.institution),
      p.date, p.cars, p.gap === null ? "sin precio privado" : `${fmtGap.format(p.gap)} %`,
      plain(p.product), p.gran_compra ? "<br>Gran Compra" : "", plain(p.region_name)]),
    hovertemplate: "<b>$%{customdata[0]}</b> por auto, %{customdata[4]} autos" +
      "<br>Diferencia con la media privada de su región: %{customdata[5]}" +
      "<br>%{customdata[1]}, %{customdata[2]}<br>%{customdata[8]}" +
      "<br>%{customdata[3]}, %{customdata[6]}%{customdata[7]}<extra></extra>" });
  const plot = document.createElement("div");
  section.append(plot, note);
  Plotly.newPlot(plot, traces, {
    height: 300, margin: { l: 130, r: 30, t: 36, b: 50 }, showlegend: false,
    paper_bgcolor: css("--surface"), plot_bgcolor: css("--surface"), separators: ",.",
    font: { family: "system-ui, -apple-system, 'Segoe UI', sans-serif",
      color: css("--ink"), size: 13 },
    xaxis: { title: { text: "Precio neto por auto (millones de pesos)",
      font: { color: css("--ink-2") } }, gridcolor: css("--grid"), zeroline: false },
    yaxis: { tickvals: [0, 1], ticktext: ["Convenio Marco", "Mercado privado"],
      range: [-0.6, 1.6], fixedrange: true, showgrid: false, zeroline: false },
    hoverlabel: { bgcolor: css("--surface"), bordercolor: css("--grid"),
      font: { color: css("--ink") } },
    shapes, annotations: labels,
  }, { displayModeBar: false, responsive: true });
  // The box's values as text, so they are readable without hovering
  const cmCars = lines.reduce((sum, p) => sum + p.cars, 0);
  const priv = priced
    ? `Mercado privado: ${fmtInt.format(cell.n_with_price)} autos; percentiles 5, 25, ` +
      `50, 75 y 95: ${fivePct(cell)} millones; media ${millions(cell.price_mean)}. `
    : "Sin ventas privadas con precio de este modelo en este lugar y año. ";
  note.textContent = priv + `Convenio Marco: ${fmtInt.format(cmCars)} autos; media ` +
    `${millions(faMean)}. Cada punto es una línea de una orden de compra; su área ` +
    "crece con el número de autos.";
}

// Sets the sector filter and clears the buyer, whose unit may not be in the new sector
function setSector(value) {
  byId("sector").value = value;
  selectedBuyer = null;
  render();
}

// Buyers tab: every sector of the year and region (a click filters by it, a second
// click clears it), then the buying units of the selection that match the search box (a
// click limits the page to that unit's purchases and opens the Modelos tab)
function renderBuyers() {
  const sec = byId("sector").value;
  const sectors = [...groupBy(selection({ sector: false, buyer: false }), "sector")]
    .map(([sector, lines]) => ({ sector, ...groupStats(lines) }));
  byId("sectors").replaceChildren(sectors.length
    ? sortableTable(SECTOR_COLUMNS, sectors, sorts.sectors, r => r.sector === sec,
        r => setSector(r.sector === sec ? ALL : r.sector))
    : "No hay compras del Convenio Marco para esta selección.");
  const query = fold(byId("buyer-search").value.trim());
  const buyers = [...groupBy(selection({ buyer: false }), "buyer_code")]
    .map(([code, lines]) => ({ code, ...BUYERS.get(code), ...groupStats(lines) }))
    .filter(b => !query || fold(`${b.unit} ${b.institution}`).includes(query));
  byId("buyers").replaceChildren(buyers.length
    ? sortableTable(BUYER_COLUMNS, buyers, sorts.buyers, r => r.code === selectedBuyer,
        r => { selectedBuyer = r.code; showTab("modelos"); })
    : "Ninguna unidad de compra coincide con la selección y la búsqueda.");
}

// Dealers tab: the dealers of the selection (a click limits the page to that dealer's
// sales and opens the Modelos tab)
function renderDealers() {
  const dealers = [...groupBy(selection({ dealer: false }), "dealer_rut")]
    .map(([rut, lines]) => ({ rut, dealer: DEALERS.get(rut), ...groupStats(lines) }));
  byId("dealers").replaceChildren(dealers.length
    ? sortableTable(DEALER_COLUMNS, dealers, sorts.dealers, r => r.rut === selectedDealer,
        r => { selectedDealer = r.rut; showTab("modelos"); })
    : "No hay compras del Convenio Marco para esta selección.");
}

// Chips in the filter row naming the selected buyer unit and dealer, each with a button
// that clears it
function renderChip() {
  const chips = [];
  if (selectedBuyer !== null) {
    const b = BUYERS.get(selectedBuyer);
    chips.push([`Comprador: ${b.unit} (${b.institution})`, `comprador ${b.unit}`,
      () => { selectedBuyer = null; }]);
  }
  if (selectedDealer !== null) {
    const name = DEALERS.get(selectedDealer);
    chips.push([`Proveedor: ${name}`, `proveedor ${name}`, () => { selectedDealer = null; }]);
  }
  byId("buyer-chip").replaceChildren(...chips.map(([text, what, clear]) => {
    const button = document.createElement("button");
    button.textContent = `${text} ✕`;
    button.setAttribute("aria-label", `Quitar el filtro de ${what}`);
    button.addEventListener("click", () => { clear(); render(); });
    return button;
  }));
}

// Alertas tab: the purchase lines of the selection flagged under the chosen rule, among
// those whose model had at least FLAG_MIN_PRIVATE private sales with a price in their
// region and year. Clicking a line opens its model's chart in its region
function renderFlags() {
  const [label, flagged] = FLAG_RULES.get(byId("flag-rule").value);
  const compared = selection().filter(p => p.private_cars >= FLAG_MIN_PRIVATE);
  const rows = compared.filter(flagged);
  const cars = lines => lines.reduce((sum, p) => sum + p.cars, 0);
  byId("flag-summary").textContent = !compared.length
    ? "No hay compras comparables en esta selección."
    : `${fmtInt.format(cars(rows))} de ${fmtInt.format(cars(compared))} autos ` +
      `comparables (${fmt1.format(100 * cars(rows) / cars(compared))} %) se compraron ` +
      `${label}, en ${fmtInt.format(rows.length)} líneas de órdenes de compra.`;
  byId("flags").replaceChildren(rows.length
    ? sortableTable(FLAG_COLUMNS, rows, sorts.flags, () => false, p => {
        byId("region").value = String(p.region);
        selectedModel = p.model;
        showTab("modelos");
      })
    : "Ninguna compra de la selección cumple la condición.");
}

// Fills a model <select> with "Todos los modelos" and the models bought in `rows`,
// keeping the current choice when it is still there; returns the chosen value
function fillModelSelect(select, rows) {
  const models = [...new Set(rows.map(p => p.model))].sort((a, b) => a.localeCompare(b, "es"));
  const chosen = models.includes(select.value) ? select.value : ALL;
  select.replaceChildren();
  fillSelect(select, [[ALL, "Todos los modelos"], ...models.map(m => [m, m])], chosen);
  return chosen;
}

// Plotly layout shared by the trend, map and dot charts: colors, font and hover box
function baseLayout() {
  const surface = css("--surface");
  return { paper_bgcolor: surface, plot_bgcolor: surface, separators: ",.",
    font: { family: "system-ui, -apple-system, 'Segoe UI', sans-serif",
      color: css("--ink"), size: 13 },
    hoverlabel: { bgcolor: surface, bordercolor: css("--grid"), font: { color: css("--ink") } } };
}

// Trend tab: the CM mean and the private mean year by year, with the Diferencia above
// each year. For one model, each year is that model's row in the Modelos tab (private
// cell of the selected region, or of the whole country); for every model, each purchase
// is set against its own model's private mean, as in the Mapa tab. The model list holds
// only the models bought in at least MIN_TREND_YEARS different years of the selection
function renderTrend() {
  const rows = selection();
  const lasting = new Set([...groupBy(rows, "model")]
    .filter(([, lines]) => new Set(lines.map(p => p.year)).size >= MIN_TREND_YEARS)
    .map(([model]) => model));
  const chosen = fillModelSelect(byId("trend-model"), rows.filter(p => lasting.has(p.model)));
  const lines = chosen === ALL ? rows : rows.filter(p => p.model === chosen);
  const place = cellRegion() === 0 ? "todo el país" : REGION_NAMES.get(cellRegion());
  byId("trend-title").textContent = `${chosen === ALL ? "Todos los modelos" : chosen}, ${place}`;
  const plot = byId("trend");
  Plotly.purge(plot);
  plot.replaceChildren();
  if (!lines.length) {
    plot.textContent = "No hay compras del Convenio Marco para esta selección.";
    return;
  }
  const stats = YEARS.map(year => {
    const inYear = lines.filter(p => p.year === year);
    const s = !inYear.length ? { faMean: null, privMean: null, gap: null }
      : chosen === ALL ? groupStats(inYear) : modelRows(inYear, year)[0];
    return { year, cars: inYear.reduce((sum, p) => sum + p.cars, 0), privCars: s.privCars,
      faMean: s.faMean, privMean: s.privMean, gap: s.gap };
  });
  // Hover text: the cars behind each mean (private cars only for one model)
  const autos = n => (n ? ` (${fmtInt.format(n)} autos)` : "");
  const series = (key, name, color, cars) => ({ type: "scatter", mode: "lines+markers",
    name, x: YEARS, y: stats.map(s => (s[key] === null ? null : s[key] / 1e6)),
    customdata: stats.map(cars), line: { color, width: 2 },
    marker: { size: 9, color, line: { width: 2, color: css("--surface") } },
    hovertemplate: `${name}: %{y:.1f} millones%{customdata}<extra></extra>` });
  // The Diferencia of each year in a row above the plot, so it never meets the lines
  const label = { yref: "paper", y: 1, yanchor: "bottom", yshift: 6, showarrow: false,
    font: { color: css("--ink-2"), size: 12 } };
  const labels = [{ ...label, xref: "paper", x: 0, xanchor: "right", text: "Diferencia" },
    ...stats.filter(s => s.gap !== null).map(s => ({ ...label, x: s.year,
      text: gapText(s.gap) }))];
  Plotly.newPlot(plot, [
    series("faMean", "Convenio Marco", css("--series-2"), s => autos(s.cars)),
    series("privMean", chosen === ALL ? "Mercado privado, mismos modelos" : "Mercado privado",
      css("--series-1"), s => autos(s.privCars)),
  ], { ...baseLayout(), height: 440, margin: { l: 80, r: 30, t: 80, b: 40 },
    hovermode: "x unified", legend: { orientation: "h", x: 0, y: 1.2 },
    xaxis: { dtick: 1, tickformat: "d", showgrid: false, zeroline: false },
    yaxis: { title: { text: "Precio neto medio (millones de pesos)",
      font: { color: css("--ink-2") } }, gridcolor: css("--grid"), zeroline: false },
    annotations: labels }, { displayModeBar: false, responsive: true });
  const lastDate = DATA.purchases.reduce((d, p) => (p.date > d ? p.date : d), "");
  byId("trend-note").textContent = "Precios nominales, netos de IVA; medias ponderadas " +
    "por autos. Diferencia: precio CM medio respecto del precio privado medio. Con un " +
    "modelo, cada año es su fila en la pestaña Modelos (con «Todas las regiones», la " +
    "media privada es la de todo el país). Con «Todos los modelos», cada compra se " +
    "compara con la media privada de su modelo, región y año, como en la pestaña Mapa, " +
    "y las medias cambian también con los modelos comprados cada año. La lista de " +
    `modelos incluye solo los comprados en al menos ${MIN_TREND_YEARS} años distintos ` +
    "en la región, el sector y el comprador seleccionados. " +
    `${YEARS[YEARS.length - 1]} está incompleto: compras hasta el ${day(lastDate)} y ` +
    `ventas privadas hasta el ${day(PRIVATE_END)}.`;
}

// Region name without its prefix and long official ending, for the dot chart's rows
const shortRegion = name => name.replace(/^Región (de la |del |de )?/i, "")
  .replace(/ del General.*$| y Antártica Chilena$| de Santiago$/, "")
  .replace(/^Libertador Bernardo /, "");

// Map tab: each region's Diferencia, for one model or for every model (each purchase
// against its own model's private mean), on a map of Chile and as a dot chart of the
// two means, region by region from north to south. Clicking a region opens its models
function renderMap() {
  const rows = selection();
  const chosen = fillModelSelect(byId("map-model"), rows);
  const lines = chosen === ALL ? rows : rows.filter(p => p.model === chosen);
  const stats = REGION_ORDER.map(region => ({ region, name: REGION_NAMES.get(region),
    ...groupStats(lines.filter(p => p.region === region)) }));
  const compared = stats.filter(s => s.gap !== null);
  const openRegion = region => { byId("region").value = String(region); showTab("modelos"); };
  const surface = css("--surface");

  // Map: every region pale, then the compared regions colored by their Diferencia
  // (blue: CM paid less, red: CM paid more; the scale saturates at ±15 %)
  const outline = { line: { color: surface, width: 1 } };
  const pale = { type: "choropleth", geojson: GEO, featureidkey: "properties.region",
    locations: REGION_ORDER, z: REGION_ORDER.map(() => 0), showscale: false,
    colorscale: [[0, css("--grid")], [1, css("--grid")]], marker: outline,
    customdata: stats.map(s => s.name),
    hovertemplate: "%{customdata}<br>Sin compras con precio privado<extra></extra>" };
  const diff = { type: "choropleth", geojson: GEO, featureidkey: "properties.region",
    locations: compared.map(s => s.region), z: compared.map(s => s.gap),
    zmin: -15, zmid: 0, zmax: 15, marker: outline,
    colorscale: [[0, css("--div-low")], [0.5, css("--div-mid")], [1, css("--div-high")]],
    colorbar: { orientation: "h", x: 0.5, xanchor: "center", y: 0, yanchor: "top",
      thickness: 10, len: 0.9, ticksuffix: " %", title: { text: "Diferencia", side: "top" } },
    customdata: compared.map(s => [s.name, fmtInt.format(s.cars), pesos(s.faMean),
      pesos(s.privMean), gapText(s.gap)]),
    hovertemplate: "<b>%{customdata[4]}</b> %{customdata[0]}<br>%{customdata[1]} autos CM" +
      "<br>Precio CM medio: $%{customdata[2]}<br>Precio privado medio: $%{customdata[3]}" +
      "<extra></extra>" };
  const map = byId("map");
  Plotly.newPlot(map, [pale, diff], { ...baseLayout(), height: 720,
    margin: { l: 0, r: 0, t: 0, b: 60 },
    // The frame is mainland Chile's own box, so the thin country fills the panel height
    geo: { visible: false, bgcolor: surface, projection: { type: "mercator" },
      lonaxis: { range: [-76, -66] }, lataxis: { range: [-56.5, -17] } } },
    { displayModeBar: false, responsive: true });
  map.removeAllListeners("plotly_click");
  map.on("plotly_click", e => openRegion(e.points[0].location));

  // Dot chart: per region, the CM mean (orange) and the private mean of the same models
  // (blue) joined by a gray line, with the Diferencia written at the right
  const y = stats.map(s => shortRegion(s.name));
  const dots = (key, name, color) => ({ type: "scatter", mode: "markers", name,
    x: compared.map(s => s[key] / 1e6), y: compared.map(s => shortRegion(s.name)),
    marker: { size: 11, color, line: { width: 2, color: surface } },
    customdata: compared.map(s => s.region),
    hovertemplate: `${name}: %{x:.1f} millones<extra></extra>` });
  const joins = { type: "scatter", mode: "lines", showlegend: false, hoverinfo: "skip",
    x: compared.flatMap(s => [s.faMean / 1e6, s.privMean / 1e6, null]),
    y: compared.flatMap(s => [shortRegion(s.name), shortRegion(s.name), null]),
    line: { color: css("--grid"), width: 2 } };
  const chart = byId("dumbbell");
  Plotly.newPlot(chart, [joins, dots("faMean", "Convenio Marco", css("--series-2")),
    dots("privMean", "Mercado privado, mismos modelos", css("--series-1"))], {
    ...baseLayout(), height: 720, margin: { l: 150, r: 70, t: 40, b: 60 },
    legend: { orientation: "h", x: 0, y: 1.06 },
    xaxis: { title: { text: "Precio neto medio por auto (millones de pesos)",
      font: { color: css("--ink-2") } }, gridcolor: css("--grid"), zeroline: false },
    yaxis: { type: "category", categoryorder: "array", categoryarray: y, range: [15.5, -0.5],
      fixedrange: true, showgrid: false },
    annotations: stats.map(s => ({ xref: "paper", x: 1, xanchor: "left", xshift: 8,
      y: shortRegion(s.name), showarrow: false, font: { color: css("--ink-2"), size: 12 },
      text: s.gap === null ? "—" : gapText(s.gap) })),
  }, { displayModeBar: false, responsive: true });
  chart.removeAllListeners("plotly_click");
  chart.on("plotly_click", e => openRegion(e.points[0].customdata));
}

// Store tab: one row per model offered in the selected region (per model and region for
// "Todas las regiones"), its cheapest offer in the 2025 store against the model's 2026
// private sales in the region, compared only when there were at least STORE_MIN_PRIVATE
// of them, and the whole country's private mean. data/tienda.json is loaded the first
// time the tab opens. Clicking a row shows all its offers below
function renderStore() {
  if (!STORE) {
    byId("summary").textContent = "Cargando las ofertas de la tienda…";
    storeLoad ??= getData("data/tienda.json").then(s => {
      STORE = s;
      STORE_PRIV = new Map(s.private.map(c => [`${c.region}|${c.model}`, c]));
    });
    storeLoad.then(() => { if (currentTab === "tienda") renderStore(); },
      () => { byId("summary").textContent = "No se pudieron cargar las ofertas de la tienda."; });
    return;
  }
  const region = byId("region").value;
  const all = region === ALL;
  const rows = STORE.cells.filter(c => all || c.region === Number(region)).map(c =>
    ({ ...c, key: `${c.region}|${c.model}`, region_name: REGION_NAMES.get(c.region) }));
  const offers = rows.reduce((sum, c) => sum + c.offers, 0);
  byId("summary").textContent = `${fmtInt.format(offers)} ofertas de ` +
    `${fmtInt.format(new Set(rows.map(c => c.model)).size)} modelos en la tienda del ` +
    `Convenio Marco, al ${day(STORE.date)}.`;
  // The detail shows the clicked row, or the first row when it is not in the selection
  rows.sort((a, b) => compareRows(a, b, sorts.store));
  if (!rows.some(c => c.key === selectedStore)) selectedStore = rows.length ? rows[0].key : null;
  // The table is redrawn on each click: keep its scroll position
  const holder = byId("store-table");
  const top = holder.querySelector(".table-scroll")?.scrollTop ?? 0;
  holder.classList.toggle("with-region", all);
  holder.replaceChildren(rows.length
    ? sortableTable(STORE_COLUMNS.filter(([key]) => all || key !== "region_name"), rows,
        sorts.store, c => c.key === selectedStore, c => { selectedStore = c.key; renderStore(); })
    : "No hay ofertas en la tienda para esta región.");
  if (holder.firstChild.scrollTop !== undefined) holder.firstChild.scrollTop = top;
  byId("store-note").textContent = "Ofertas visibles en la tienda del Convenio Marco de " +
    `vehículos 2025 (licitación 2239-6-LR25) al ${day(STORE.date)}: vehículos livianos, ` +
    "precios netos de IVA. Precio más bajo: la oferta más barata del modelo en la región, " +
    "de cualquier versión y proveedor. Se compara con las ventas a compradores privados " +
    `del mismo modelo en la región en 2026 (hasta el ${day(PRIVATE_END)}), solo cuando ` +
    `hubo al menos ${STORE_MIN_PRIVATE} ventas con precio. El precio privado reúne todas ` +
    "las versiones del modelo, por lo que una diferencia positiva indica que incluso la " +
    "versión más barata de la tienda cuesta más que el promedio privado. Haga clic en un " +
    "modelo para ver todas sus ofertas.";
  renderStoreDetail(rows.find(c => c.key === selectedStore));
}

// Detail of a store row: each offer of the model in the region as a dot, and the model's
// 2026 private prices in the region and in the whole country as boxes (with a dashed
// line at the mean), or a note where there were too few private sales; then the offers,
// cheapest first, with links to their pages in the store
function renderStoreDetail(cell) {
  const section = byId("store-detail");
  section.replaceChildren();
  if (!cell) return;
  const offers = STORE.offers.filter(o => o.region === cell.region && o.model === cell.model);
  const place = shortRegion(cell.region_name);
  const title = document.createElement("h2");
  title.textContent = `${cell.model}, ${cell.region_name}`;
  // Rows of the chart from the bottom: the store, the region's private sales, the country's
  const privateRows = [
    [STORE_PRIV.get(`${cell.region}|${cell.model}`), `Privados, ${place}`, cell.private_cars],
    [STORE_PRIV.get(`0|${cell.model}`), "Privados, todo el país", cell.country_cars]];
  const traces = [], notes = [];
  privateRows.forEach(([priv, , cars], i) => {
    if (priv) {
      traces.push({ ...privateBox(priv, i + 1), mean: [priv.price_mean / 1e6], boxmean: true });
    } else {
      notes.push({ xref: "paper", x: 0, xanchor: "left", xshift: 12, y: i + 1, showarrow: false,
        font: { color: css("--ink-2"), size: 12 },
        text: `Menos de ${STORE_MIN_PRIVATE} ventas privadas con precio en 2026 (${cars})` });
    }
  });
  // Offer dots spread vertically (golden-ratio steps) so equal prices stay visible
  traces.push({ type: "scatter", mode: "markers", x: offers.map(o => o.price / 1e6),
    y: offers.map((o, i) => -0.3 + 0.6 * ((i * 0.618034) % 1)),
    marker: { size: 10, color: css("--series-2"), line: { width: 2, color: css("--surface") } },
    customdata: offers.map(o => [fmtInt.format(o.price), plain(o.version), plain(o.dealer)]),
    hovertemplate: "<b>$%{customdata[0]}</b><br>%{customdata[1]}<br>%{customdata[2]}" +
      "<extra></extra>" });
  const plot = document.createElement("div");
  const note = document.createElement("p");
  note.className = "note";
  const heading = document.createElement("h2");
  heading.textContent = "Ofertas en la tienda";
  section.append(title, plot, note, heading, sortableTable(OFFER_COLUMNS, offers,
    sorts.offers, () => false, () => {}));
  Plotly.newPlot(plot, traces, { ...baseLayout(), height: 320, showlegend: false,
    margin: { l: 170, r: 30, t: 20, b: 50 }, annotations: notes,
    xaxis: { title: { text: "Precio neto por auto (millones de pesos)",
      font: { color: css("--ink-2") } }, gridcolor: css("--grid"), zeroline: false },
    yaxis: { tickvals: [0, 1, 2], ticktext: ["Tienda CM 2025", ...privateRows.map(r => r[1])],
      range: [-0.6, 2.6], fixedrange: true, showgrid: false, zeroline: false },
  }, { displayModeBar: false, responsive: true });
  // The chart's values as text, so they are readable without hovering
  const box = ([priv, name, cars]) => (priv
    ? `${name}, 2026: ${fmtInt.format(cars)} autos; percentiles 5, 25, 50, 75 y 95: ` +
      `${fivePct(priv)} millones; media ${millions(priv.price_mean)}.`
    : `${name}, 2026: ${fmtInt.format(cars)} ventas con precio, menos de ` +
      `${STORE_MIN_PRIVATE}.`);
  note.textContent = `Tienda: ${fmtInt.format(offers.length)} ofertas de ` +
    `${fmtInt.format(cell.dealers)} proveedores; la más barata, ${cell.version} de ` +
    `${cell.dealer}, cuesta ${millions(cell.price)}. ${privateRows.map(box).join(" ")} ` +
    "Cada punto es una oferta.";
}

// Opens a tab: marks its button, shows its panel (the trend tab hides the year filter
// and the map tab the region filter, since they show every year or region; the store
// tab keeps only the region, since the other filters describe purchases), keeps it in
// the address and redraws
function showTab(name) {
  currentTab = name;
  for (const tab of TABS) {
    byId(`tab-${tab}`).setAttribute("aria-selected", String(tab === name));
    byId(`panel-${tab}`).hidden = tab !== name;
  }
  byId("year-filter").hidden = name === "evolucion" || name === "tienda";
  byId("region-filter").hidden = name === "mapa";
  byId("sector-filter").hidden = name === "tienda";
  byId("buyer-chip").hidden = name === "tienda";
  history.replaceState(null, "", `#${name}`);
  render();
}

// Redraws the summary line, the buyer chip and the open tab (a hidden Plotly chart
// would be drawn at the wrong size, so only the open tab is drawn). The store tab
// writes its own summary line
function render() {
  if (currentTab === "tienda") {
    renderStore();
    return;
  }
  const rows = selection();
  const cars = rows.reduce((sum, p) => sum + p.cars, 0);
  const orders = new Set(rows.map(p => p.order)).size;
  byId("summary").textContent =
    `${fmtInt.format(cars)} vehículos comprados en ${fmtInt.format(orders)} órdenes de compra.`;
  renderChip();
  if (currentTab === "modelos") {
    renderTable(rows);
    renderChart(rows);
  } else if (currentTab === "evolucion") {
    renderTrend();
  } else if (currentTab === "compradores") {
    renderBuyers();
  } else if (currentTab === "proveedores") {
    renderDealers();
  } else if (currentTab === "alertas") {
    renderFlags();
  } else {
    renderMap();
  }
}

// A data file, checked with the server on every visit (no-cache: the browser keeps its
// copy but asks whether it changed), so a new app.js never reads an old cached file
const getData = async file => (await fetch(file, { cache: "no-cache" })).json();

async function init() {
  try {
    [DATA, GEO] = await Promise.all(["data/data.json", "data/regiones.geojson"]
      .map(getData));
  } catch (err) {
    byId("summary").textContent = "No se pudieron cargar los datos.";
    throw err;
  }
  CELLS = new Map(DATA.cells.map(c => [`${c.region}|${c.model}|${c.year}`, c]));
  // Each buying unit's names and sector as of its latest purchase, and each dealer's
  // name as of its latest sale
  BUYERS = new Map();
  DEALERS = new Map();
  for (const p of [...DATA.purchases].sort((a, b) => a.date.localeCompare(b.date))) {
    BUYERS.set(p.buyer_code, { unit: p.unit, institution: p.institution, sector: p.sector });
    DEALERS.set(p.dealer_rut, p.dealer);
  }
  // Years (the selector lists the latest first); regions north to south with their
  // names from the data; sectors
  YEARS = [...new Set(DATA.purchases.map(p => p.year))].sort((a, b) => a - b);
  REGION_NAMES = new Map(DATA.purchases.map(p => [p.region, p.region_name]));
  const regions = REGION_ORDER.filter(r => REGION_NAMES.has(r))
    .map(r => [r, REGION_NAMES.get(r)]);
  const sectors = [...new Set(DATA.purchases.map(p => p.sector))]
    .sort((a, b) => a.localeCompare(b, "es"));
  fillSelect(byId("year"), [...YEARS].reverse().map(y => [y, y]), 2025);
  fillSelect(byId("region"), [[ALL, "Todas las regiones"], ...regions], 13);
  fillSelect(byId("sector"), [[ALL, "Todos los sectores"], ...sectors.map(s => [s, s])], ALL);
  fillSelect(byId("flag-rule"), [...FLAG_RULES].map(([key, [label]]) => [key, label]), "p90");
  for (const id of ["year", "region"]) byId(id).addEventListener("change", render);
  byId("sector").addEventListener("change", e => setSector(e.target.value));
  byId("buyer-search").addEventListener("input", renderBuyers);
  byId("map-model").addEventListener("change", renderMap);
  byId("trend-model").addEventListener("change", renderTrend);
  byId("flag-rule").addEventListener("change", renderFlags);
  for (const tab of TABS) byId(`tab-${tab}`).addEventListener("click", () => showTab(tab));
  showTab(currentTab);
}

init();

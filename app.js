// Precios del Convenio Marco y del mercado privado. Loads data/data.json, written by
// fa_vs_f88_site.py in the 2nd-year-paper repo, and draws the filters, the models table,
// the price chart of a model and the buyers section.

const REGION_ORDER = [15, 1, 2, 3, 4, 5, 13, 6, 7, 16, 8, 9, 14, 10, 11, 12]; // north to south
const ALL = "all";
const TEXT_KEYS = new Set(["model", "sector", "unit"]);  // sorted A-Z on a first click
const fmtInt = new Intl.NumberFormat("es-CL");
const fmt1 = new Intl.NumberFormat("es-CL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtGap = new Intl.NumberFormat("es-CL",
  { minimumFractionDigits: 1, maximumFractionDigits: 1, signDisplay: "exceptZero" });
const TABS = ["modelos", "compradores", "mapa"];
let DATA = null;
let CELLS = null;   // private cells by "region|model|year"; region 0 is the whole country
let BUYERS = null;  // buying unit code -> its latest unit name, institution and sector
let GEO = null;     // the 16 regions' outlines (data/regiones.geojson)
let REGION_NAMES = null;  // region code -> name
// Open tab: from the address (#modelos, #compradores, #mapa), else Modelos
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

// State: the clicked model and buyer unit, and each table's sort column and direction
// (-1 = largest first)
let selectedModel = null;
let selectedBuyer = null;
const sorts = {
  models: { key: "faCars", dir: -1 },
  sectors: { key: "cars", dir: -1 },
  buyers: { key: "cars", dir: -1 },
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

// A unit's name with its institution underneath, in gray
function unitCell(row) {
  const cell = document.createDocumentFragment();
  const sub = document.createElement("span");
  sub.className = "sub";
  sub.textContent = row.institution;
  cell.append(row.unit, sub);
  return cell;
}

// Adds one <option> per [value, label] pair to a <select>, marking `selected`
function fillSelect(select, options, selected) {
  for (const [value, label] of options) {
    select.add(new Option(label, value, false, String(value) === String(selected)));
  }
}

// Purchases of the selected year and region ("all" keeps every region; the map tab
// shows every region) and, unless left out, of the selected sector and buyer unit
function selection({ sector = true, buyer = true } = {}) {
  const year = selectedYear();
  const region = currentTab === "mapa" ? ALL : byId("region").value;
  const sec = byId("sector").value;
  return DATA.purchases.filter(p => p.year === year
    && (region === ALL || p.region === Number(region))
    && (!sector || sec === ALL || p.sector === sec)
    && (!buyer || selectedBuyer === null || p.buyer_code === selectedBuyer));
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
// of the whole country for "Todas las regiones"
function modelRows(rows) {
  return [...groupBy(rows, "model")].map(([model, lines]) => {
    const cell = cellOf(cellRegion(), model, selectedYear());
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
    const [p5, p25, p50, p75, p95] = [0, 4, 9, 14, 18].map(i => cell.pct[i] / 1e6);
    traces.push({ type: "box", orientation: "h", y: [1], lowerfence: [p5], q1: [p25],
      median: [p50], q3: [p75], upperfence: [p95], width: 0.5, hoverinfo: "skip",
      line: { color: css("--series-1"), width: 2 }, fillcolor: css("--series-1") + "33" });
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
      `50, 75 y 95: ${[0, 4, 9, 14, 18].map(i => fmt1.format(cell.pct[i] / 1e6)).join("; ")} ` +
      `millones; media ${millions(cell.price_mean)}. `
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

// Chip in the filter row naming the selected buyer unit, with a button that clears it
function renderChip() {
  const chip = byId("buyer-chip");
  chip.replaceChildren();
  if (selectedBuyer === null) return;
  const b = BUYERS.get(selectedBuyer);
  const button = document.createElement("button");
  button.textContent = `Comprador: ${b.unit} (${b.institution}) ✕`;
  button.setAttribute("aria-label", `Quitar el filtro de comprador ${b.unit}`);
  button.addEventListener("click", () => { selectedBuyer = null; render(); });
  chip.append(button);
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
  // Model selector: the models bought in the selection, keeping the current choice
  const select = byId("map-model");
  const models = [...new Set(rows.map(p => p.model))].sort((a, b) => a.localeCompare(b, "es"));
  const chosen = models.includes(select.value) ? select.value : ALL;
  select.replaceChildren();
  fillSelect(select, [[ALL, "Todos los modelos"], ...models.map(m => [m, m])], chosen);
  const lines = chosen === ALL ? rows : rows.filter(p => p.model === chosen);
  const stats = REGION_ORDER.map(region => ({ region, name: REGION_NAMES.get(region),
    ...groupStats(lines.filter(p => p.region === region)) }));
  const compared = stats.filter(s => s.gap !== null);
  const openRegion = region => { byId("region").value = String(region); showTab("modelos"); };
  const surface = css("--surface");
  const layoutBase = { paper_bgcolor: surface, plot_bgcolor: surface, separators: ",.",
    font: { family: "system-ui, -apple-system, 'Segoe UI', sans-serif",
      color: css("--ink"), size: 13 },
    hoverlabel: { bgcolor: surface, bordercolor: css("--grid"), font: { color: css("--ink") } } };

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
  Plotly.newPlot(map, [pale, diff], { ...layoutBase, height: 720,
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
    ...layoutBase, height: 720, margin: { l: 150, r: 70, t: 40, b: 60 },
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

// Opens a tab: marks its button, shows its panel (the map tab hides the region
// filter, since it shows every region), keeps it in the address and redraws
function showTab(name) {
  currentTab = name;
  for (const tab of TABS) {
    byId(`tab-${tab}`).setAttribute("aria-selected", String(tab === name));
    byId(`panel-${tab}`).hidden = tab !== name;
  }
  byId("region-filter").hidden = name === "mapa";
  history.replaceState(null, "", `#${name}`);
  render();
}

// Redraws the summary line, the buyer chip and the open tab (a hidden Plotly chart
// would be drawn at the wrong size, so only the open tab is drawn)
function render() {
  const rows = selection();
  const cars = rows.reduce((sum, p) => sum + p.cars, 0);
  const orders = new Set(rows.map(p => p.order)).size;
  byId("summary").textContent =
    `${fmtInt.format(cars)} vehículos comprados en ${fmtInt.format(orders)} órdenes de compra.`;
  renderChip();
  if (currentTab === "modelos") {
    renderTable(rows);
    renderChart(rows);
  } else if (currentTab === "compradores") {
    renderBuyers();
  } else {
    renderMap();
  }
}

async function init() {
  try {
    [DATA, GEO] = await Promise.all(["data/data.json", "data/regiones.geojson"]
      .map(async file => (await fetch(file)).json()));
  } catch (err) {
    byId("summary").textContent = "No se pudieron cargar los datos.";
    throw err;
  }
  CELLS = new Map(DATA.cells.map(c => [`${c.region}|${c.model}|${c.year}`, c]));
  // Each buying unit's names and sector as of its latest purchase
  BUYERS = new Map();
  for (const p of [...DATA.purchases].sort((a, b) => a.date.localeCompare(b.date))) {
    BUYERS.set(p.buyer_code, { unit: p.unit, institution: p.institution, sector: p.sector });
  }
  // Years, latest first; regions north to south with their names from the data; sectors
  const years = [...new Set(DATA.purchases.map(p => p.year))].sort((a, b) => b - a);
  REGION_NAMES = new Map(DATA.purchases.map(p => [p.region, p.region_name]));
  const regions = REGION_ORDER.filter(r => REGION_NAMES.has(r))
    .map(r => [r, REGION_NAMES.get(r)]);
  const sectors = [...new Set(DATA.purchases.map(p => p.sector))]
    .sort((a, b) => a.localeCompare(b, "es"));
  fillSelect(byId("year"), years.map(y => [y, y]), 2025);
  fillSelect(byId("region"), [[ALL, "Todas las regiones"], ...regions], 13);
  fillSelect(byId("sector"), [[ALL, "Todos los sectores"], ...sectors.map(s => [s, s])], ALL);
  for (const id of ["year", "region"]) byId(id).addEventListener("change", render);
  byId("sector").addEventListener("change", e => setSector(e.target.value));
  byId("buyer-search").addEventListener("input", renderBuyers);
  byId("map-model").addEventListener("change", renderMap);
  for (const tab of TABS) byId(`tab-${tab}`).addEventListener("click", () => showTab(tab));
  showTab(currentTab);
}

init();

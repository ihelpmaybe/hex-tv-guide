/**
 * Guide-local analytics — reads THIS product's Sheet2 on the guide spreadsheet only.
 * Not the hub-wide visits sheet. Hub rollup uses a separate spreadsheet.
 */
const GUIDE_SHEET = "1cye_PUjUmvki5-V7wlj7Z66XpYA6RaBdFjyHIxZlrhY";

function cellText(cell) {
  if (!cell || cell.v == null || cell.v === "") return "";
  const raw = String(cell.v);
  const date = raw.match(/^Date\((\d+),(\d+),(\d+)/);
  if (date) {
    const month = String(Number(date[2]) + 1).padStart(2, "0");
    const day = String(date[3]).padStart(2, "0");
    return date[1] + "-" + month + "-" + day;
  }
  return cell.f || raw;
}

function visitRows(table) {
  const totals = new Map();
  for (const row of table?.rows || []) {
    const date = cellText(row.c?.[0]).slice(0, 10);
    const second = cellText(row.c?.[1]);
    const third = cellText(row.c?.[2]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    // Accept legacy (date, visits) or (date, site, visits) with site=guide / empty.
    const hasSite = !/^\d/.test(second) && second.length > 0;
    const site = hasSite ? String(second).toLowerCase() : "guide";
    const visits = Number(hasSite ? third : second);
    if (!Number.isFinite(visits)) continue;
    if (hasSite && site !== "guide" && site !== "hex-tv-guide") continue;
    totals.set(date, (totals.get(date) || 0) + visits);
  }
  return [...totals.entries()]
    .map(([date, visits]) => ({ date, visits }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

function paint(rows) {
  const total = document.getElementById("total");
  const days = document.getElementById("days");
  const sum = rows.reduce((n, row) => n + row.visits, 0);
  const label = sum === 1 ? "1 visit" : sum + " visits";
  total.textContent = rows.length
    ? label + " (guide Sheet2 only)"
    : "No visits yet.";
  days.replaceChildren(
    ...rows.map((row) => {
      const card = document.createElement("article");
      card.className = "day";
      const count = document.createElement("b");
      count.textContent = String(row.visits);
      const when = document.createElement("span");
      when.textContent = row.date;
      card.append(count, when);
      return card;
    }),
  );
}

async function loadCounts() {
  const url =
    "https://docs.google.com/spreadsheets/d/" +
    GUIDE_SHEET +
    "/gviz/tq?tqx=out:json&sheet=Sheet2&ts=" +
    Date.now();
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error("sheet");
  const text = await res.text();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  const json = JSON.parse(text.slice(start, end + 1));
  paint(visitRows(json.table));
}

loadCounts().catch(() => {
  const total = document.getElementById("total");
  total.setAttribute("role", "alert");
  total.textContent = "Couldn't read the counts.";
});

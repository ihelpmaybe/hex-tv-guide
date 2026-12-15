const statusEl = document.getElementById("status");
const summaryEl = document.getElementById("summary");
const findingsEl = document.getElementById("findings");
const reloadBtn = document.getElementById("reload");

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stat(label, value) {
  const node = document.createElement("div");
  node.className = "stat";
  node.innerHTML = `<span class="mute">${esc(label)}</span><b>${esc(value)}</b>`;
  return node;
}

async function loadReport() {
  statusEl.className = "status";
  statusEl.textContent = "Loading last report…";
  summaryEl.hidden = true;
  summaryEl.replaceChildren();
  findingsEl.replaceChildren();
  try {
    const res = await fetch("out/latest.json?ts=" + Date.now(), { cache: "no-store" });
    if (!res.ok) throw new Error("No report yet (HTTP " + res.status + ")");
    const report = await res.json();
    paint(report);
  } catch (err) {
    statusEl.className = "status bad";
    statusEl.textContent =
      "No report on disk yet. From the product folder run: node companion/run.mjs";
    const empty = document.createElement("p");
    empty.className = "meta";
    empty.textContent = String(err && err.message ? err.message : err);
    findingsEl.append(empty);
  }
}

function paint(report) {
  const hard = (report.counts && report.counts.hard) || 0;
  const total = (report.counts && report.counts.findings) || (report.findings || []).length;
  statusEl.className = "status " + (hard ? "bad" : "ok");
  statusEl.textContent = hard
    ? hard + " hard finding" + (hard === 1 ? "" : "s") + " — board may be lying"
    : total
      ? "No hard fails · " + total + " lower finding" + (total === 1 ? "" : "s")
      : "Clean — feed matched the checks";

  summaryEl.hidden = false;
  summaryEl.append(
    stat("Updated", report.feedUpdated || "—"),
    stat("Age (min)", report.ageMin == null ? "—" : report.ageMin),
    stat("LIVE", report.counts?.live ?? "—"),
    stat("UPCOMING", report.counts?.upcoming ?? "—"),
    stat("Hard", hard),
    stat("All findings", total),
  );

  const list = report.findings || [];
  if (!list.length) {
    const ok = document.createElement("div");
    ok.className = "empty";
    ok.textContent = "No findings in the last run.";
    findingsEl.append(ok);
    return;
  }

  for (const item of list) {
    const card = document.createElement("article");
    card.className = "card " + (item.severity === "high" ? "high" : "med");
    const bits = [
      item.name ? "name=" + item.name : "",
      item.login ? "login=" + item.login : "",
      item.videoId ? "video=" + item.videoId : "",
      item.href ? "href=" + item.href : "",
      item.start ? "start=" + item.start : "",
      item.overdueMin != null ? "overdueMin=" + item.overdueMin : "",
      item.owner ? "owner=" + item.owner : "",
      item.expected ? "expected=" + item.expected : "",
      item.ageMin != null ? "ageMin=" + item.ageMin : "",
    ].filter(Boolean);
    card.innerHTML =
      `<div><span class="tag ${esc(item.severity)}">${esc(item.severity)}</span> ` +
      `<strong>${esc(item.code)}</strong></div>` +
      `<div>${esc(item.message)}</div>` +
      (bits.length ? `<div class="meta">${esc(bits.join(" · "))}</div>` : "");
    findingsEl.append(card);
  }
}

reloadBtn.addEventListener("click", () => loadReport());
loadReport();
setInterval(loadReport, 30 * 1000);

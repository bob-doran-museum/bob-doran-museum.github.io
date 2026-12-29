/* ==========================================================
   Bob Doran Museum of Computing - Catalogue prototype
   Reads data/artefacts.csv. Photos load from each row's image_url (HTTPS).
   ========================================================== */

const KNOWN_TOP_LEVEL = ["COMP", "PHONE", "NET", "PERIPH", "STORAGE", "CALC", "SOFT", "DOC",
    "OFFICE", "MISC", "TAB", "PART", "HEAT"];
const NO_VALUE_TOKENS = new Set(["unknown", "none", "not applicable", "n/a", ""]);
const EXPECTED_COLUMNS = ["id", "title", "description", "significance", "maker", "inscriptions",
    "production_date", "production_period", "model", "mark", "classification", "related_resources",
    "linked_items", "media_id", "image_url", "location", "status", "provenance", "place_of_origin",
    "physical_description", "serial_number"];
const ID_PATTERN = /^[A-Z]+(-[A-Z]+)*-\d{3}$/;
const PAGE_SIZE = 24;

let itemsById = new Map();
let itemsInOrder = [];
let rawRows = [];            // untrimmed copy, used to spot stray spaces
let csvColumns = [];
let currentPage = 1;
let currentList = [];        // filtered + sorted list shown in the grid
let currentDetailIndex = -1;
let missingPhotos = new Set();

/* ---------- Load ---------- */

Papa.parse("data/artefacts.csv", {
    download: true, header: true, skipEmptyLines: true,
    complete: (results) => {
        csvColumns = (results.meta.fields || []).map(f => f.trim());
        rawRows = results.data;
        itemsInOrder = results.data.map(normaliseRow);
        itemsById = new Map(itemsInOrder.map(item => [item.id, item]));
        populateFilters();
        renderGrid();
        renderSummary();
        runValidation();
        openFromHash();
    },
    error: (err) => {
        document.getElementById("grid").innerHTML =
            `<p class="check-item">Could not load data/artefacts.csv (${escapeHtml(err.message || String(err))}). Make sure you're running it through a local server (an address starting with http://), not by double-clicking index.html.</p>`;
    }
});

function normaliseRow(row) {
    const clean = {};
    for (const key in row) clean[key.trim()] = (row[key] ?? "").trim();
    return clean;
}

function isNoValue(v) { return NO_VALUE_TOKENS.has((v || "").trim().toLowerCase()); }
function splitRefs(raw) { return isNoValue(raw) ? [] : raw.split(",").map(s => s.trim()).filter(Boolean); }
function topLevel(cls) { return (cls || "").split("-")[0]; }

/* ---------- Filters ---------- */

function populateFilters() {
    fillSelect("classFilter", [...new Set(itemsInOrder.map(i => i.classification).filter(Boolean))].sort());
    fillSelect("locationFilter", [...new Set(itemsInOrder.map(i => i.location).filter(Boolean))].sort(levelSort));
}

function fillSelect(id, values) {
    const select = document.getElementById(id);
    for (const v of values) {
        const opt = document.createElement("option");
        opt.value = v; opt.textContent = v;
        select.appendChild(opt);
    }
}

// "Level G" first, then Level 1, 2, 3...
function levelSort(a, b) {
    const n = s => { const m = (s || "").match(/Level\s+(\w+)/i); if (!m) return 99; return m[1].toUpperCase() === "G" ? 0 : parseInt(m[1], 10) || 98; };
    return n(a) - n(b) || (a || "").localeCompare(b || "");
}

function currentFiltered() {
    const q = document.getElementById("search").value.trim().toLowerCase();
    const cls = document.getElementById("classFilter").value;
    const loc = document.getElementById("locationFilter").value;
    const prov = document.getElementById("provFilter").value;
    const sort = document.getElementById("sortBy").value;

    // Typing a code such as "COMP-" or "STORAGE-DISK-" matches IDs that start with it
    const prefixMode = /^[a-z]+(-[a-z]+)*-$/.test(q);

    let list = itemsInOrder.filter(item => {
        if (prefixMode) {
            if (!item.id.toLowerCase().startsWith(q)) return false;
        }
        const haystack = [item.id, item.title, item.maker, item.model, item.description, item.serial_number]
            .join(" ").toLowerCase();
        if (q && !prefixMode && !haystack.includes(q)) return false;
        if (cls && item.classification !== cls) return false;
        if (loc && item.location !== loc) return false;
        if (prov === "known" && isNoValue(item.provenance)) return false;
        if (prov === "unknown" && !isNoValue(item.provenance)) return false;
        return true;
    });

    if (sort === "id") list = [...list].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    if (sort === "title") list = [...list].sort((a, b) => (a.title || "").localeCompare(b.title || ""));
    if (sort === "location") list = [...list].sort((a, b) => levelSort(a.location, b.location));
    return list;
}

["search"].forEach(id => document.getElementById(id).addEventListener("input", () => { currentPage = 1; renderGrid(); }));
["classFilter", "locationFilter", "provFilter", "sortBy"].forEach(id =>
    document.getElementById(id).addEventListener("change", () => { currentPage = 1; renderGrid(); }));

document.getElementById("clearFilters").addEventListener("click", () => {
    document.getElementById("search").value = "";
    ["classFilter", "locationFilter", "provFilter"].forEach(id => document.getElementById(id).value = "");
    document.getElementById("sortBy").value = "catalogue";
    currentPage = 1; renderGrid();
});

/* ---------- Grid ---------- */

// Photos are hosted outside GitHub. Each row's image_url holds the photo's web address.
// If it's missing or not an https:// link, the default image is shown instead.
function photoSrc(item) {
    const url = (item.image_url || "").trim();
    return /^https:\/\//i.test(url) ? url : DEFAULT_IMAGE;
}
// Shown when an item's photo can't be found. Change the filename here if yours is different.
const DEFAULT_IMAGE = "assets/no-image.svg";

function renderGrid() {
    currentList = currentFiltered();
    const totalPages = Math.max(1, Math.ceil(currentList.length / PAGE_SIZE));
    currentPage = Math.min(Math.max(1, currentPage), totalPages);
    const start = (currentPage - 1) * PAGE_SIZE;
    const pageItems = currentList.slice(start, start + PAGE_SIZE);
    const issueIds = new Set(getValidationIssues().map(i => i.id));

    document.getElementById("itemCount").textContent =
        `${currentList.length} of ${itemsInOrder.length} item${itemsInOrder.length === 1 ? "" : "s"}`;

    const grid = document.getElementById("grid");
    if (!pageItems.length) {
        grid.innerHTML = `<p class="empty-state">No items match these filters.</p>`;
    } else {
        grid.innerHTML = pageItems.map(item => `
        <div class="card" data-id="${escapeHtml(item.id)}" tabindex="0">
          <div class="card-photo">
            <img loading="lazy" decoding="async" src="${photoSrc(item)}" alt="${escapeHtml(item.title)}"
                 data-media="${escapeHtml(item.media_id)}" />
          </div>
          <div class="card-body">
            <span class="card-id${issueIds.has(item.id) ? " has-issue" : ""}">${escapeHtml(item.id)}</span>
            <span class="card-title">${escapeHtml(item.title || "(untitled)")}</span>
            <span class="card-meta">${escapeHtml(isNoValue(item.maker) ? "" : item.maker)}</span>
            <span class="card-tags">
              <span class="tag">${escapeHtml(item.location || "")}</span>
              ${isNoValue(item.provenance) ? "" : `<span class="tag tag-prov">Provenance</span>`}
            </span>
          </div>
        </div>`).join("");
    }

    grid.querySelectorAll("img").forEach(attachPhotoFallback);
    grid.querySelectorAll(".card").forEach(card => {
        const open = () => openDetail(card.dataset.id);
        card.addEventListener("click", open);
        card.addEventListener("keydown", e => { if (e.key === "Enter") open(); });
    });

    renderPagination(totalPages);
}

function attachPhotoFallback(img) {
    img.addEventListener("error", function onErr() {
        // First failure on a thumbnail: try the full-size photo before giving up
        if (img.dataset.full && img.getAttribute("src") !== img.dataset.full) {
            img.src = img.dataset.full;
            return;
        }
        // Second failure: show the museum's default "image not found" picture
        if (img.dataset.media) missingPhotos.add(img.dataset.media);
        if (img.getAttribute("src") !== DEFAULT_IMAGE) {
            img.classList.add("is-default");
            img.title = `No photo found for ${img.dataset.media || "this item"}`;
            img.src = DEFAULT_IMAGE;
            return;
        }
        // Default image is missing too: fall back to plain text so nothing breaks
        img.removeEventListener("error", onErr);
        const div = document.createElement("div");
        div.className = "photo-fallback";
        div.textContent = `No image\n${img.dataset.media || ""}`;
        img.replaceWith(div);
    });
}

function renderPagination(totalPages) {
    const el = document.getElementById("pagination");
    el.innerHTML = `
    <button id="firstPage" ${currentPage <= 1 ? "disabled" : ""}>&laquo;</button>
    <button id="prevPage" ${currentPage <= 1 ? "disabled" : ""}>&larr; Prev</button>
    <span>Page ${currentPage} of ${totalPages}</span>
    <button id="nextPage" ${currentPage >= totalPages ? "disabled" : ""}>Next &rarr;</button>
    <button id="lastPage" ${currentPage >= totalPages ? "disabled" : ""}>&raquo;</button>`;
    const go = p => { currentPage = p; renderGrid(); window.scrollTo({ top: 0 }); };
    document.getElementById("firstPage").onclick = () => go(1);
    document.getElementById("prevPage").onclick = () => go(currentPage - 1);
    document.getElementById("nextPage").onclick = () => go(currentPage + 1);
    document.getElementById("lastPage").onclick = () => go(totalPages);
}

/* ---------- Detail ---------- */

const FIELD_ORDER = [
    ["description", "description"], ["significance", "significance"],
    ["maker", "maker / manufacturer / publisher"], ["inscriptions", "inscriptions"],
    ["production_date", "production date"], ["production_period", "production period"],
    ["model", "model"], ["mark", "mark"], ["classification", "classification"],
    ["linked_items", "linked items"], ["related_resources", "related resources"],
    ["location", "location"], ["status", "status"], ["provenance", "provenance"],
    ["place_of_origin", "place of origin"], ["physical_description", "physical description"],
    ["serial_number", "serial number"], ["media_id", "media id"],
];

function openDetail(id) {
    const item = itemsById.get(id);
    if (!item) return;
    currentDetailIndex = currentList.findIndex(i => i.id === id);

    const rows = FIELD_ORDER.map(([key, label]) => {
        const raw = item[key] || "";
        let valueHtml;
        if (key === "linked_items" || key === "related_resources") valueHtml = renderCrossRefs(raw);
        else if (key === "classification") valueHtml = `<a class="xref" data-filter-class="${escapeHtml(raw)}">${escapeHtml(raw)}</a>`;
        else if (isNoValue(raw)) valueHtml = `<span class="is-empty">${escapeHtml(raw || "(blank)")}</span>`;
        else valueHtml = escapeHtml(raw);
        return `<div class="field-row"><div class="field-label">${label}</div><div class="field-value">${valueHtml}</div></div>`;
    }).join("");

    const issues = getValidationIssues().filter(i => i.id === item.id);
    const issueHtml = issues.length
        ? `<div class="record-issues"><strong>${issues.length} data issue${issues.length === 1 ? "" : "s"}:</strong>${issues.map(i => `<div>${escapeHtml(i.message)}</div>`).join("")}</div>`
        : "";

    document.getElementById("detail").innerHTML = `
    <div class="record">
      <span class="record-id">${escapeHtml(item.id)}</span>
      <h2 class="record-title">${escapeHtml(item.title || "(untitled)")}</h2>
      <div class="record-model">${escapeHtml(isNoValue(item.model) ? "" : item.model)}</div>
      ${issueHtml}
      <div class="record-photo">
        <img decoding="async" src="${photoSrc(item)}" alt="${escapeHtml(item.title)}" data-media="${escapeHtml(item.media_id)}" />
      </div>
      <div class="field-grid">${rows}</div>
      ${qrBlockHtml(item)}
    </div>`;

    const img = document.querySelector("#detail .record-photo img");
    if (img) attachPhotoFallback(img);
    const qrBtn = document.querySelector("#detail .qr-download");
    if (qrBtn) qrBtn.addEventListener("click", () => downloadQr(item));

    document.querySelectorAll("#detail a.xref[data-jump]").forEach(a =>
        a.addEventListener("click", () => openDetail(a.dataset.jump)));
    document.querySelectorAll("#detail a.xref[data-filter-class]").forEach(a =>
        a.addEventListener("click", () => { closeDetail(); applyFilter({ cls: a.dataset.filterClass }); }));

    const pos = document.getElementById("overlayPos");
    pos.textContent = currentDetailIndex >= 0 ? `${currentDetailIndex + 1} of ${currentList.length}` : "";
    document.getElementById("prevItem").disabled = currentDetailIndex <= 0;
    document.getElementById("nextItem").disabled = currentDetailIndex < 0 || currentDetailIndex >= currentList.length - 1;

    document.getElementById("overlay").classList.remove("is-hidden");
    document.querySelector(".overlay-panel").scrollTop = 0;
    history.replaceState(null, "", `#${encodeURIComponent(item.id)}`);
}

function closeDetail() {
    document.getElementById("overlay").classList.add("is-hidden");
    history.replaceState(null, "", location.pathname + location.search);
}

function stepDetail(delta) {
    const next = currentList[currentDetailIndex + delta];
    if (next) openDetail(next.id);
}

document.getElementById("closeOverlay").addEventListener("click", closeDetail);
document.querySelector(".overlay-backdrop").addEventListener("click", closeDetail);
document.getElementById("prevItem").addEventListener("click", () => stepDetail(-1));
document.getElementById("nextItem").addEventListener("click", () => stepDetail(1));
document.addEventListener("keydown", e => {
    if (document.getElementById("overlay").classList.contains("is-hidden")) return;
    if (e.key === "Escape") closeDetail();
    if (e.key === "ArrowLeft") stepDetail(-1);
    if (e.key === "ArrowRight") stepDetail(1);
});

function openFromHash() {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id && itemsById.has(id)) openDetail(id);
}
window.addEventListener("hashchange", openFromHash);

function renderCrossRefs(raw) {
    const ids = splitRefs(raw);
    if (!ids.length) return `<span class="is-empty">${escapeHtml(raw || "(blank)")}</span>`;
    return `<div class="xref-list">${ids.map(id => {
        const target = itemsById.get(id);
        return target
            ? `<a class="xref" data-jump="${escapeHtml(id)}"><span class="xref-id">${escapeHtml(id)}</span> ${escapeHtml(target.title)}</a>`
            : `<span class="xref is-broken" title="No item with this ID">${escapeHtml(id)} (not found)</span>`;
    }).join("")}</div>`;
}

/* ---------- View switching ---------- */

function showView(name) {
    document.querySelectorAll(".view-btn").forEach(b => b.classList.toggle("is-active", b.dataset.view === name));
    ["browse", "summary", "check"].forEach(v =>
        document.getElementById(`${v}-view`).classList.toggle("is-hidden", v !== name));
    window.scrollTo({ top: 0 });
}

document.querySelectorAll(".view-btn").forEach(btn => btn.addEventListener("click", () => showView(btn.dataset.view)));

function applyFilter({ cls = "", loc = "", prov = "", q = "" } = {}) {
    document.getElementById("search").value = q;
    document.getElementById("classFilter").value = cls;
    document.getElementById("locationFilter").value = loc;
    document.getElementById("provFilter").value = prov;
    currentPage = 1;
    renderGrid();
    showView("browse");
}

/* ---------- Summary ---------- */

function countBy(fn) {
    const m = new Map();
    for (const item of itemsInOrder) { const k = fn(item) || "(blank)"; m.set(k, (m.get(k) || 0) + 1); }
    return m;
}

function barBlock(title, map, sortFn, filterKey) {
    const entries = [...map.entries()].sort(sortFn || ((a, b) => b[1] - a[1]));
    const max = Math.max(...entries.map(e => e[1]), 1);
    return `<div class="summary-block"><h3>${escapeHtml(title)}</h3>
      ${entries.map(([k, v]) => `
        <div class="bar-row" ${filterKey ? `data-${filterKey}="${escapeHtml(k)}"` : ""}>
          <span class="bar-label">${escapeHtml(k)}</span>
          <span class="bar-track"><span class="bar-fill" style="width:${(v / max) * 100}%"></span></span>
          <span class="bar-value">${v}</span>
        </div>`).join("")}</div>`;
}

function renderSummary() {
    const total = itemsInOrder.length;
    const withProv = itemsInOrder.filter(i => !isNoValue(i.provenance)).length;
    const withLinks = itemsInOrder.filter(i => splitRefs(i.linked_items).length).length;
    const withRelated = itemsInOrder.filter(i => splitRefs(i.related_resources).length).length;
    const withSerial = itemsInOrder.filter(i => !isNoValue(i.serial_number)).length;

    document.getElementById("summaryTotals").innerHTML = `
      <div class="stat"><span class="stat-num">${total}</span><span class="stat-label">artefacts</span></div>
      <div class="stat"><span class="stat-num">${new Set(itemsInOrder.map(i => i.classification)).size}</span><span class="stat-label">classifications</span></div>
      <div class="stat stat-click" data-prov="known"><span class="stat-num">${withProv}</span><span class="stat-label">with provenance</span></div>
      <div class="stat"><span class="stat-num">${withLinks}</span><span class="stat-label">with linked items</span></div>
      <div class="stat"><span class="stat-num">${withRelated}</span><span class="stat-label">with related items</span></div>
      <div class="stat"><span class="stat-num">${withSerial}</span><span class="stat-label">with serial numbers</span></div>`;

    document.getElementById("summaryBody").innerHTML =
        barBlock("Items by level", countBy(i => i.location), (a, b) => levelSort(a[0], b[0]), "loc") +
        barBlock("Items by top-level classification", countBy(i => topLevel(i.classification)), null, "top") +
        barBlock("Items by status", countBy(i => i.status), null, null) +
        barBlock("Top 15 makers", new Map([...countBy(i => isNoValue(i.maker) ? "Unknown" : i.maker).entries()]
            .filter(([k]) => k !== "Unknown").sort((a, b) => b[1] - a[1]).slice(0, 15)), null, "maker");

    document.querySelectorAll("#summary-view [data-loc]").forEach(el =>
        el.addEventListener("click", () => applyFilter({ loc: el.dataset.loc })));
    document.querySelectorAll("#summary-view [data-top]").forEach(el =>
        el.addEventListener("click", () => applyFilter({ q: `${el.dataset.top}-` })));
    document.querySelectorAll("#summary-view [data-maker]").forEach(el =>
        el.addEventListener("click", () => applyFilter({ q: el.dataset.maker })));
    document.querySelectorAll("#summary-view .stat-click").forEach(el =>
        el.addEventListener("click", () => applyFilter({ prov: el.dataset.prov })));
}

/* ---------- Validation ---------- */

let cachedIssues = null;

function getValidationIssues() {
    if (cachedIssues) return cachedIssues;
    const issues = [];
    const add = (group, id, message) => issues.push({ group, id, message });

    const missingCols = EXPECTED_COLUMNS.filter(c => !csvColumns.includes(c));
    const extraCols = csvColumns.filter(c => !EXPECTED_COLUMNS.includes(c));
    if (missingCols.length) add("Column structure", "(file)", `Missing columns: ${missingCols.join(", ")}`);
    if (extraCols.length) add("Column structure", "(file)", `Unexpected columns: ${extraCols.join(", ")}`);

    const seenIds = new Map(), seenMedia = new Map();

    itemsInOrder.forEach((item, idx) => {
        const id = item.id;
        const row = idx + 2; // spreadsheet row number (row 1 is the header)
        if (!id) { add("Missing ID", `(row ${row})`, `Row ${row} ("${item.title || "?"}") has no id.`); return; }

        if (seenIds.has(id)) add("Duplicate IDs", id, `"${id}" appears on rows ${seenIds.get(id)} and ${row}.`);
        else seenIds.set(id, row);

        if (!ID_PATTERN.test(id)) add("ID format", id, `${id}: does not follow the CODE-000 pattern.`);

        for (const col of EXPECTED_COLUMNS) {
            const v = item[col];
            if (v === undefined) continue;
            if (v === "") add("Blank cells", id, `${id}: ${col} is blank.`);
            else if (v.toLowerCase() === "null") add("Literal “null”", id, `${id}: ${col} says "null".`);
        }

        const raw = rawRows[idx] || {};
        for (const key in raw) {
            const v = raw[key] ?? "";
            if (v !== v.trim()) add("Stray spaces", id, `${id}: ${key.trim()} has a leading or trailing space.`);
        }

        if (item.classification) {
            if (!KNOWN_TOP_LEVEL.includes(topLevel(item.classification)))
                add("Unrecognised classification codes", id, `${id}: "${item.classification}" is not a known prefix.`);
            const idPrefix = id.split("-").slice(0, -1).join("-");
            if (idPrefix !== item.classification)
                add("ID / classification mismatch", id, `${id}: ID prefix "${idPrefix}" vs classification "${item.classification}".`);
        }

        if (item.media_id) {
            if (seenMedia.has(item.media_id)) add("Duplicate media_id", id, `${id}: media_id "${item.media_id}" also used by ${seenMedia.get(item.media_id)}.`);
            else seenMedia.set(item.media_id, id);
            if (!item.media_id.startsWith(id + ".")) add("media_id doesn't match ID", id, `${id}: media_id is "${item.media_id}".`);
            if (!/\.(jpe?g|png)$/i.test(item.media_id)) add("media_id file type", id, `${id}: "${item.media_id}" is not .jpg/.jpeg/.png.`);
        }
        if (item.image_url && !/^https:\/\//i.test(item.image_url))
            add("image_url not HTTPS", id, `${id}: image_url should start with https:// ("${item.image_url}").`);
    });

    // Cross-reference checks
    for (const item of itemsInOrder) {
        const linked = splitRefs(item.linked_items);
        const related = splitRefs(item.related_resources);
        for (const [field, refs] of [["linked_items", linked], ["related_resources", related]]) {
            for (const ref of refs) {
                if (ref === item.id) { add(`Self-reference (${field})`, item.id, `${item.id} lists itself.`); continue; }
                const other = itemsById.get(ref);
                if (!other) { add(`Broken cross-references (${field})`, item.id, `${item.id}: ${field} points to "${ref}", which doesn't exist.`); continue; }
                if (!splitRefs(other[field]).includes(item.id))
                    add(`One-way ${field}`, item.id, `${item.id} lists ${ref}, but ${ref} doesn't list ${item.id}.`);
            }
        }
        for (const ref of related) if (linked.includes(ref))
            add("related_resources repeats linked_items", item.id, `${item.id}: ${ref} is in both columns.`);
    }

    cachedIssues = issues;
    return issues;
}

function runValidation() {
    const issues = getValidationIssues();
    const groups = {};
    for (const issue of issues) (groups[issue.group] = groups[issue.group] || []).push(issue);

    document.getElementById("checkSummary").innerHTML = `
      <div class="check-pill ok">${itemsInOrder.length} rows checked</div>
      <div class="check-pill ok">${csvColumns.length} columns</div>
      <div class="check-pill ${issues.length ? "warn" : "ok"}">${issues.length} issue${issues.length === 1 ? "" : "s"} flagged</div>`;

    const results = document.getElementById("checkResults");
    if (!issues.length) {
        results.innerHTML = `<div class="check-group is-clean"><h3>All data checks passed</h3>
          <div class="check-item">IDs, classifications, blank cells, stray spaces, media IDs, linked items and related resources are all consistent.</div></div>`;
        return;
    }
    results.innerHTML = Object.entries(groups).map(([group, items]) => `
      <div class="check-group"><h3>${escapeHtml(group)} (${items.length})</h3>
      ${items.map(i => `<div class="check-item"><a class="cid" data-jump="${escapeHtml(i.id)}">${escapeHtml(i.id)}</a>${escapeHtml(i.message)}</div>`).join("")}</div>`).join("");
    results.querySelectorAll("a.cid[data-jump]").forEach(a =>
        a.addEventListener("click", () => { if (itemsById.has(a.dataset.jump)) { currentList = itemsInOrder; openDetail(a.dataset.jump); } }));
}

/* ---------- Photo check ---------- */

document.getElementById("photoCheckBtn").addEventListener("click", async () => {
    const btn = document.getElementById("photoCheckBtn");
    const status = document.getElementById("photoCheckStatus");
    btn.disabled = true;
    const missing = [];
    let done = 0;
    const queue = [...itemsInOrder];
    const worker = async () => {
        while (queue.length) {
            const item = queue.shift();
            // Try loading each image_url. (Image hosts usually block HEAD checks from other sites.)
            const src = photoSrc(item);
            const ok = src !== DEFAULT_IMAGE && await new Promise(r => {
                const im = new Image();
                const t = setTimeout(() => r(false), 10000);
                im.onload = () => { clearTimeout(t); r(true); };
                im.onerror = () => { clearTimeout(t); r(false); };
                im.src = src;
            });
            if (!ok) missing.push(item);
            done++;
            if (done % 25 === 0) status.textContent = `Checked ${done} of ${itemsInOrder.length}…`;
        }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    missing.sort((a, b) => itemsInOrder.indexOf(a) - itemsInOrder.indexOf(b));
    status.textContent = `Checked ${done} photos: ${done - missing.length} found, ${missing.length} missing.`;
    document.getElementById("photoResults").innerHTML = missing.length
        ? `<div class="check-group"><h3>Missing photos (${missing.length})</h3>
           ${missing.map(i => `<div class="check-item"><a class="cid" data-jump="${escapeHtml(i.id)}">${escapeHtml(i.id)}</a>${escapeHtml(i.image_url || "no image_url")}</div>`).join("")}</div>`
        : `<div class="check-group is-clean"><h3>Every item has a photo</h3></div>`;
    document.querySelectorAll("#photoResults a.cid").forEach(a =>
        a.addEventListener("click", () => { currentList = itemsInOrder; openDetail(a.dataset.jump); }));
    btn.disabled = false;
});

/* ---------- Utils ---------- */

function escapeHtml(str) {
    return String(str ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}


/* ---------- QR codes ----------
   Each artefact's QR code holds its web address: SITE_URL + "#" + ID.
   Scanning it opens that artefact's page. Nothing is stored in the CSV;
   codes are drawn from the ID whenever a page opens.
   SITE_URL is fixed to the live site so a code downloaded while testing
   on your own computer still points to the real website.               */

const SITE_URL = "https://bob-doran-museum.github.io/catalogue/";

function artefactUrl(item) { return `${SITE_URL}#${encodeURIComponent(item.id)}`; }

function makeQr(text) {
    if (typeof qrcode !== "function") return null;      // library missing
    const qr = qrcode(0, "M");                           // 0 = pick size automatically, M = medium error correction
    qr.addData(text);
    qr.make();
    return qr;
}

function qrBlockHtml(item) {
    const qr = makeQr(artefactUrl(item));
    if (!qr) return "";
    const svg = qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
    return `
      <div class="record-qr">
        <div class="qr-image" aria-label="QR code for ${escapeHtml(item.id)}">${svg}</div>
        <div class="qr-info">
          <strong>QR code</strong>
          <p>Scan to open this artefact's page.</p>
          <code>${escapeHtml(artefactUrl(item))}</code>
          <button type="button" class="qr-download">Download QR code (PNG)</button>
        </div>
      </div>`;
}

// Draws the QR code with the artefact ID underneath, ready to print as a label.
function downloadQr(item) {
    const qr = makeQr(artefactUrl(item));
    if (!qr) return;
    const n = qr.getModuleCount(), cell = 16, quiet = 4 * cell, labelH = 90;
    const size = n * cell + quiet * 2;
    const canvas = document.createElement("canvas");
    canvas.width = size; canvas.height = size + labelH;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#000000";
    for (let r = 0; r < n; r++)
        for (let c = 0; c < n; c++)
            if (qr.isDark(r, c)) ctx.fillRect(quiet + c * cell, quiet + r * cell, cell, cell);
    ctx.font = "bold 44px Inter, Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(item.id, size / 2, size + 40);
    canvas.toBlob(blob => {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${item.id}.png`;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, "image/png");
}

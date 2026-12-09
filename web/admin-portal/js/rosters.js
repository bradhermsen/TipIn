// Enforce Coach/TeamManager access with team assignment validation
(function checkPermission() {
  if (!Auth.canManageRosters()) {
    showMessage("Access Denied: Coach or Team Manager role required", "error");
    setTimeout(() => {
      window.location.href = "./dashboard.html";
    }, 2000);
  }
})();

// =========================================================
// DATA CACHES
// =========================================================
let allTeams = [];
let allPlayers = [];
let rosterCache = {}; // teamId → roster array

let rmSort = { field: null, direction: "asc" };
let teamsSort = { field: null, direction: "asc" };
let rmSearch = "";
let rmFilters = { position: "", shoots: "", status: "" };
let rosterImportState = {
  rows: [],
  players: [],
  preview: null,
  managerBackup: null,
};
let rosterImportPreviewSequence = 0;

let globalFilters = {
  search: "",
  organization: "",
  teamId: "",
  levelId: "",
  status: "",
  showExternal: false,
};

// =========================================================
// RESTORE MODAL VISUAL STATE
// =========================================================
function restoreModalState(backup) {
  if (!backup || !backup.overlay || !backup.modal) return;
  
  activeRosterModal = backup;
  backup.overlay.classList.add("active");
  backup.modal.classList.add("active");
}

// =========================================================
// CUSTOM MESSAGE DIALOG (TipIn Theme)
// =========================================================
function showMessage(message, type = "info", duration = 3500) {
  // Create container
  const container = document.createElement("div");
  container.id = `msg-${Date.now()}`;
  container.style.cssText = `
    position: fixed;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    z-index: 11000;
    animation: fadeIn 0.25s ease;
  `;

  // TipIn theme colors
  let bgColor = "#0f0f0f";
  let borderColor = "#333";
  let textColor = "#e8e8e8";
  let buttonBg = "linear-gradient(135deg, #0ea5e9 0%, #06b6d4 100%)";
  let icon = "ℹ️";
  
  if (type === "success") {
    borderColor = "#10b981";
    icon = "✓";
  } else if (type === "error") {
    borderColor = "#ef4444";
    icon = "✕";
  } else if (type === "warning") {
    borderColor = "#f59e0b";
    icon = "⚠";
  }

  container.innerHTML = `
    <div style="
      background-color: ${bgColor};
      color: ${textColor};
      border: 1px solid ${borderColor};
      border-radius: 10px;
      padding: 24px 32px;
      max-width: 450px;
      box-shadow: 0 0 30px rgba(0, 0, 0, 0.7);
      text-align: center;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
    ">
      <div style="font-size: 18px; margin-bottom: 12px; font-weight: 600;">
        ${icon} ${message}
      </div>
      <button style="
        background: ${buttonBg};
        color: white;
        border: none;
        padding: 9px 28px;
        border-radius: 6px;
        cursor: pointer;
        font-size: 14px;
        font-weight: 600;
        transition: all 0.2s ease;
        box-shadow: 0 2px 8px rgba(14, 165, 233, 0.3);
      " id="msgOkBtn" onmouseover="this.style.boxShadow='0 4px 12px rgba(14, 165, 233, 0.5)';this.style.transform='scale(1.05)'" onmouseout="this.style.boxShadow='0 2px 8px rgba(14, 165, 233, 0.3)';this.style.transform='scale(1)'">OK</button>
    </div>
  `;

  document.body.appendChild(container);

  const okBtn = container.querySelector("#msgOkBtn");
  const close = () => {
    container.style.animation = "fadeOut 0.25s ease";
    setTimeout(() => container.remove(), 250);
  };

  okBtn.onclick = close;

  if (duration > 0) {
    setTimeout(close, duration);
  }
}

// =========================================================
// PAGE INITIALIZATION
// =========================================================
async function initRostersPage() {
  if (!document.getElementById("teamsRosterGroupedList")) return;

await loadTeamsList();
  await loadPlayersList();

  populateRosterFilterDropdowns();
  attachGlobalFilterEvents();
  attachTeamsTableSortEvents();

  applyMainRosterFilters();

  const params = new URLSearchParams(window.location.search);
  const deepLinkTeamId = params.get("teamId") || "";
  if (deepLinkTeamId) {
    const teamFilter = document.getElementById("filter-team");
    if (teamFilter) {
      teamFilter.value = deepLinkTeamId;
      globalFilters.teamId = deepLinkTeamId;
      applyMainRosterFilters();
    }

    await openRosterManager(deepLinkTeamId);

    const cleanUrl = `${window.location.pathname}${window.location.hash || ""}`;
    window.history.replaceState({}, document.title, cleanUrl);
  }

}

document.addEventListener("layoutLoaded", initRostersPage);
if (window.__layoutAlreadyLoaded) initRostersPage();

// =========================================================
// POPULATE FILTER DROPDOWNS
// =========================================================
function populateRosterFilterDropdowns() {
  const orgSelect = document.getElementById("filter-organization");
  const teamSelect = document.getElementById("filter-team");
  const levelSelect = document.getElementById("filter-level");

  if (!orgSelect || !teamSelect || !levelSelect) return;

  orgSelect.innerHTML = `<option value="">Organization: All</option>`;
  teamSelect.innerHTML = `<option value="">Team: All</option>`;
  levelSelect.innerHTML = `<option value="">Level: All</option>`;

  // --- ORGANIZATIONS ---
  const orgMap = new Map();
  allTeams.forEach((t) => {
    if (t.organizationId && t.organizationName) {
      orgMap.set(t.organizationId, t.organizationName);
    }
  });

  [...orgMap.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .forEach(([orgId, orgName]) => {
      const opt = document.createElement("option");
      opt.value = orgId;
      opt.textContent = orgName;
      orgSelect.appendChild(opt);
    });

  // --- LEVELS ---
  const levelMap = new Map();
  allTeams.forEach((t) => {
    if (t.levelId && t.levelName) {
      levelMap.set(t.levelId, t.levelName);
    }
  });

  [...levelMap.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .forEach(([levelId, levelName]) => {
      const opt = document.createElement("option");
      opt.value = levelId;
      opt.textContent = levelName;
      levelSelect.appendChild(opt);
    });

  // --- TEAMS ---
  [...allTeams]
    .sort((a, b) => a.name.localeCompare(b.name))
    .forEach((t) => {
      const opt = document.createElement("option");
      opt.value = t.teamId;
      opt.textContent = `${t.name} (${t.levelName})`;
      teamSelect.appendChild(opt);
    });
}

// =========================================================
// FILTER EVENTS
// =========================================================
function attachGlobalFilterEvents() {
  const searchEl = document.getElementById("rosters-search-bar");
  if (searchEl) {
    searchEl.addEventListener("input", (e) => {
      globalFilters.search = e.target.value.toLowerCase();
      applyMainRosterFilters();
    });
  }

  const orgFilter = document.getElementById("filter-organization");
  if (orgFilter) {
    orgFilter.onchange = (e) => {
      globalFilters.organization = e.target.value;
      applyMainRosterFilters();
    };
  }

  const teamFilter = document.getElementById("filter-team");
  if (teamFilter) {
    teamFilter.onchange = (e) => {
      globalFilters.teamId = e.target.value;
      applyMainRosterFilters();
    };
  }

  const levelFilter = document.getElementById("filter-level");
  if (levelFilter) {
    levelFilter.onchange = (e) => {
      globalFilters.levelId = e.target.value;
      applyMainRosterFilters();
    };
  }

  const statusFilter = document.getElementById("filter-status");
  if (statusFilter) {
    statusFilter.onchange = (e) => {
      globalFilters.status = e.target.value;
      applyMainRosterFilters();
    };
  }

  const showExternalToggle = document.getElementById("rosters-show-external");
  if (showExternalToggle) {
    showExternalToggle.checked = false;
    showExternalToggle.onchange = (e) => {
      globalFilters.showExternal = !!e.target.checked;
      applyMainRosterFilters();
    };
  }
}

function attachTeamsTableSortEvents() {
  document.querySelectorAll("#teamsRosterTable .sortable").forEach((header) => {
    header.onclick = () => {
      const field = header.dataset.field;
      if (!field) return;

      teamsSort.direction =
        teamsSort.field === field && teamsSort.direction === "asc" ? "desc" : "asc";
      teamsSort.field = field;

      applyMainRosterFilters();
    };
  });
}

function isExternalTeam(team) {
  if (!team) return false;
  return team.organizationType === "External";
}

function sortTeamsForTable(teams) {
  if (!teamsSort.field) return teams;

  const direction = teamsSort.direction === "asc" ? 1 : -1;

  return teams.slice().sort((a, b) => {
    if (teamsSort.field === "rosterCount") {
      const countA = Number(a.rosterCount ?? 0);
      const countB = Number(b.rosterCount ?? 0);
      return (countA - countB) * direction;
    }

    if (teamsSort.field === "status") {
      const statusA = (a.isActive ? "Active" : "Inactive").toLowerCase();
      const statusB = (b.isActive ? "Active" : "Inactive").toLowerCase();
      return statusA.localeCompare(statusB) * direction;
    }

    const textA = (a[teamsSort.field] ?? "").toString().toLowerCase();
    const textB = (b[teamsSort.field] ?? "").toString().toLowerCase();
    return textA.localeCompare(textB) * direction;
  });
}

// =========================================================
// APPLY FILTERS
// =========================================================
function applyMainRosterFilters() {
  let filtered = [...allTeams];

  if (!globalFilters.showExternal) {
    filtered = filtered.filter((t) => !isExternalTeam(t));
  }

  // SEARCH
  if (globalFilters.search) {
    const s = globalFilters.search;
    filtered = filtered.filter((t) => {
      const name = (t.name || "").toLowerCase();
      const org = (t.organizationName || "").toLowerCase();
      const level = (t.levelName || "").toLowerCase();
      return name.includes(s) || org.includes(s) || level.includes(s);
    });
  }

  // ORGANIZATION
  if (globalFilters.organization) {
    filtered = filtered.filter(
      (t) => t.organizationId === globalFilters.organization,
    );
  }

  // TEAM
  if (globalFilters.teamId) {
    filtered = filtered.filter((t) => t.teamId === globalFilters.teamId);
  }

  // LEVEL
  if (globalFilters.levelId) {
    filtered = filtered.filter((t) => t.levelId === globalFilters.levelId);
  }

  // STATUS (Option B — use r.gamedayStatus)
  if (globalFilters.status) {
    filtered = filtered.filter((t) => {
      const roster = rosterCache[t.teamId] || [];
      return roster.some((r) => {
        const st = r.gamedayStatus ?? "Inactive";
        return st === globalFilters.status;
      });
    });
  }

  renderTeamsTable(sortTeamsForTable(filtered));
}

// =========================================================
// LOAD PLAYERS
// =========================================================
async function loadPlayersList() {
  try {
    const res = await authFetch(`/players/dto`);
    if (!res || !res.ok) {
      console.error("Failed to load players:", res?.status);
      allPlayers = [];
      return allPlayers;
    }

    allPlayers = await SeasonContext.filterPlayers(await res.json());
    return allPlayers;
  } catch (err) {
    console.error("Failed to load players:", err);
    allPlayers = [];
    return allPlayers;
  }
}

// =========================================================
// LOAD TEAMS
// =========================================================
async function loadTeamsList() {
  try {
    const res = await authFetch(`/teams`);
    if (!res || !res.ok) {
      console.error("Failed to load teams:", res?.status);
      allTeams = [];
      return [];
    }

    allTeams = await SeasonContext.filterTeams(await res.json());
    return allTeams;
  } catch (err) {
    console.error("Failed to load teams:", err);
    allTeams = [];
    return [];
  }
}
// =========================================================
// MAIN TEAM TABLE
// =========================================================
function renderTeamsTable(teams) {
  const container = document.getElementById("teamsRosterGroupedList");
  if (!container) return;

  if (!teams.length) {
    container.innerHTML = `<div class="nf-empty-state">No teams match your roster filters.</div>`;
    return;
  }

  const statusGroups = {
    active: teams.filter((team) => team.isActive),
    inactive: teams.filter((team) => !team.isActive),
  };

  const statusOrder = ["active", "inactive"].filter((key) => statusGroups[key].length > 0);

  container.innerHTML = statusOrder
    .map((statusKey, statusIndex) => {
      const statusItems = [...statusGroups[statusKey]].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      const orgGroups = new Map();

      statusItems.forEach((team) => {
        const orgLabel = team.organizationName || "External Team";
        if (!orgGroups.has(orgLabel)) orgGroups.set(orgLabel, []);
        orgGroups.get(orgLabel).push(team);
      });

      const orgMarkup = [...orgGroups.entries()]
        .map(([orgLabel, orgTeams], orgIndex) => {
          const cards = orgTeams
            .map((team) => {
              const displayType = team.teamType || "No type";
              const rosterCount = team.rosterCount ?? 0;

              return `
                <article class="nf-item-card roster-team-item-card">
                  <div class="nf-item-card-top">
                    <h4>${team.name || "Unnamed Team"}</h4>
                    <span class="status-badge ${team.isActive ? "active" : "inactive"}">${team.isActive ? "Active" : "Inactive"}</span>
                  </div>
                  <div class="nf-item-card-meta">
                    <span><i class="fa fa-building"></i> ${team.organizationName || "External Team"}</span>
                    <span><i class="fa fa-layer-group"></i> ${team.levelName || "No level"} • ${displayType}</span>
                    <span><i class="fa fa-users"></i> ${rosterCount} rostered players</span>
                  </div>
                  <div class="nf-item-card-actions">
                    <button class="nf-btn-icon roster-manage-btn" data-team-id="${team.teamId}" title="Manage Roster">
                      <i class="fa-solid fa-users"></i>
                    </button>
                  </div>
                </article>
              `;
            })
            .join("");

          return `
            <details class="nf-subgroup roster-organization-group">
              <summary>
                <span>${orgLabel}</span>
                <span class="nf-group-count">${orgTeams.length}</span>
              </summary>
              <div class="nf-card-grid">${cards}</div>
            </details>
          `;
        })
        .join("");

      return `
        <details class="nf-group" ${statusIndex === 0 ? "open" : ""}>
          <summary>
            <span>${statusKey === "active" ? "Active" : "Inactive"}</span>
            <span class="nf-group-count">${statusItems.length}</span>
          </summary>
          <div class="nf-group-content">
            ${orgMarkup}
          </div>
        </details>
      `;
    })
    .join("");

  wireRosterGroupedActions();
}

function wireRosterGroupedActions() {
  document.querySelectorAll(".roster-manage-btn").forEach((btn) => {
    btn.onclick = () => openRosterManager(btn.dataset.teamId);
  });
}

// =========================================================
// OPEN ROSTER MANAGER (uses new modal system)
// =========================================================
async function openRosterManager(teamId) {
window.currentRosterTeamId = teamId;

  openModal("rosterManagerOverlay", "rosterManagerModal");
  wireRosterCloseButtons();
const team = allTeams.find((t) => t.teamId === teamId);
const rosterHeadingParts = [team?.name, team?.teamType, team?.levelName]
    .map((value) => (value || "").toString().trim())
    .filter((value) => value.length > 0);
  const rosterHeading = rosterHeadingParts.join(" ");

  document.getElementById("rosterManagerTitle").textContent =
    `Manager Roster - ${rosterHeading}`;

  document.getElementById("rm-current-team").textContent = rosterHeading;
  const totalsEl = document.getElementById("rm-team-totals");
  if (totalsEl) totalsEl.textContent = "";

  // Render cached roster immediately
renderRosterManagerTable(rosterCache[teamId] || []);

  // Fetch fresh roster
await fetchRosterFresh(teamId);
}

// =========================================================
// FETCH ROSTER (fresh from API)
// =========================================================
async function fetchRosterFresh(teamId) {
  try {
if (!teamId) {
      throw new Error("No teamId provided to fetchRosterFresh!");
    }
    
    const url = `/teams/${teamId}/roster`;
const res = await authFetch(url);
if (!res || !res.ok) {
      throw new Error(`API returned ${res?.status ?? "no response"}`);
    }
    
    const fresh = await res.json();
// Handle both direct array and wrapped response
    const entries = Array.isArray(fresh) ? fresh : fresh.data || fresh.entries || [];
    
    rosterCache[teamId] = entries;
    renderRosterManagerTable(entries);
    
} catch (err) {
    console.error("❌ Roster refresh failed:", err);
    console.error("Error details:", err.message);
  }
}
// =========================================================
// ROSTER TABLE IN MODAL
// =========================================================
function renderRosterManagerTable(list) {
const body = document.getElementById("rm-roster-body");
if (!Array.isArray(list)) list = [];

  // --- TEAM TOTALS (based on full roster, not filtered view) ---
  const totalsEl = document.getElementById("rm-team-totals");
  if (totalsEl) {
    const normalizePos = (value) => (value ?? "").toString().trim().toUpperCase();
    const forwards = list.filter((r) => normalizePos(r.position) === "F").length;
    const defense = list.filter((r) => normalizePos(r.position) === "D").length;
    const goalies = list.filter((r) => normalizePos(r.position) === "G").length;
    totalsEl.textContent = `Total Players: ${list.length}   Total Forwards: ${forwards}   Total Defensemen: ${defense}   Total Goalies: ${goalies}`;
  }

  // --- SEARCH FILTER ---
  let filtered = list.filter((r) => {
    const s = rmSearch.toLowerCase();
    const fullName =
      r.fullName || `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim();

    return (
      fullName.toLowerCase().includes(s) ||
      (r.position ?? "").toLowerCase().includes(s)
    );
  });

  // --- POSITION FILTER ---
  filtered = filtered.filter((r) => {
    if (!rmFilters.position) return true;
    return r.position === rmFilters.position;
  });

  // --- SHOOTS FILTER ---
  filtered = filtered.filter((r) => {
    if (!rmFilters.shoots) return true;
    return r.shoots === rmFilters.shoots;
  });

  // --- STATUS FILTER (Option B — use r.gamedayStatus) ---
  filtered = filtered.filter((r) => {
    if (!rmFilters.status) return true;
    const st = r.gamedayStatus ?? "Inactive";
    return st === rmFilters.status;
  });

  // --- SORTING ---
  if (rmSort.field) {
    filtered = filtered.slice().sort((a, b) => {
      const direction = rmSort.direction === "asc" ? 1 : -1;

      // Sort jersey number numerically so 2 comes before 10.
      if (rmSort.field === "jerseyNumber") {
        const numA = Number.parseInt(a.jerseyNumber, 10);
        const numB = Number.parseInt(b.jerseyNumber, 10);
        const hasA = Number.isFinite(numA);
        const hasB = Number.isFinite(numB);

        if (!hasA && !hasB) return 0;
        if (!hasA) return 1;
        if (!hasB) return -1;
        return (numA - numB) * direction;
      }

      let A = a[rmSort.field];
      let B = b[rmSort.field];

      if (rmSort.field === "fullName") {
        A = a.fullName || `${a.firstName ?? ""} ${a.lastName ?? ""}`.trim();
        B = b.fullName || `${b.firstName ?? ""} ${b.lastName ?? ""}`.trim();
      }

      const textA = (A ?? "").toString().toLowerCase();
      const textB = (B ?? "").toString().toLowerCase();
      return textA.localeCompare(textB) * direction;
    });
  }

// --- RENDER ---
  const html = filtered
    .map((r) => {
      const fullName =
        r.fullName || `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim();

      const position = r.position || "-";
      const shoots = r.shoots || "-";
      const jersey = r.jerseyNumber ?? "-";
      const grade = r.grade ?? "-";
      const status = r.gamedayStatus ?? "Inactive";

      return `
      <tr data-roster-entry-id="${r.rosterEntryId}">
        <td>${fullName}</td>
        <td>${position}</td>
        <td>${shoots}</td>
        <td>${jersey}</td>
        <td>${grade}</td>
        <td>${status}</td>
        <td class="actions-col">
          <button class="nf-btn-icon edit" title="Edit">
            <i class="fa-solid fa-pen-to-square"></i>
          </button>
          <button class="nf-btn-icon delete" title="Delete">
            <i class="fa-solid fa-trash"></i>
          </button>
        </td>
      </tr>
    `;
    })
    .join("");

  if (body) {
    body.innerHTML = html;
} else {
    console.error("❌ body element not found!");
  }

  attachRosterManagerEvents();
}

// =========================================================
// ROSTER MANAGER EVENTS
// =========================================================
function attachRosterManagerEvents() {
  // --- SEARCH ---
  const searchEl = document.getElementById("rm-search");
  if (searchEl) {
    searchEl.oninput = (e) => {
      rmSearch = e.target.value;
      renderRosterManagerTable(rosterCache[window.currentRosterTeamId] || []);
    };
  }

  // --- POSITION FILTER ---
  const posFilter = document.getElementById("rm-filter-position");
  if (posFilter) {
    posFilter.onchange = (e) => {
      rmFilters.position = e.target.value;
      renderRosterManagerTable(rosterCache[window.currentRosterTeamId] || []);
    };
  }

  // --- SHOOTS FILTER ---
  const shootsFilter = document.getElementById("rm-filter-shoots");
  if (shootsFilter) {
    shootsFilter.onchange = (e) => {
      rmFilters.shoots = e.target.value;
      renderRosterManagerTable(rosterCache[window.currentRosterTeamId] || []);
    };
  }

  // --- STATUS FILTER ---
  const statusFilter = document.getElementById("rm-filter-status");
  if (statusFilter) {
    statusFilter.onchange = (e) => {
      rmFilters.status = e.target.value;
      renderRosterManagerTable(rosterCache[window.currentRosterTeamId] || []);
    };
  }

  // --- SORTING ---
  document.querySelectorAll("#rm-roster-table .sortable").forEach((th) => {
    th.onclick = () => {
      const field = th.dataset.field;
      rmSort.direction =
        rmSort.field === field && rmSort.direction === "asc" ? "desc" : "asc";
      rmSort.field = field;

      renderRosterManagerTable(rosterCache[window.currentRosterTeamId] || []);
    };
  });

  // --- EDIT BUTTONS ---
  document.querySelectorAll("#rm-roster-body .edit").forEach((btn) => {
    btn.onclick = (e) => {
      const row = e.target.closest("tr");
      const entryId = row.dataset.rosterEntryId;
      roster_openEdit(entryId);
    };
  });

  // --- DELETE BUTTONS ---
  document.querySelectorAll("#rm-roster-body .delete").forEach((btn) => {
    btn.onclick = (e) => {
      const row = e.target.closest("tr");
      const entryId = row.dataset.rosterEntryId;
      openDeleteRoster(entryId);
    };
  });

  // --- CASCADE EVENTS (Org → Team → Player) ---
  if (!attachRosterManagerEvents._cascadeWired) {
    document.addEventListener("change", (e) => {
      if (e.target.id === "roster-org") {
        loadRosterTeams(e.target.value);
      }

      if (e.target.id === "roster-team") {
        loadRosterPlayersByTeam(e.target.value);
      }
    });

    attachRosterManagerEvents._cascadeWired = true;
  }
}
// =========================================================
// ROSTERS MODAL SYSTEM — CLEAN, RELIABLE, UNIFIED
// =========================================================

// Track active modal
let activeRosterModal = null;

// =========================================================
// OPEN / CLOSE HELPERS
// =========================================================
function openModal(overlayId, modalId) {
  const overlay = document.getElementById(overlayId);
  const modal = document.getElementById(modalId);

  if (!overlay || !modal) return;

  overlay.classList.add("active");
  modal.classList.add("active");

  activeRosterModal = { overlay, modal };
}

function closeModal(overlayId, modalId) {
  const overlay = document.getElementById(overlayId);
  const modal = document.getElementById(modalId);

  if (!overlay || !modal) return;

  overlay.classList.remove("active");
  modal.classList.remove("active");

  activeRosterModal = null;
}

// Close currently active modal
function closeActiveModal() {
if (!activeRosterModal) {
return;
  }
  
  const { overlay, modal } = activeRosterModal;
overlay.classList.remove("active");
  modal.classList.remove("active");
  
activeRosterModal = null;
}

// =========================================================
// ESC KEY CLOSE
// =========================================================
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (activeRosterModal?.modal?.id === "rosterImportModal") {
      closeRosterImportModal();
    } else {
      closeActiveModal();
    }
  }
});

// =========================================================
// OVERLAY CLICK CLOSE
// =========================================================
document.addEventListener("click", (e) => {
  if (!activeRosterModal) return;

  const { overlay, modal } = activeRosterModal;

  // If clicking the overlay (not the modal), close it
  if (e.target === overlay) {
    if (modal.id === "rosterImportModal") {
      closeRosterImportModal();
    } else {
      closeActiveModal();
    }
  }
});

// =========================================================
// WIRE ALL CLOSE BUTTONS
// =========================================================
function wireRosterCloseButtons() {
const buttons = document.querySelectorAll(".rm-close, .modal-close");
buttons.forEach((btn, idx) => {
    const modalId = btn.closest(".nf-modal")?.id || "unknown";
btn.onclick = () => {
// Special handling for add/delete modal close - restore manager modal
      if ((modalId === "addPlayerModal" || modalId === "rosterDeleteModal" || modalId === "rosterModal") && window.managerModalBackup) {
closeActiveModal();
        restoreModalState(window.managerModalBackup);
wireRosterCloseButtons();
      } else {
        closeActiveModal();
      }
    };
  });
  
}

// =========================================================
// ADD PLAYER — OPEN
// =========================================================
async function openAddRoster() {
// Save the manager modal reference before opening add modal
  window.managerModalBackup = activeRosterModal;
try {
    // Open the Add Player modal
    openModal("addPlayerModalOverlay", "addPlayerModal");
    wireRosterCloseButtons();
// Fetch available players for this team
const availablePlayers = await RosterApi.getAvailablePlayersForTeam(window.currentRosterTeamId);
if (!Array.isArray(availablePlayers)) {
      console.error("❌ Response is not an array!");
      throw new Error("API response is not an array");
    }

// Render players list with checkboxes
    const playersList = document.getElementById("addPlayersList");
    
    if (availablePlayers.length === 0) {
playersList.innerHTML = '<p style="color: #999; text-align: center;">No available players</p>';
    } else {
playersList.innerHTML = availablePlayers.map((player) => {
        const fullName = player.fullName || `${player.firstName} ${player.lastName}`;
        const position = player.position || "—";
        const shoots = player.shoots || "—";
        
        return `
          <div style="display: flex; align-items: center; padding: 8px; border-bottom: 1px solid #444;">
            <input 
              type="checkbox" 
              class="add-player-checkbox" 
              data-player-id="${player.playerId}"
              data-player-name="${fullName}"
              style="margin-right: 12px; width: 18px; height: 18px; cursor: pointer;">
            <div style="flex: 1;">
              <div style="font-weight: 500;">${fullName}</div>
              <div style="font-size: 12px; color: #999;">Pos: ${position} | Shoots: ${shoots}</div>
            </div>
          </div>
        `;
      }).join("");
}

} catch (error) {
    console.error("❌ Failed to open add roster modal:", error);
    console.error("Error details:", error.message, error.stack);
    showMessage("Failed to load available players. Please try again.", "error", 4000);
    closeActiveModal();
    if (window.managerModalBackup) {
      activeRosterModal = window.managerModalBackup;
      wireRosterCloseButtons();
    }
  }
}

// =========================================================
// ADD PLAYERS — SAVE (multiple)
// =========================================================
async function saveSelectedPlayers() {
  const saveBtn = document.getElementById("addPlayersSave");
  const originalText = saveBtn.textContent;

  try {
    const teamId = window.currentRosterTeamId;
    
    // Get all checked checkboxes
    const checkedBoxes = document.querySelectorAll(".add-player-checkbox:checked");
    
    if (checkedBoxes.length === 0) {
      showMessage("Please select at least one player.", "warning", 2500);
      return;
    }

saveBtn.textContent = "Adding...";
    saveBtn.disabled = true;

    const playerIds = [...checkedBoxes].map((checkbox) => checkbox.dataset.playerId);
    const result = await RosterApi.assignPlayersToTeams(playerIds, [teamId]);

// Close add modal
    closeActiveModal();

    // Restore manager modal visual state after closing add modal
    if (window.managerModalBackup) {
      restoreModalState(window.managerModalBackup);
      wireRosterCloseButtons();
    }

    // Refresh roster
await fetchRosterFresh(teamId);

// Reset button
    saveBtn.textContent = originalText;
    saveBtn.disabled = false;

    showMessage(
      `Added ${result.assignmentsAdded} player assignment(s); ` +
      `${result.assignmentsSkipped} already existed.`,
      "success",
      3500,
    );

  } catch (error) {
    console.error("❌ Save failed:", error);
    saveBtn.textContent = "Add Failed - Try Again";
    saveBtn.style.backgroundColor = "#d32f2f";

    setTimeout(() => {
      saveBtn.textContent = originalText;
      saveBtn.style.backgroundColor = "";
      saveBtn.disabled = false;
    }, 3000);
  }
}

// =========================================================
// REFRESH JERSEY NUMBERS FROM PLAYERS DB
// =========================================================
async function refreshRosterJerseyNumbers() {
  const refreshBtn = document.getElementById("rm-refresh-jerseys");
  const originalText = refreshBtn?.textContent || "Refresh Jersey Numbers";

  try {
    const teamId = window.currentRosterTeamId;
    if (!teamId) {
      showMessage("No team selected.", "warning", 2500);
      return;
    }

    if (refreshBtn) {
      refreshBtn.textContent = "Refreshing...";
      refreshBtn.disabled = true;
    }

    if (!allPlayers || allPlayers.length === 0) {
      await loadPlayersList();
    }

    const roster = rosterCache[teamId] || [];
    if (!roster.length) {
      showMessage("No roster entries found for this team.", "warning", 2500);
      return;
    }

    const normalizeGuid = (value) =>
      value == null ? "" : String(value).trim().toLowerCase();

    const defaultJerseyByPlayerId = new Map();
    (allPlayers || []).forEach((p) => {
      const key = normalizeGuid(p.playerId ?? p.id ?? p.PlayerId ?? p.Id);
      if (!key) return;
      defaultJerseyByPlayerId.set(key, p.jerseyNumber ?? null);
    });

    const entriesToRefresh = roster.filter((entry) => {
      const playerKey = normalizeGuid(entry.playerId ?? entry.PlayerId);
      const defaultJersey = defaultJerseyByPlayerId.get(playerKey);
      return defaultJersey !== undefined && (entry.jerseyNumber ?? null) !== defaultJersey;
    });

    if (!entriesToRefresh.length) {
      showMessage("Jersey numbers are already up to date.", "info", 2500);
      return;
    }

    let updatedCount = 0;
    let failedCount = 0;

    for (const entry of entriesToRefresh) {
      try {
        const detail = await RosterApi.getById(entry.rosterEntryId);
        const playerKey = normalizeGuid(entry.playerId ?? entry.PlayerId);
        const defaultJersey = defaultJerseyByPlayerId.get(playerKey) ?? null;

        const payload = {
          jerseyNumber: defaultJersey,
          position: detail.position ?? null,
          shoots: detail.shoots ?? null,
          gamedayStatus:
            detail.gamedayStatus ?? (detail.isActive ? "Active" : "Inactive"),
          lineNumber: detail.lineNumber ?? null,
          grade: detail.grade ?? null,
          notes: detail.notes ?? null,
          isCaptain: !!detail.isCaptain,
          isAssistantCaptain: !!detail.isAssistantCaptain,
          isGoalie: !!detail.isGoalie,
          isActive: detail.isActive !== false,
        };

        await RosterApi.update(entry.rosterEntryId, payload);
        updatedCount++;
      } catch (err) {
        console.error("Failed to refresh jersey number for entry:", entry, err);
        failedCount++;
      }
    }

    await fetchRosterFresh(teamId);

    if (failedCount === 0) {
      showMessage(`Updated ${updatedCount} jersey number${updatedCount !== 1 ? "s" : ""}.`, "success", 3000);
    } else {
      showMessage(`Updated ${updatedCount}. Failed ${failedCount}.`, "warning", 3500);
    }
  } catch (error) {
    console.error("Refresh jersey numbers failed:", error);
    showMessage("Failed to refresh jersey numbers.", "error", 3500);
  } finally {
    if (refreshBtn) {
      refreshBtn.textContent = originalText;
      refreshBtn.disabled = false;
    }
  }
}

function splitCsvLine(line) {
  const values = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];

    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (ch === "," && !inQuotes) {
      values.push(current);
      current = "";
      continue;
    }

    current += ch;
  }

  values.push(current);
  return values;
}

function normalizeCsvHeader(value) {
  return (value ?? "")
    .toString()
    .trim()
    .toLowerCase()
    .replace(/[\s_-]/g, "");
}

function parseCsvText(text) {
  const lines = (text ?? "")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (!lines.length) return [];

  const headers = splitCsvLine(lines[0]).map(normalizeCsvHeader);
  const rows = [];

  for (let i = 1; i < lines.length; i++) {
    const values = splitCsvLine(lines[i]);
    const row = {};

    headers.forEach((header, index) => {
      row[header] = (values[index] ?? "").toString().trim();
    });

    rows.push(row);
  }

  return rows;
}

function normalizeRosterPosition(value) {
  const v = (value ?? "").toString().trim().toUpperCase();
  if (v === "F" || v === "FORWARD") return "F";
  if (v === "D" || v === "DEFENSE" || v === "DEFENCEMAN" || v === "DEFENSEMAN") return "D";
  if (v === "G" || v === "GOALIE" || v === "GOALTENDER") return "G";
  return null;
}

function normalizeRosterGrade(value) {
  const normalized = (value ?? "").toString().trim().replace(/\.$/, "").toUpperCase();
  const gradeNames = {
    FR: 9,
    FRESHMAN: 9,
    SO: 10,
    SOPHOMORE: 10,
    JR: 11,
    JUNIOR: 11,
    SR: 12,
    SENIOR: 12,
  };
  if (Object.hasOwn(gradeNames, normalized)) return gradeNames[normalized];
  const grade = Number.parseInt(normalized, 10);
  return Number.isFinite(grade) ? grade : null;
}

function downloadRosterSampleCsv() {
  const sample = [
    "fullName,position,jerseyNumber,grade",
    "Alex Smith,F,12,10",
    "Jordan Lee,D,4,11",
    "Casey Brown,G,30,12",
  ].join("\n");

  const blob = new Blob([sample], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "roster-upload-sample.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function escapeRosterImportHtml(value) {
  return (value ?? "")
    .toString()
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function getRosterImportEligibleTeams(selectedTeam) {
  if (!selectedTeam) return [];

  const selectedType = (selectedTeam.teamType || "").toString().trim().toLowerCase();
  return allTeams
    .filter((team) =>
      team.organizationId === selectedTeam.organizationId &&
      team.seasonId === selectedTeam.seasonId &&
      (team.teamType || "").toString().trim().toLowerCase() === selectedType)
    .sort((a, b) => {
      const aLabel = `${a.name || ""} ${a.levelName || ""}`;
      const bLabel = `${b.name || ""} ${b.levelName || ""}`;
      return aLabel.localeCompare(bLabel);
    });
}

function getSelectedRosterImportTeamIds() {
  return [...document.querySelectorAll(".roster-import-team:checked")]
    .map((checkbox) => checkbox.value)
    .filter(Boolean);
}

function buildRosterImportPlayers(rows, teamIds) {
  return rows.map((row) => {
    const jerseyNumber = Number.parseInt(row.jerseynumber, 10);
    return {
      fullName: (row.fullname || "").toString().trim(),
      position: normalizeRosterPosition(row.position),
      jerseyNumber: Number.isFinite(jerseyNumber) ? jerseyNumber : null,
      grade: normalizeRosterGrade(row.grade),
      ...(Array.isArray(teamIds) ? { teamIds: [...teamIds] } : {}),
    };
  });
}

function resetRosterImportPreview() {
  rosterImportState.preview = null;
  const summary = document.getElementById("rosterImportPreviewSummary");
  const rows = document.getElementById("rosterImportPreviewRows");
  const action = document.getElementById("rosterImportAction");
  if (summary) {
    summary.textContent = "Select the destination teams, then preview the import.";
  }
  if (rows) rows.innerHTML = "";
  if (action) {
    action.textContent = "Preview Import";
    action.disabled = false;
  }
}

function getRosterImportResultLabel(status) {
  if (status === "new") return "New";
  if (status === "existing") return "Add";
  if (status === "alreadyAssigned" || status === "excluded") return "Skip";
  return "Fix";
}

function getRosterImportTeamLabel(team, fallback) {
  return (team?.levelName || team?.name || fallback || "").toString().trim();
}

function setRosterImportPlayerField(player, field, value) {
  if (field === "fullName") {
    player.fullName = value.toString().trim();
    return;
  }
  if (field === "position") {
    player.position = value || null;
    return;
  }
  if (field === "jerseyNumber" || field === "grade") {
    player[field] = value === "" ? null : Number(value);
  }
}

function renderRosterImportPreview(preview) {
  const summary = document.getElementById("rosterImportPreviewSummary");
  const rows = document.getElementById("rosterImportPreviewRows");
  const action = document.getElementById("rosterImportAction");
  if (!summary || !rows || !action) return;

  summary.className = preview.canImport ? "nf-success-state" : "nf-empty-state";
  if (preview.canImport) {
    summary.textContent =
      `${preview.newPlayerCount} new player(s), ${preview.existingPlayerCount} existing player(s), ` +
      `${preview.assignmentCount} assignment(s) to add, ${preview.alreadyAssignedCount} already assigned.`;
  } else if (preview.blockingIssueCount > 0) {
    summary.textContent = `${preview.blockingIssueCount} row(s) must be corrected before importing.`;
  } else {
    summary.textContent = "Select at least one team for at least one player.";
  }

  const statusLabels = {
    new: "New player",
    existing: "Existing player",
    alreadyAssigned: "Already assigned",
    ambiguous: "Ambiguous",
    gradeConflict: "Grade conflict",
    inactive: "Inactive player",
    duplicate: "Duplicate row",
    invalid: "Invalid",
    excluded: "Excluded",
  };

  const teamColumns = preview.teamIds.map((teamId) => {
    const team = allTeams.find((candidate) => candidate.teamId === teamId);
    const label = getRosterImportTeamLabel(team, teamId);
    return { teamId, label };
  });

  rows.innerHTML = `
    <table class="data-table roster-import-preview-table">
      <thead>
        <tr>
          <th>Ln</th>
          <th>Player</th>
          <th>#</th>
          <th>Pos</th>
          <th>Yr</th>
          ${teamColumns.map((team) =>
            `<th>${escapeRosterImportHtml(team.label)}</th>`).join("")}
          <th>Status</th>
          <th>Result</th>
        </tr>
      </thead>
      <tbody>
        ${preview.players.map((player, playerIndex) => {
          const importPlayer = rosterImportState.players[playerIndex] || {};
          const result = getRosterImportResultLabel(player.status);
          return `
          <tr>
            <td class="roster-import-line">${player.lineNumber}</td>
            <td>
              <input type="text" class="nf-input roster-import-player-field roster-import-player-name"
                data-player-index="${playerIndex}" data-field="fullName"
                value="${escapeRosterImportHtml(importPlayer.fullName || player.fullName)}"
                aria-label="Player name for line ${player.lineNumber}" />
            </td>
            <td>
              <input type="number" class="nf-input roster-import-player-field roster-import-number"
                data-player-index="${playerIndex}" data-field="jerseyNumber" min="0" max="99"
                value="${escapeRosterImportHtml(importPlayer.jerseyNumber ?? "")}"
                aria-label="Jersey number for ${escapeRosterImportHtml(player.fullName)}" />
            </td>
            <td>
              <select class="nf-input roster-import-player-field roster-import-position"
                data-player-index="${playerIndex}" data-field="position"
                aria-label="Position for ${escapeRosterImportHtml(player.fullName)}">
                ${[
                  ["", "-"],
                  ["F", "F"],
                  ["D", "D"],
                  ["G", "G"],
                ].map(([value, label]) =>
                  `<option value="${value}" ${importPlayer.position === value ? "selected" : ""}>${label}</option>`).join("")}
              </select>
            </td>
            <td>
              <select class="nf-input roster-import-player-field roster-import-grade"
                data-player-index="${playerIndex}" data-field="grade"
                aria-label="Grade or year for ${escapeRosterImportHtml(player.fullName)}">
                ${[
                  ["", "-"],
                  [9, "9"],
                  [10, "10"],
                  [11, "11"],
                  [12, "12"],
                ].map(([value, label]) =>
                  `<option value="${value}" ${importPlayer.grade === value ? "selected" : ""}>${label}</option>`).join("")}
              </select>
            </td>
            ${teamColumns.map((team) => `
              <td class="roster-import-team-cell">
                <input
                  type="checkbox"
                  class="roster-import-player-team"
                  data-player-index="${playerIndex}"
                  data-team-id="${team.teamId}"
                  ${player.selectedTeamIds.includes(team.teamId) ? "checked" : ""}
                  aria-label="${escapeRosterImportHtml(`${player.fullName}: ${team.label}`)}"
                />
              </td>
            `).join("")}
            <td title="${escapeRosterImportHtml(player.message)}">${escapeRosterImportHtml(statusLabels[player.status] || player.status)}</td>
            <td title="${escapeRosterImportHtml(player.message)}"><strong>${result}</strong></td>
          </tr>
        `; }).join("")}
      </tbody>
    </table>
  `;

  document.querySelectorAll(".roster-import-player-field").forEach((field) => {
    field.onchange = async () => {
      const playerIndex = Number.parseInt(field.dataset.playerIndex, 10);
      const player = rosterImportState.players[playerIndex];
      if (!player) return;
      setRosterImportPlayerField(player, field.dataset.field, field.value);
      rosterImportState.preview = null;
      await previewRosterImport();
    };
  });

  document.querySelectorAll(".roster-import-player-team").forEach((checkbox) => {
    checkbox.onchange = async () => {
      const playerIndex = Number.parseInt(checkbox.dataset.playerIndex, 10);
      const player = rosterImportState.players[playerIndex];
      if (!player) return;

      const selected = new Set(player.teamIds);
      if (checkbox.checked) {
        selected.add(checkbox.dataset.teamId);
      } else {
        selected.delete(checkbox.dataset.teamId);
      }
      player.teamIds = [...selected];
      rosterImportState.preview = null;
      await previewRosterImport();
    };
  });

  action.textContent = preview.canImport ? "Import Players" : "Preview Import";
  action.disabled = !preview.canImport;
}

function closeRosterImportModal() {
  closeModal("rosterImportModalOverlay", "rosterImportModal");
  if (rosterImportState.managerBackup) {
    restoreModalState(rosterImportState.managerBackup);
  }
  rosterImportState = {
    rows: [],
    players: [],
    preview: null,
    managerBackup: null,
  };
  rosterImportPreviewSequence++;
}

async function previewRosterImport() {
  const requestSequence = ++rosterImportPreviewSequence;
  const teamIds = getSelectedRosterImportTeamIds();
  if (teamIds.length === 0) {
    rosterImportState.preview = null;
    resetRosterImportPreview();
    showMessage("Select at least one destination team.", "warning", 3000);
    return;
  }

  const action = document.getElementById("rosterImportAction");
  if (action) {
    action.disabled = true;
    action.textContent = "Previewing...";
  }

  try {
    if (rosterImportState.players.length === 0) {
      rosterImportState.players = buildRosterImportPlayers(
        rosterImportState.rows,
        teamIds,
      );
    }

    const preview = await RosterApi.previewPlayerImport(
      teamIds,
      rosterImportState.players,
    );
    if (requestSequence !== rosterImportPreviewSequence) return;
    rosterImportState.preview = preview;
    renderRosterImportPreview(preview);
  } catch (error) {
    if (requestSequence !== rosterImportPreviewSequence) return;
    console.error("Roster import preview failed:", error);
    resetRosterImportPreview();
    showMessage(error.message || "Failed to preview roster import.", "error", 4500);
  }
}

async function applyRosterImport() {
  const preview = rosterImportState.preview;
  if (!preview?.canImport) {
    await previewRosterImport();
    return;
  }

  const teamIds = getSelectedRosterImportTeamIds();
  if (teamIds.length === 0) {
    resetRosterImportPreview();
    showMessage("Select at least one destination team.", "warning", 3000);
    return;
  }

  const action = document.getElementById("rosterImportAction");
  if (action) {
    action.disabled = true;
    action.textContent = "Importing...";
  }

  try {
    const result = await RosterApi.importPlayers(
      teamIds,
      rosterImportState.players,
    );

    teamIds.forEach((teamId) => {
      delete rosterCache[teamId];
    });

    if (window.currentRosterTeamId) {
      await fetchRosterFresh(window.currentRosterTeamId);
    }

    showMessage(
      `Import complete. Created ${result.playersCreated}, matched ${result.existingPlayersMatched}, ` +
      `added ${result.assignmentsAdded} assignment(s), skipped ${result.assignmentsSkipped}.`,
      "success",
      5000,
    );
    closeRosterImportModal();
  } catch (error) {
    console.error("Roster import failed:", error);
    if (action) {
      action.disabled = false;
      action.textContent = "Import Players";
    }
    showMessage(error.message || "Roster import failed.", "error", 5000);
  }
}

function openRosterImportModal(rows, selectedTeam) {
  const eligibleTeams = getRosterImportEligibleTeams(selectedTeam);
  const teamContainer = document.getElementById("rosterImportTeams");
  const action = document.getElementById("rosterImportAction");
  const cancel = document.getElementById("rosterImportCancel");
  const closeX = document.getElementById("rosterImportCloseX");

  if (!teamContainer || !action || !cancel || !closeX) {
    throw new Error("Roster import modal is not available.");
  }

  if (eligibleTeams.length === 0) {
    throw new Error("No eligible destination teams were found.");
  }

  rosterImportState = {
    rows,
    players: [],
    preview: null,
    managerBackup: activeRosterModal,
  };

  teamContainer.innerHTML = eligibleTeams.map((team) => {
    const label = [team.name, team.teamType, team.levelName]
      .map((value) => (value || "").toString().trim())
      .filter(Boolean)
      .join(" ");
    return `
      <label class="team-toggle-row">
        <input
          type="checkbox"
          class="roster-import-team"
          value="${team.teamId}"
          ${team.teamId === selectedTeam.teamId ? "checked" : ""}
        />
        <span class="label-text">${escapeRosterImportHtml(label)}</span>
      </label>
    `;
  }).join("");

  document.querySelectorAll(".roster-import-team").forEach((checkbox) => {
    checkbox.onchange = () => {
      rosterImportState.players = buildRosterImportPlayers(
        rosterImportState.rows,
        getSelectedRosterImportTeamIds(),
      );
      resetRosterImportPreview();
    };
  });

  action.onclick = () => {
    if (rosterImportState.preview?.canImport) {
      applyRosterImport();
    } else {
      previewRosterImport();
    }
  };
  cancel.onclick = closeRosterImportModal;
  closeX.onclick = closeRosterImportModal;

  resetRosterImportPreview();
  openModal("rosterImportModalOverlay", "rosterImportModal");
}

async function importRosterFromFile(file) {
  const uploadBtn = document.getElementById("rm-upload-roster");
  const inputEl = document.getElementById("rm-upload-input");
  const originalBtnText = uploadBtn?.textContent || "Upload Roster CSV or PDF";

  try {
    const teamId = window.currentRosterTeamId;
    if (!teamId) {
      showMessage("No team selected.", "warning", 2500);
      return;
    }

    if (!file) {
      showMessage("Please select a CSV or PDF file.", "warning", 2500);
      return;
    }

    if (uploadBtn) {
      uploadBtn.disabled = true;
      uploadBtn.textContent = "Reading...";
    }

    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
    let rows;
    if (isPdf) {
      const { readMshslRosterPdf } = await import("/js/pdf-roster.js");
      const result = await readMshslRosterPdf(file);
      rows = result.players.map((player) => ({
        fullname: player.fullName,
        position: player.position,
        jerseynumber: player.jerseyNumber,
        grade: player.grade,
      }));
    } else {
      if (file.type && file.type !== "text/csv" && !/\.csv$/i.test(file.name || "")) {
        throw new Error("Choose a CSV or text-based MSHSL PDF file.");
      }
      const csvText = await file.text();
      rows = parseCsvText(csvText);
      if (!rows.length) {
        showMessage("CSV file is empty.", "warning", 3000);
        return;
      }

      const requiredHeaders = ["fullname", "position", "jerseynumber", "grade"];
      const providedHeaders = Object.keys(rows[0] || {});
      const missingHeaders = requiredHeaders.filter((h) => !providedHeaders.includes(h));
      if (missingHeaders.length) {
        showMessage(
          `Missing required CSV columns: ${missingHeaders.join(", ")}. Expected: fullName, position, jerseyNumber, grade.`,
          "warning",
          5000,
        );
        return;
      }
    }

    const selectedTeam = allTeams.find((team) => team.teamId === teamId) || null;
    if (!selectedTeam) {
      throw new Error("The selected team could not be found.");
    }

    openRosterImportModal(rows, selectedTeam);
  } catch (error) {
    console.error("Roster file upload failed:", error);
    showMessage(error.message || "Roster upload failed. Please verify the file format.", "error", 5000);
  } finally {
    if (uploadBtn) {
      uploadBtn.disabled = false;
      uploadBtn.textContent = originalBtnText;
    }
    if (inputEl) {
      inputEl.value = "";
    }
  }
}

function openRosterFilePicker() {
  const inputEl = document.getElementById("rm-upload-input");
  if (!inputEl) {
    showMessage("Upload input is not available.", "error", 3000);
    return;
  }

  inputEl.click();
}

// =========================================================
// EDIT PLAYER — OPEN
// =========================================================
async function roster_openEdit(entryId) {
try {
    const entry = await RosterApi.getById(entryId);
    
// Set global state FIRST
    window.currentRosterEntryId = entryId;
    window.currentRosterTeamId = entry.teamId;
// Save the manager modal reference before opening edit modal
    window.managerModalBackup = activeRosterModal;
// Open modal
    openModal("rosterModalOverlay", "rosterModal");
    wireRosterCloseButtons();
// Player name
    document.getElementById("editPlayerName").textContent =
      entry.fullName || `${entry.firstName ?? ""} ${entry.lastName ?? ""}`.trim();

    // Position (F/D/G) - null → empty string
    const posVal = entry.position;
    document.getElementById("editPosition").value = posVal ?? "";
// Jersey # (null → empty string)
    const jerseyNumVal = entry.jerseyNumber;
    document.getElementById("editJersey").value =
      jerseyNumVal == null || jerseyNumVal === "" ? "" : String(jerseyNumVal);
// Game Day Status: prefer gamedayStatus, fall back to isActive
    const isActive =
      entry.gamedayStatus === "Active" ||
      (entry.gamedayStatus == null && entry.isActive === true);

    document.getElementById("editStatus").checked = isActive;
} catch (error) {
    console.error("❌ Failed to open roster entry for edit:", error);
    console.error("Error stack:", error.stack);
    alert("Failed to load roster entry. Please try again.");
  }
}

// =========================================================
// DELETE MODAL — OPEN
// =========================================================
function openDeleteRoster(entryId) {
  window.currentRosterEntryId = entryId;

  openModal("rosterDeleteModalOverlay", "rosterDeleteModal");
  wireRosterCloseButtons();
}

// =========================================================
// SAVE ROSTER ENTRY (ADD OR EDIT)
// =========================================================
async function saveRosterEntry() {
  const saveBtn = document.getElementById("rosterSave");
  const originalText = saveBtn.textContent;
  
  try {
    const entryId = window.currentRosterEntryId;
    const teamId = window.currentRosterTeamId;
    
if (!entryId) {
      throw new Error("No entry ID set!");
    }
    
    const jerseyVal = document.getElementById("editJersey").value;
    const payload = {
      position: document.getElementById("editPosition").value || null,
      jerseyNumber: jerseyVal === "" ? null : parseInt(jerseyVal, 10),
      gamedayStatus: document.getElementById("editStatus").checked
        ? "Active"
        : "Inactive",
      isActive: document.getElementById("editStatus").checked,
    };

saveBtn.textContent = "Saving...";
    saveBtn.disabled = true;

    const response = await RosterApi.update(entryId, payload);
closeActiveModal();
// Restore manager modal visual state after closing edit modal
    if (window.managerModalBackup) {
restoreModalState(window.managerModalBackup);
      wireRosterCloseButtons();
}
    
await fetchRosterFresh(teamId);
    
// ✅ RESET BUTTON AFTER SUCCESS
saveBtn.textContent = originalText;
    saveBtn.disabled = false;
    saveBtn.style.backgroundColor = "";
    
  } catch (error) {
    console.error("❌ Save failed:", error);
    console.error("Error details:", error.message, error.stack);
    
    saveBtn.textContent = "Save Failed - Try Again";
    saveBtn.style.backgroundColor = "#d32f2f";
    
    setTimeout(() => {
saveBtn.textContent = originalText;
      saveBtn.style.backgroundColor = "";
      saveBtn.disabled = false;
    }, 3000);
  }
}

// =========================================================
// DELETE CONFIRM
// =========================================================
async function confirmDeleteRoster() {
  if (!window.currentRosterEntryId) {
    console.error("No roster entry ID set!");
    return;
  }

  const delBtn = document.getElementById("rosterDeleteConfirm");
  const originalText = delBtn.textContent;
  const teamId = window.currentRosterTeamId;
  const entryId = window.currentRosterEntryId;

  try {
delBtn.textContent = "Deleting...";
    delBtn.disabled = true;

    await RosterApi.delete(entryId);
closeActiveModal();
    
    // Restore manager modal visual state after closing delete modal
    if (window.managerModalBackup) {
restoreModalState(window.managerModalBackup);
      wireRosterCloseButtons();
} else {
      console.error("❌ managerModalBackup is NULL!");
    }
    
await fetchRosterFresh(teamId);
// ✅ RESET BUTTON AFTER SUCCESS
delBtn.textContent = originalText;
    delBtn.disabled = false;
    delBtn.style.backgroundColor = "";
    
    // Clear entry ID only (keep team ID for Add Player button to work)
    window.currentRosterEntryId = null;
} catch (error) {
    console.error("❌ Delete failed:", error);
    delBtn.textContent = "Delete Failed - Try Again";
    delBtn.style.backgroundColor = "#d32f2f";
    setTimeout(() => {
      delBtn.textContent = originalText;
      delBtn.style.backgroundColor = "";
      delBtn.disabled = false;
    }, 3000);
  }
}

// =========================================================
// INITIALIZE MODAL BUTTONS
// =========================================================
function initRosterModalButtons() {
  // Add Player button inside Roster Manager
  const addBtn = document.getElementById("rm-add-player");
  if (addBtn) {
    addBtn.onclick = () => openAddRoster();
  }

  const refreshJerseysBtn = document.getElementById("rm-refresh-jerseys");
  if (refreshJerseysBtn) {
    refreshJerseysBtn.onclick = () => refreshRosterJerseyNumbers();
  }

  const uploadBtn = document.getElementById("rm-upload-roster");
  if (uploadBtn) {
    uploadBtn.onclick = () => openRosterFilePicker();
  }

  const downloadSampleBtn = document.getElementById("rm-download-sample");
  if (downloadSampleBtn) {
    downloadSampleBtn.onclick = () => downloadRosterSampleCsv();
  }

  const uploadInput = document.getElementById("rm-upload-input");
  if (uploadInput) {
    uploadInput.onchange = async (e) => {
      const file = e.target?.files?.[0] || null;
      await importRosterFromFile(file);
    };
  }

  // Add Players modal — Save button (multiple players)
  const addPlayersSaveBtn = document.getElementById("addPlayersSave");
  if (addPlayersSaveBtn) {
    addPlayersSaveBtn.onclick = () => saveSelectedPlayers();
  }

  // Save button (Edit modal)
  const saveBtn = document.getElementById("rosterSave");
  if (saveBtn) {
    saveBtn.onclick = () => saveRosterEntry();
  }

  // Cancel button
  const cancelBtn = document.getElementById("rosterCancel");
  if (cancelBtn) {
    cancelBtn.onclick = () => closeActiveModal();
  }

  // Delete confirm
  const delConfirm = document.getElementById("rosterDeleteConfirm");
  if (delConfirm) {
    delConfirm.onclick = () => confirmDeleteRoster();
  }

  // Delete cancel
  const delCancel = document.getElementById("rosterDeleteCancel");
  if (delCancel) {
    delCancel.onclick = () => closeActiveModal();
  }

  wireRosterCloseButtons();
}

// Call after layout loads
document.addEventListener("layoutLoaded", initRosterModalButtons);

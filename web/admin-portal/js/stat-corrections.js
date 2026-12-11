(function () {
  let editor = null;
  let draft = null;
  let gameId = null;
  let hasUnsavedChanges = false;

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function selected(value, expected) {
    return String(value) === String(expected) ? " selected" : "";
  }

  function ensureModal() {
    if (document.getElementById("statCorrectionOverlay")) return;
    document.body.insertAdjacentHTML(
      "beforeend",
      `
      <div id="statCorrectionOverlay" class="nf-modal-overlay stat-correction-overlay">
        <div class="nf-modal stat-correction-modal" role="dialog" aria-modal="true" aria-labelledby="statCorrectionTitle">
          <div class="nf-modal-header">
            <div>
              <h2 id="statCorrectionTitle">Edit Final Game Stats</h2>
              <p id="statCorrectionSubtitle" class="stat-correction-subtitle"></p>
            </div>
            <button type="button" class="modal-close" id="statCorrectionClose" aria-label="Close">×</button>
          </div>
          <div id="statCorrectionBody" class="nf-modal-body stat-correction-body"></div>
          <div class="nf-modal-footer stat-correction-footer">
            <span id="statCorrectionStatus" role="status"></span>
            <button type="button" class="nf-btn nf-btn-secondary" id="statCorrectionCancel">Cancel</button>
            <button type="button" class="nf-btn nf-btn-secondary" id="statCorrectionSave">Save</button>
            <button type="button" class="nf-btn nf-btn-primary" id="statCorrectionSendUpdate">Send Update</button>
          </div>
        </div>
      </div>
      <div id="statCorrectionReasonOverlay" class="nf-modal-overlay stat-correction-reason-overlay">
        <div class="nf-modal stat-correction-reason-modal" role="dialog" aria-modal="true" aria-labelledby="statCorrectionReasonTitle">
          <div class="nf-modal-header">
            <h2 id="statCorrectionReasonTitle">Reason for Correction</h2>
            <button type="button" class="modal-close" id="statCorrectionReasonClose" aria-label="Close">×</button>
          </div>
          <div class="nf-modal-body">
            <label for="statCorrectionReason"><strong>Why is the official game record being changed?</strong></label>
            <textarea id="statCorrectionReason" class="nf-input" rows="4" minlength="10" maxlength="500" placeholder="Explain why the official record is being changed."></textarea>
            <div class="stat-help">Required, 10–500 characters. This reason is stored in the permanent audit history.</div>
            <div id="statCorrectionReasonStatus" class="stat-correction-reason-status" role="status"></div>
          </div>
          <div class="nf-modal-footer">
            <button type="button" class="nf-btn nf-btn-secondary" id="statCorrectionReasonCancel">Back</button>
            <button type="button" class="nf-btn nf-btn-primary" id="statCorrectionReasonSubmit">Save</button>
          </div>
        </div>
      </div>
      <div id="statCorrectionSendOverlay" class="nf-modal-overlay stat-correction-send-overlay">
        <div class="nf-modal stat-correction-send-modal" role="dialog" aria-modal="true" aria-labelledby="statCorrectionSendTitle">
          <div class="nf-modal-header">
            <h2 id="statCorrectionSendTitle">Send Updated Scoresheet</h2>
            <button type="button" class="modal-close" id="statCorrectionSendClose" aria-label="Close">×</button>
          </div>
          <div id="statCorrectionSendBody" class="nf-modal-body"></div>
          <div class="nf-modal-footer">
            <span id="statCorrectionSendStatus" role="status"></span>
            <button type="button" class="nf-btn nf-btn-secondary" id="statCorrectionSendCancel">Cancel</button>
            <button type="button" class="nf-btn nf-btn-primary" id="statCorrectionSendSubmit">Send</button>
          </div>
        </div>
      </div>`,
    );
    document.getElementById("statCorrectionClose").onclick = close;
    document.getElementById("statCorrectionCancel").onclick = close;
    document.getElementById("statCorrectionSave").onclick = openReasonDialog;
    document.getElementById("statCorrectionSendUpdate").onclick = openSendDialog;
    document.getElementById("statCorrectionReasonClose").onclick = closeReasonDialog;
    document.getElementById("statCorrectionReasonCancel").onclick = closeReasonDialog;
    document.getElementById("statCorrectionReasonSubmit").onclick = saveCorrection;
    document.getElementById("statCorrectionSendClose").onclick = closeSendDialog;
    document.getElementById("statCorrectionSendCancel").onclick = closeSendDialog;
    document.getElementById("statCorrectionSendSubmit").onclick = sendUpdate;
    const body = document.getElementById("statCorrectionBody");
    body.addEventListener("click", handleClick);
    body.addEventListener("input", markUnsaved);
    body.addEventListener("change", markUnsaved);
  }

  function playerOptions(teamId, value, includeNone = false) {
    const options = (editor?.players || [])
      .filter((player) => player.teamId === teamId)
      .map(
        (player) =>
          `<option value="${player.playerId}"${selected(player.playerId, value)}>` +
          `${player.jerseyNumber == null ? "" : `#${player.jerseyNumber} `}${escapeHtml(player.playerName)}</option>`,
      )
      .join("");
    return `${includeNone ? '<option value="">None</option>' : ""}${options}`;
  }

  function teamOptions(value) {
    return `
      <option value="${editor.homeTeamId}"${selected(editor.homeTeamId, value)}>${escapeHtml(editor.homeTeamName)}</option>
      <option value="${editor.awayTeamId}"${selected(editor.awayTeamId, value)}>${escapeHtml(editor.awayTeamName)}</option>`;
  }

  function renderGoal(goal, index) {
    return `
      <tr data-goal-index="${index}">
        <td data-label="Team"><select class="nf-input stat-team" data-field="teamId">${teamOptions(goal.teamId)}</select></td>
        <td data-label="Scorer"><select class="nf-input stat-player" data-field="scorerId">${playerOptions(goal.teamId, goal.scorerId)}</select></td>
        <td data-label="Assist 1"><select class="nf-input stat-player" data-field="assist1Id">${playerOptions(goal.teamId, goal.assist1Id, true)}</select></td>
        <td data-label="Assist 2"><select class="nf-input stat-player" data-field="assist2Id">${playerOptions(goal.teamId, goal.assist2Id, true)}</select></td>
        <td data-label="Period"><input class="nf-input stat-period" data-field="period" type="number" min="1" max="4" value="${goal.period}" /></td>
        <td data-label="Time"><input class="nf-input stat-time" data-field="timeInPeriod" type="text" value="${escapeHtml(goal.timeInPeriod)}" placeholder="12:34" /></td>
        <td data-label="Strength">
          <select class="nf-input" data-field="strength">
            <option value="EV"${selected(goal.strength, "EV")}>Even</option>
            <option value="PP"${selected(goal.strength, "PP")}>Power Play</option>
            <option value="SH"${selected(goal.strength, "SH")}>Short Handed</option>
            <option value="EN"${selected(goal.strength, "EN")}>Empty Net</option>
            <option value="PS"${selected(goal.strength, "PS")}>Penalty Shot</option>
          </select>
        </td>
        <td class="stat-row-actions"><button type="button" class="nf-btn-icon delete stat-remove-goal" data-index="${index}" title="Remove goal"><i class="fa fa-trash"></i></button></td>
      </tr>`;
  }

  function renderPenalty(penalty, index) {
    return `
      <tr data-penalty-index="${index}">
        <td data-label="Team"><select class="nf-input stat-team" data-field="teamId">${teamOptions(penalty.teamId)}</select></td>
        <td data-label="Player"><select class="nf-input stat-player" data-field="playerId">${playerOptions(penalty.teamId, penalty.playerId)}</select></td>
        <td data-label="Infraction"><input class="nf-input" data-field="infraction" value="${escapeHtml(penalty.infraction)}" /></td>
        <td data-label="Type">
          <select class="nf-input" data-field="penaltyType">
            ${["Minor", "Bench Minor", "Double Minor", "Major", "Misconduct", "Game Misconduct", "Match", "DQ", "Penalty Shot"]
              .map((type) => `<option value="${type}"${selected(penalty.penaltyType, type)}>${type}</option>`)
              .join("")}
          </select>
        </td>
        <td data-label="Minutes"><input class="nf-input stat-duration" data-field="durationMinutes" type="number" min="0" max="60" value="${penalty.durationMinutes}" /></td>
        <td data-label="Period"><input class="nf-input stat-period" data-field="period" type="number" min="1" max="4" value="${penalty.period}" /></td>
        <td data-label="Time"><input class="nf-input stat-time" data-field="timeInPeriod" type="text" value="${escapeHtml(penalty.timeInPeriod)}" placeholder="12:34" /></td>
        <td data-label="Goal relationship">
          <select class="nf-input" data-field="goalPenaltyDisposition">
            <option value="">Not related to goal</option>
            <option value="NoTimeServedDueToGoal"${selected(penalty.goalPenaltyDisposition, "NoTimeServedDueToGoal")}>Goal canceled time</option>
            <option value="ServedNormally"${selected(penalty.goalPenaltyDisposition, "ServedNormally")}>Served normally</option>
          </select>
        </td>
        <td data-label="Notes"><input class="nf-input" data-field="notes" value="${escapeHtml(penalty.notes || "")}" /></td>
        <td class="stat-row-actions"><button type="button" class="nf-btn-icon delete stat-remove-penalty" data-index="${index}" title="Remove penalty"><i class="fa fa-trash"></i></button></td>
      </tr>`;
  }

  function renderGoalie(goalie, index) {
    return `
      <tr data-goalie-index="${index}">
        <td data-label="Team"><select class="nf-input stat-team" data-field="teamId">${teamOptions(goalie.teamId)}</select></td>
        <td data-label="Goalie"><input class="nf-input" data-field="goalieName" value="${escapeHtml(goalie.goalieName)}" /></td>
        ${["p1", "p2", "p3", "ot"]
          .map(
            (period) =>
              `<td data-label="${period === "ot" ? "OT" : period.toUpperCase()} shots against"><input class="nf-input stat-shot" data-shot-field="${period}" type="number" min="0" max="200" value="${goalie.shotsAgainstByPeriod?.[period] ?? 0}" /></td>`,
          )
          .join("")}
        <td data-label="Goals against"><input class="nf-input stat-shot" data-field="goalsAgainstEstimate" type="number" min="0" step="1" value="${goalie.goalsAgainstEstimate || 0}" /></td>
        <td data-label="Time in net (seconds)"><input class="nf-input stat-goalie-time" data-field="timeInNetSeconds" type="number" min="0" value="${goalie.timeInNetSeconds || 0}" /></td>
        <td class="stat-row-actions"><button type="button" class="nf-btn-icon delete stat-remove-goalie" data-index="${index}" title="Remove goalie"><i class="fa fa-trash"></i></button></td>
      </tr>`;
  }

  function shotInputs(side, shots) {
    return ["p1", "p2", "p3", "ot"]
      .map(
        (period) => `
          <label>${period === "ot" ? "OT" : period.toUpperCase()}
            <input id="stat-${side}-${period}" class="nf-input stat-shot" type="number" min="0" max="200" value="${shots[period] ?? 0}" />
          </label>`,
      )
      .join("");
  }

  function renderHistory() {
    if (!editor.corrections?.length) {
      return '<p class="stat-correction-empty">No previous corrections.</p>';
    }
    return editor.corrections
      .map(
        (item) => `
          <article class="stat-history-item">
            <div><strong>Correction #${item.revision}</strong> · ${escapeHtml(new Date(item.createdAtUtc).toLocaleString())}</div>
            <div>Changed by ${escapeHtml(item.actorName)}</div>
            <div><strong>Reason:</strong> ${escapeHtml(item.reason)}</div>
            <div>${escapeHtml(item.changeSummary)}</div>
            <div class="${item.notificationStatus === "Failed" ? "stat-email-failed" : ""}">
              Notification: ${escapeHtml(item.notificationStatus === "NotSent" ? "Not sent" : item.notificationStatus)}
              ${item.notificationError ? ` — ${escapeHtml(item.notificationError)}` : ""}
              ${
                item.notificationStatus === "Failed"
                  ? `<button type="button" class="nf-btn nf-btn-secondary stat-retry-email" data-correction-id="${item.correctionId}">Retry email</button>`
                  : ""
              }
            </div>
          </article>`,
      )
      .join("");
  }

  function render() {
    const homeGoals = draft.goals.filter((goal) => goal.teamId === editor.homeTeamId).length;
    const awayGoals = draft.goals.filter((goal) => goal.teamId === editor.awayTeamId).length;
    document.getElementById("statCorrectionSubtitle").textContent =
      `${editor.awayTeamName} ${awayGoals} – ${editor.homeTeamName} ${homeGoals} · Revision ${editor.revision}`;
    document.getElementById("statCorrectionBody").innerHTML = `
      <div class="stat-correction-warning">
        <strong>This is a finalized official game record.</strong>
        Saving creates a permanent correction. Sending an updated scoresheet is a separate action.
      </div>

      <section class="stat-correction-section">
        <div class="stat-section-heading"><h3>Goals</h3><button type="button" class="nf-btn nf-btn-secondary" id="statAddGoal">Add Goal</button></div>
        <div class="stat-table-wrap">
          <table class="stat-edit-table"><thead><tr><th>Team</th><th>Scorer</th><th>Assist 1</th><th>Assist 2</th><th>Period</th><th>Time</th><th>Strength</th><th></th></tr></thead>
          <tbody>${draft.goals.map(renderGoal).join("") || '<tr class="stat-empty-row"><td colspan="8">No goals recorded.</td></tr>'}</tbody></table>
        </div>
      </section>

      <section class="stat-correction-section">
        <div class="stat-section-heading"><h3>Penalties</h3><button type="button" class="nf-btn nf-btn-secondary" id="statAddPenalty">Add Penalty</button></div>
        <div class="stat-table-wrap">
          <table class="stat-edit-table stat-penalty-table"><thead><tr><th>Team</th><th>Player</th><th>Infraction</th><th>Type</th><th>Min.</th><th>Period</th><th>Time</th><th>Goal relationship</th><th>Notes</th><th></th></tr></thead>
          <tbody>${draft.penalties.map(renderPenalty).join("") || '<tr class="stat-empty-row"><td colspan="10">No penalties recorded.</td></tr>'}</tbody></table>
        </div>
      </section>

      <section class="stat-correction-section">
        <h3>Team Shots</h3>
        <div class="stat-shot-groups">
          <fieldset><legend>${escapeHtml(editor.homeTeamName)}</legend><div class="stat-shot-grid">${shotInputs("home", draft.homeShots)}</div></fieldset>
          <fieldset><legend>${escapeHtml(editor.awayTeamName)}</legend><div class="stat-shot-grid">${shotInputs("away", draft.awayShots)}</div></fieldset>
        </div>
      </section>

      <section class="stat-correction-section">
        <div class="stat-section-heading"><h3>Goalie Statistics</h3><button type="button" class="nf-btn nf-btn-secondary" id="statAddGoalie">Add Goalie</button></div>
        <p class="stat-help">Time in net is entered in seconds. Saves and save percentage are recalculated from shots against and goals against.</p>
        <div class="stat-table-wrap">
          <table class="stat-edit-table"><thead><tr><th>Team</th><th>Goalie</th><th>P1 SA</th><th>P2 SA</th><th>P3 SA</th><th>OT SA</th><th>GA</th><th>Time (sec)</th><th></th></tr></thead>
          <tbody>${draft.goalies.map(renderGoalie).join("") || '<tr class="stat-empty-row"><td colspan="9">No goalie statistics recorded.</td></tr>'}</tbody></table>
        </div>
      </section>

      <section class="stat-correction-section">
        <h3>Correction History</h3>
        ${renderHistory()}
      </section>`;
    wireTeamChanges();
    updateActionState();
  }

  function wireTeamChanges() {
    document.querySelectorAll("#statCorrectionBody .stat-team").forEach((select) => {
      select.onchange = () => {
        syncDraftFromDom();
        render();
      };
    });
  }

  function syncRows(selector, source) {
    document.querySelectorAll(selector).forEach((row) => {
      const index = Number(row.dataset.goalIndex ?? row.dataset.penaltyIndex ?? row.dataset.goalieIndex);
      const item = source[index];
      if (!item) return;
      row.querySelectorAll("[data-field]").forEach((input) => {
        const field = input.dataset.field;
        if (["period", "durationMinutes", "timeInNetSeconds", "goalsAgainstEstimate"].includes(field)) item[field] = Number(input.value);
        else if (field.endsWith("Id") || field === "goalPenaltyDisposition") item[field] = input.value || null;
        else item[field] = input.value;
      });
      if (item.shotsAgainstByPeriod) {
        row.querySelectorAll("[data-shot-field]").forEach((input) => {
          item.shotsAgainstByPeriod[input.dataset.shotField] = Number(input.value);
        });
      }
    });
  }

  function syncDraftFromDom() {
    if (!draft || !document.getElementById("statCorrectionBody")) return;
    syncRows("[data-goal-index]", draft.goals);
    syncRows("[data-penalty-index]", draft.penalties);
    syncRows("[data-goalie-index]", draft.goalies);
    for (const side of ["home", "away"]) {
      for (const period of ["p1", "p2", "p3", "ot"]) {
        const input = document.getElementById(`stat-${side}-${period}`);
        if (input) draft[`${side}Shots`][period] = Number(input.value);
      }
    }
    const reason = document.getElementById("statCorrectionReason");
    if (reason) draft.correctionReason = reason.value;
  }

  function markUnsaved() {
    hasUnsavedChanges = true;
    updateActionState();
  }

  function updateActionState() {
    const button = document.getElementById("statCorrectionSendUpdate");
    if (!button) return;
    const hasSavedCorrection = Boolean(editor?.corrections?.length);
    button.disabled = hasUnsavedChanges || !hasSavedCorrection;
    button.title = hasUnsavedChanges
      ? "Save your changes before sending an update."
      : hasSavedCorrection
        ? ""
        : "Save a correction before sending an update.";
  }

  function handleClick(event) {
    const button = event.target.closest("button");
    if (!button) return;
    syncDraftFromDom();
    if (button.id === "statAddGoal") {
      markUnsaved();
      const teamId = editor.homeTeamId;
      const scorer = editor.players.find((player) => player.teamId === teamId);
      if (!scorer) return showStatus("The selected team has no available roster players.", true);
      draft.goals.push({ eventId: null, teamId, scorerId: scorer.playerId, assist1Id: null, assist2Id: null, period: 1, timeInPeriod: "00:00", strength: "EV" });
      render();
    } else if (button.classList.contains("stat-remove-goal")) {
      markUnsaved();
      draft.goals.splice(Number(button.dataset.index), 1);
      render();
    } else if (button.id === "statAddPenalty") {
      markUnsaved();
      const teamId = editor.homeTeamId;
      const player = editor.players.find((item) => item.teamId === teamId);
      if (!player) return showStatus("The selected team has no available roster players.", true);
      draft.penalties.push({
        eventId: null, teamId, playerId: player.playerId, infraction: "", durationMinutes: 2,
        penaltyType: "Minor", period: 1, timeInPeriod: "00:00", notes: null,
        suspensionBehavior: null, requiresRefereeNotes: false, reviewRequired: false,
        goalPenaltyDisposition: null, relatedGoalClientEventId: null,
      });
      render();
    } else if (button.classList.contains("stat-remove-penalty")) {
      markUnsaved();
      draft.penalties.splice(Number(button.dataset.index), 1);
      render();
    } else if (button.id === "statAddGoalie") {
      markUnsaved();
      draft.goalies.push({
        teamId: editor.homeTeamId, teamName: editor.homeTeamName, goalieName: "",
        shotsAgainstByPeriod: { p1: 0, p2: 0, p3: 0, ot: 0 }, timeInNetSeconds: 0,
        goalsAgainstEstimate: 0, savesEstimate: 0, savePctEstimate: 0,
      });
      render();
    } else if (button.classList.contains("stat-remove-goalie")) {
      markUnsaved();
      draft.goalies.splice(Number(button.dataset.index), 1);
      render();
    } else if (button.classList.contains("stat-retry-email")) {
      retryEmail(button.dataset.correctionId, button);
    }
  }

  function parseEmails(text) {
    return String(text || "")
      .split(/[\s,;]+/)
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
      .filter((value, index, list) => list.indexOf(value) === index);
  }

  function buildRecipientList(originalRecipients, enteredRecipients, historyAvailable) {
    const entered = parseEmails(enteredRecipients);
    if (!historyAvailable) return entered;
    return [...new Set([
      ...(originalRecipients || []).map((email) => String(email).trim().toLowerCase()).filter(Boolean),
      ...entered,
    ])];
  }

  function validateDraft(payload, game = editor, requireReason = true) {
    if (requireReason && (payload.reason.trim().length < 10 || payload.reason.trim().length > 500)) {
      return "Correction reason must be between 10 and 500 characters.";
    }
    const timePattern = /^(?:[0-5]?\d):[0-5]\d$/;
    if (payload.goals.some((goal) => goal.period < 1 || goal.period > 4 || !timePattern.test(goal.timeInPeriod))) {
      return "Every goal must have a valid period and MM:SS time.";
    }
    if (payload.penalties.some((penalty) => penalty.period < 1 || penalty.period > 4 || !timePattern.test(penalty.timeInPeriod) || !penalty.infraction.trim())) {
      return "Every penalty must have an infraction, valid period, and MM:SS time.";
    }
    const goalCounts = (teamId) =>
      payload.goals.reduce((counts, goal) => {
        if (goal.teamId === teamId) counts[goal.period - 1]++;
        return counts;
      }, [0, 0, 0, 0]);
    for (const [teamId, shots, label] of [
      [game.homeTeamId, payload.homeShots, game.homeTeamName],
      [game.awayTeamId, payload.awayShots, game.awayTeamName],
    ]) {
      const counts = goalCounts(teamId);
      if ([shots.p1, shots.p2, shots.p3, shots.ot].some((value, index) => value < counts[index])) {
        return `${label} shots cannot be lower than goals in the same period.`;
      }
    }
    return null;
  }

  function buildPayload() {
    const reason = draft.correctionReason || "";
    draft.goalies.forEach((goalie) => {
      goalie.teamName = goalie.teamId === editor.homeTeamId ? editor.homeTeamName : editor.awayTeamName;
      const total = Object.values(goalie.shotsAgainstByPeriod).reduce((sum, value) => sum + Number(value || 0), 0);
      goalie.savesEstimate = Math.max(0, total - Number(goalie.goalsAgainstEstimate || 0));
      goalie.savePctEstimate = total > 0 ? goalie.savesEstimate / total : 0;
    });
    return {
      expectedRevision: editor.revision,
      reason,
      goals: draft.goals,
      penalties: draft.penalties,
      homeShots: draft.homeShots,
      awayShots: draft.awayShots,
      goalies: draft.goalies,
    };
  }

  function openReasonDialog() {
    syncDraftFromDom();
    const error = validateDraft(buildPayload(), editor, false);
    if (error) return showStatus(error, true);
    showStatus("");
    const reason = document.getElementById("statCorrectionReason");
    reason.value = draft.correctionReason || "";
    showReasonStatus("");
    document.getElementById("statCorrectionReasonOverlay").classList.add("active");
    reason.focus();
  }

  function closeReasonDialog() {
    const reason = document.getElementById("statCorrectionReason");
    if (draft && reason) draft.correctionReason = reason.value;
    document.getElementById("statCorrectionReasonOverlay")?.classList.remove("active");
    showReasonStatus("");
  }

  async function saveCorrection() {
    syncDraftFromDom();
    const payload = buildPayload();
    const error = validateDraft(payload);
    if (error) return showReasonStatus(error, true);
    const homeGoals = payload.goals.filter((goal) => goal.teamId === editor.homeTeamId).length;
    const awayGoals = payload.goals.filter((goal) => goal.teamId === editor.awayTeamId).length;
    if (!window.confirm(
      `You are about to modify a finalized game.\n\nFinal score: ${editor.awayTeamName} ${awayGoals} – ${editor.homeTeamName} ${homeGoals}\nNo email will be sent.\n\nContinue?`,
    )) return;

    const saveButton = document.getElementById("statCorrectionReasonSubmit");
    saveButton.disabled = true;
    showReasonStatus("Saving official correction…");
    try {
      const response = await authFetch(`/games/${gameId}/stat-corrections`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await readResponse(response);
      if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
      showMessage("Game statistics corrected. No update has been sent.", "success");
      closeReasonDialog();
      await open(gameId, "Changes saved. No update has been sent.");
    } catch (error) {
      console.error("Failed to correct finalized game stats:", error);
      showReasonStatus(error.message || "Failed to save correction.", true);
    } finally {
      saveButton.disabled = false;
    }

    function latestCorrection() {
      return (editor?.corrections || []).reduce(
        (latest, correction) => (!latest || correction.revision > latest.revision ? correction : latest),
        null,
      );
    }

    function openSendDialog() {
      if (hasUnsavedChanges) {
        showStatus("Save your changes before sending an update.", true);
        return;
      }
      const correction = latestCorrection();
      if (!correction) {
        showStatus("Save a correction before sending an update.", true);
        return;
      }
      const body = document.getElementById("statCorrectionSendBody");
      body.innerHTML = editor.recipientHistoryAvailable
        ? `
            <p>Verify the recipients for correction #${correction.revision}.</p>
            <div class="stat-recipient-list">${editor.recipients.map((email) => `<span>${escapeHtml(email)}</span>`).join("")}</div>
            <label>Additional recipients (optional)
              <textarea id="statSendAdditionalRecipients" class="nf-input" rows="3" placeholder="One email per line or separated by commas"></textarea>
            </label>`
        : `
            <div class="stat-recipient-warning">Original recipient history is unavailable. Confirm the recovered addresses or enter the intended recipients.</div>
            <label>Recipients
              <textarea id="statSendRecoveredRecipients" class="nf-input" rows="4">${escapeHtml(editor.recipients.join("\n"))}</textarea>
            </label>`;
      showSendStatus("");
      document.getElementById("statCorrectionSendOverlay").classList.add("active");
      (document.getElementById("statSendAdditionalRecipients") ||
        document.getElementById("statSendRecoveredRecipients"))?.focus();
    }

    function closeSendDialog() {
      document.getElementById("statCorrectionSendOverlay")?.classList.remove("active");
      showSendStatus("");
    }

    async function sendUpdate() {
      const correction = latestCorrection();
      if (!correction) return showSendStatus("No saved correction is available.", true);
      const recipientText =
        (document.getElementById("statSendAdditionalRecipients") ||
          document.getElementById("statSendRecoveredRecipients"))?.value;
      const recipients = buildRecipientList(
        editor.recipients,
        recipientText,
        editor.recipientHistoryAvailable,
      );
      if (!recipients.length) return showSendStatus("At least one scoresheet recipient is required.", true);

      const sendButton = document.getElementById("statCorrectionSendSubmit");
      sendButton.disabled = true;
      showSendStatus("Sending updated scoresheet…");
      try {
        const response = await authFetch(`/games/${gameId}/stat-corrections/${correction.correctionId}/email`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ recipients }),
        });
        const result = await readResponse(response);
        if (!response.ok || !result.emailSent) {
          throw new Error(result.emailError || result.error || `HTTP ${response.status}`);
        }
        closeSendDialog();
        showMessage("Updated scoresheet sent", "success");
        await open(gameId, "Updated scoresheet sent.");
      } catch (error) {
        console.error("Failed to send corrected scoresheet:", error);
        showSendStatus(error.message || "Failed to send updated scoresheet.", true);
      } finally {
        sendButton.disabled = false;
      }
    }
  }

  async function retryEmail(correctionId, button) {
    button.disabled = true;
    showStatus("Retrying corrected scoresheet email…");
    try {
      const response = await authFetch(`/games/${gameId}/stat-corrections/${correctionId}/retry-email`, { method: "POST" });
      const result = await readResponse(response);
      if (!response.ok || !result.emailSent) throw new Error(result.emailError || result.error || `HTTP ${response.status}`);
      showMessage("Corrected scoresheet email sent", "success");
      await open(gameId);
    } catch (error) {
      showStatus(error.message || "Failed to send corrected scoresheet.", true);
    } finally {
      button.disabled = false;
    }
  }

  async function readResponse(response) {
    const text = await response.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      return { error: text };
    }
  }

  function showStatus(message, isError = false) {
    const status = document.getElementById("statCorrectionStatus");
    if (!status) return;
    status.textContent = message || "";
    status.classList.toggle("error", isError);
  }

  function showReasonStatus(message, isError = false) {
    const status = document.getElementById("statCorrectionReasonStatus");
    if (!status) return;
    status.textContent = message || "";
    status.classList.toggle("error", isError);
  }

  function showSendStatus(message, isError = false) {
    const status = document.getElementById("statCorrectionSendStatus");
    if (!status) return;
    status.textContent = message || "";
    status.classList.toggle("error", isError);
  }

  async function open(id, statusMessage = "") {
    if (!Auth.hasRole(window.ROLES.SuperAdmin)) {
      showMessage("Only SuperAdmin can correct finalized game statistics.", "error");
      return;
    }
    ensureModal();
    gameId = id;
    document.getElementById("statCorrectionOverlay").classList.add("active");
    document.body.classList.add("modal-open");
    document.getElementById("statCorrectionBody").innerHTML = '<div class="stat-correction-loading">Loading finalized game statistics…</div>';
    showStatus("");
    try {
      const response = await authFetch(`/games/${id}/stat-correction`);
      const data = await readResponse(response);
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      editor = data;
      draft = structuredClone(data);
      draft.correctionReason = "";
      hasUnsavedChanges = false;
      render();
      showStatus(statusMessage);
    } catch (error) {
      console.error("Failed to load finalized game stats:", error);
      document.getElementById("statCorrectionBody").innerHTML =
        `<div class="stat-correction-warning">${escapeHtml(error.message || "Failed to load finalized game statistics.")}</div>`;
      showStatus("Unable to load correction editor.", true);
    }
  }

  function close() {
    closeReasonDialog();
    closeSendDialog();
    document.getElementById("statCorrectionOverlay")?.classList.remove("active");
    document.body.classList.remove("modal-open");
    editor = null;
    draft = null;
    gameId = null;
    hasUnsavedChanges = false;
  }

  window.StatCorrectionsUi = {
    open,
    close,
    _test: { parseEmails, buildRecipientList, validateDraft },
  };
})();

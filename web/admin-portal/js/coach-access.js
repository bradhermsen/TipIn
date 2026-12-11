// =========================================================
// COACH ACCESS MODAL (team cards on the Teams page)
// =========================================================

const CoachAccessUi = {
  teamId: null,

  canManage() {
    const role = (localStorage.getItem("nf_role") || "").toLowerCase();
    return role === "superadmin" || role === "orgadmin";
  },

  canUnlock() {
    const role = (localStorage.getItem("nf_role") || "").toLowerCase();
    return role === "superadmin" || role === "orgadmin" || role === "orgowner";
  },

  async openLineups(game, teams) {
    this.ensureLineupModal();
    const nameOf = (id) => teams.find((t) => t.teamId === id)?.name || "Team";
    this.lineupGame = {
      gameId: game.gameId,
      sides: [
        { teamId: game.homeTeamId, name: nameOf(game.homeTeamId) },
        { teamId: game.awayTeamId, name: nameOf(game.awayTeamId) },
      ],
    };
    const overlay = document.getElementById("lineupOverlay");
    overlay.classList.remove("hidden");
    overlay.classList.add("active");
    await this.refreshLineups();
  },

  ensureLineupModal() {
    if (document.getElementById("lineupOverlay")) return;
    const overlay = document.createElement("div");
    overlay.id = "lineupOverlay";
    overlay.className = "nf-modal-overlay hidden";
    overlay.innerHTML = `
      <div class="nf-modal">
        <div class="nf-modal-header"><h2>Game Lineups</h2></div>
        <div class="nf-modal-body full">
          <div id="lineupBody"></div>
          <p id="lineupMessage" style="margin-top:8px"></p>
        </div>
        <div class="nf-modal-footer">
          <button id="lineupClose" class="nf-btn nf-btn-secondary">Close</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    document.getElementById("lineupClose").onclick = () => {
      overlay.classList.remove("active");
      overlay.classList.add("hidden");
    };
  },

  setLineupMessage(text, isError = false) {
    const el = document.getElementById("lineupMessage");
    el.textContent = text;
    el.style.color = isError ? "#b00020" : "inherit";
  },

  toUtcDate(value) {
    if (!value) return null;
    const hasTimeZone = /(?:z|[+-]\d{2}:\d{2})$/i.test(value);
    return new Date(hasTimeZone ? value : `${value}Z`);
  },

  async refreshLineups() {
    const body = document.getElementById("lineupBody");
    body.textContent = "Loading…";
    const { gameId, sides } = this.lineupGame;
    const rows = [];
    for (const side of sides) {
      let detail;
      try {
        const lineup = await CoachAccessApi.getLineup(gameId, side.teamId);
        if (lineup.locked) {
          const signedAt = this.toUtcDate(lineup.signedAtUtc);
          const when = signedAt ? signedAt.toLocaleString() : "";
          detail = `Signed by ${this.escape(lineup.signedBy)} ${this.escape(when)}${lineup.signedVerified ? "" : " (tablet, unverified)"}
            <button class="nf-btn nf-btn-primary" data-manage-roster="${side.teamId}" style="margin-left:8px">Manage Game Roster</button>
            <button class="nf-btn nf-btn-danger" data-unlock="${side.teamId}" style="margin-left:8px">Unlock</button>`;
        } else if (lineup.version > 0) {
          detail = `Saved, not signed (${lineup.starterIds.length} starters)
            <button class="nf-btn nf-btn-primary" data-manage-roster="${side.teamId}" style="margin-left:8px">Manage Game Roster</button>`;
        } else {
          detail = "No lineup yet";
        }
        if (lineup.lastAmendedAtUtc) {
          const amendedAt = this.toUtcDate(lineup.lastAmendedAtUtc);
          detail += `<div style="margin-top:4px">Administrator amended ${this.escape(amendedAt ? amendedAt.toLocaleString() : "")}: ${this.escape(lineup.lastAmendmentReason || "")}</div>`;
        }
      } catch (err) {
        detail = this.escape(err.message);
      }
      rows.push(`<div style="padding:6px 0"><strong>${this.escape(side.name)}</strong><br>${detail}</div>`);
    }
    body.innerHTML = rows.join("");
    body.querySelectorAll("[data-unlock]").forEach((btn) => {
      btn.onclick = () => this.unlock(btn.dataset.unlock);
    });
    body.querySelectorAll("[data-manage-roster]").forEach((btn) => {
      btn.onclick = () => this.openGameRoster(btn.dataset.manageRoster);
    });
  },

  async openGameRoster(teamId) {
    const body = document.getElementById("lineupBody");
    const message = document.getElementById("lineupMessage");
    body.textContent = "Loading game roster…";
    message.textContent = "";
    try {
      const roster = await CoachAccessApi.getGameRoster(this.lineupGame.gameId, teamId);
      this.renderGameRoster(roster);
    } catch (err) {
      body.innerHTML = `<button type="button" class="nf-btn nf-btn-secondary" id="lineupBack">Back to Lineups</button>
        <p style="color:#b00020">${this.escape(err.message)}</p>`;
      document.getElementById("lineupBack").onclick = () => this.refreshLineups();
    }
  },

  renderGameRoster(roster) {
    const body = document.getElementById("lineupBody");
    const available = roster.players.filter((player) => !player.isParticipant);
    const active = roster.players.filter((player) => player.isParticipant);
    const playerRow = (player, selectable) => `<label style="display:grid;grid-template-columns:28px 55px 1fr;gap:8px;align-items:center;padding:7px 0;border-bottom:1px solid #ddd">
      <span>${selectable ? `<input type="checkbox" data-add-player="${this.escape(player.playerId)}">` : "✓"}</span>
      <span>#${this.escape(player.jerseyNumber ?? "–")}</span>
      <span>${this.escape(player.fullName)}${player.position ? ` (${this.escape(player.position)})` : ""}</span>
    </label>`;
    const amendedAt = roster.lastAmendedAtUtc ? this.toUtcDate(roster.lastAmendedAtUtc) : null;

    body.innerHTML = `
      <button type="button" class="nf-btn nf-btn-secondary" id="lineupBack">Back to Lineups</button>
      <h3 style="margin:14px 0 4px">${this.escape(roster.teamDisplayName)}</h3>
      <p>${roster.locked ? `Signed and locked by ${this.escape(roster.signedBy || "coach")}. Added players will not remove the lock.` : "Saved lineup is currently unlocked."}</p>
      ${amendedAt ? `<p><strong>Last administrator amendment:</strong> ${this.escape(amendedAt.toLocaleString())}<br>${this.escape(roster.lastAmendmentReason || "")}</p>` : ""}
      <h4>Players available to add</h4>
      <div id="availableGamePlayers">${available.length ? available.map((player) => playerRow(player, true)).join("") : "<p>All team-roster players are already active for this game.</p>"}</div>
      ${available.length ? `<label for="gameRosterReason" style="display:block;margin-top:12px"><strong>Reason for amendment</strong></label>
        <textarea id="gameRosterReason" class="nf-input" rows="3" maxlength="500" placeholder="Required; recorded in the audit history" style="width:100%"></textarea>
        <button type="button" class="nf-btn nf-btn-primary" id="addGamePlayers" style="margin-top:10px">Add Selected Players</button>` : ""}
      <h4 style="margin-top:18px">Active game players (${active.length})</h4>
      <div>${active.map((player) => playerRow(player, false)).join("") || "<p>No active game players.</p>"}</div>`;

    document.getElementById("lineupBack").onclick = () => this.refreshLineups();
    const addButton = document.getElementById("addGamePlayers");
    if (addButton) {
      addButton.onclick = () => this.addSelectedGamePlayers(roster.teamId, roster.version);
    }
  },

  async addSelectedGamePlayers(teamId, expectedVersion) {
    const playerIds = [...document.querySelectorAll("[data-add-player]:checked")]
      .map((input) => input.dataset.addPlayer);
    const reason = document.getElementById("gameRosterReason").value.trim();
    if (!playerIds.length) {
      this.setLineupMessage("Select at least one player to add.", true);
      return;
    }
    if (!reason) {
      this.setLineupMessage("A reason is required.", true);
      return;
    }

    const button = document.getElementById("addGamePlayers");
    button.disabled = true;
    this.setLineupMessage("Adding players…");
    try {
      const result = await CoachAccessApi.addGameParticipants(
        this.lineupGame.gameId, teamId, expectedVersion, playerIds, reason,
      );
      this.setLineupMessage(`${result.addedPlayerIds.length} player${result.addedPlayerIds.length === 1 ? "" : "s"} added. The Game Manager will be notified.`);
      await this.openGameRoster(teamId);
    } catch (err) {
      button.disabled = false;
      this.setLineupMessage(err.message, true);
    }
  },

  async unlock(teamId) {
    const reason = prompt("Reason for unlocking this lineup (required, recorded in the audit log):");
    if (reason === null) return;
    if (!reason.trim()) {
      this.setLineupMessage("A reason is required.", true);
      return;
    }
    try {
      await CoachAccessApi.unlockLineup(this.lineupGame.gameId, teamId, reason.trim());
      this.setLineupMessage("Lineup unlocked. The coach must sign again.");
      await this.refreshLineups();
    } catch (err) {
      this.setLineupMessage(err.message, true);
    }
  },

  escape(value) {
    const div = document.createElement("div");
    div.textContent = value ?? "";
    return div.innerHTML;
  },

  ensureModal() {
    if (document.getElementById("coachAccessOverlay")) return;
    const overlay = document.createElement("div");
    overlay.id = "coachAccessOverlay";
    overlay.className = "nf-modal-overlay hidden";
    overlay.innerHTML = `
      <div class="nf-modal">
        <div class="nf-modal-header"><h2 id="coachAccessTitle">Coach Access</h2></div>
        <div class="nf-modal-body full">
          <h4>Coaches with access</h4>
          <div id="coachAccessCoaches"></div>
          <h4 style="margin-top:16px">Invite a coach</h4>
          <div style="display:flex;gap:8px">
            <input id="coachAccessEmail" type="email" class="nf-input" placeholder="coach@example.com" style="flex:1" />
            <button id="coachAccessSend" class="nf-btn nf-btn-primary">Send Invite</button>
          </div>
          <p id="coachAccessMessage" style="margin-top:8px"></p>
          <h4 style="margin-top:16px">Invitations</h4>
          <div id="coachAccessInvites"></div>
        </div>
        <div class="nf-modal-footer">
          <button id="coachAccessClose" class="nf-btn nf-btn-secondary">Close</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    document.getElementById("coachAccessClose").onclick = () => this.close();
    document.getElementById("coachAccessSend").onclick = () => this.sendInvite();
  },

  async open(teamId, teamName) {
    this.ensureModal();
    this.teamId = teamId;
    document.getElementById("coachAccessTitle").textContent = `Coach Access – ${teamName || "Team"}`;
    document.getElementById("coachAccessEmail").value = "";
    this.setMessage("");
    const overlay = document.getElementById("coachAccessOverlay");
    overlay.classList.remove("hidden");
    overlay.classList.add("active");
    await this.refresh();
  },

  close() {
    const overlay = document.getElementById("coachAccessOverlay");
    overlay.classList.remove("active");
    overlay.classList.add("hidden");
  },

  setMessage(text, isError = false) {
    const el = document.getElementById("coachAccessMessage");
    el.textContent = text;
    el.style.color = isError ? "#b00020" : "inherit";
  },

  async refresh() {
    const teamId = this.teamId;
    const coachesEl = document.getElementById("coachAccessCoaches");
    const invitesEl = document.getElementById("coachAccessInvites");
    coachesEl.textContent = "Loading…";
    invitesEl.textContent = "Loading…";

    try {
      const coaches = await CoachTeamsApi.getCoachesForTeam(teamId);
      coachesEl.innerHTML = coaches.length
        ? coaches
            .map(
              (c) => `<div style="display:flex;justify-content:space-between;padding:4px 0">
                <span>${this.escape(`${c.firstName ?? ""} ${c.lastName ?? ""}`.trim())} &lt;${this.escape(c.email)}&gt;</span>
                <button class="nf-btn nf-btn-danger" data-remove="${c.userId}">Remove</button>
              </div>`,
            )
            .join("")
        : "<em>No coaches yet.</em>";
      coachesEl.querySelectorAll("[data-remove]").forEach((btn) => {
        btn.onclick = () => this.removeCoach(btn.dataset.remove);
      });
    } catch (err) {
      coachesEl.textContent = err.message;
    }

    try {
      const invites = await CoachAccessApi.listInvites(teamId);
      invitesEl.innerHTML = invites.length
        ? invites
            .map((i) => {
              const status = i.status === "Pending" && i.isExpired ? "Expired" : i.status;
              const revoke =
                i.status === "Pending" && !i.isExpired
                  ? `<button class="nf-btn nf-btn-secondary" data-revoke="${i.invitationId}">Revoke</button>`
                  : "";
              return `<div style="display:flex;justify-content:space-between;padding:4px 0">
                <span>${this.escape(i.email)} – ${this.escape(status)}</span>${revoke}
              </div>`;
            })
            .join("")
        : "<em>No invitations.</em>";
      invitesEl.querySelectorAll("[data-revoke]").forEach((btn) => {
        btn.onclick = () => this.revoke(btn.dataset.revoke);
      });
    } catch (err) {
      invitesEl.textContent = err.message;
    }
  },

  async sendInvite() {
    const input = document.getElementById("coachAccessEmail");
    const email = input.value.trim();
    if (!email) {
      this.setMessage("Enter an email address.", true);
      return;
    }
    const button = document.getElementById("coachAccessSend");
    button.disabled = true;
    try {
      const result = await CoachAccessApi.invite(this.teamId, email);
      input.value = "";
      this.setMessage(
        result.emailSent
          ? `Invitation emailed to ${result.email}.`
          : `Email is not enabled. Share this link with ${result.email}: ${result.link}`,
      );
      await this.refresh();
    } catch (err) {
      this.setMessage(err.message, true);
    } finally {
      button.disabled = false;
    }
  },

  async revoke(invitationId) {
    try {
      await CoachAccessApi.revoke(invitationId);
      await this.refresh();
    } catch (err) {
      this.setMessage(err.message, true);
    }
  },

  async removeCoach(userId) {
    if (!confirm("Remove this coach's access to the team?")) return;
    try {
      await CoachAccessApi.removeCoach(userId, this.teamId);
      await this.refresh();
    } catch (err) {
      this.setMessage(err.message, true);
    }
  },
};

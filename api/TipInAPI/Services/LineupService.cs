using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Dapper;
using TipInAPI.Infrastructure.Database;

namespace TipInAPI.Services
{
    public sealed class LineupState
    {
        public Guid GameId { get; set; }
        public Guid TeamId { get; set; }
        public string TeamDisplayName { get; set; } = "";
        public string? LevelName { get; set; }
        public bool IsVarsity { get; set; }
        public int Version { get; set; }
        public List<Guid> ParticipantIds { get; set; } = new();
        public List<Guid> StarterIds { get; set; } = new();
        public bool Locked { get; set; }
        public string? SignedBy { get; set; }
        public DateTime? SignedAtUtc { get; set; }
        public bool? SignedVerified { get; set; }
        public DateTime? LastAmendedAtUtc { get; set; }
        public string? LastAmendmentReason { get; set; }
    }

    /// <summary>Payload for adding existing team-roster players to a game lineup.</summary>
    public sealed record AddGameParticipantsRequest
    {
        public int ExpectedVersion { get; init; }
        public List<Guid>? PlayerIds { get; init; }
        public string? Reason { get; init; }
    }

    /// <summary>Represents one team-roster player and their game participation status.</summary>
    public sealed record AdminGameRosterPlayer(
        Guid PlayerId,
        string FullName,
        int? JerseyNumber,
        string? Position,
        bool IsGoalie,
        bool IsParticipant);

    /// <summary>Represents the administrator view of a team's game roster.</summary>
    public sealed record AdminGameRosterState(
        Guid GameId,
        Guid TeamId,
        string TeamDisplayName,
        int Version,
        bool Locked,
        string? SignedBy,
        DateTime? SignedAtUtc,
        DateTime? LastAmendedAtUtc,
        string? LastAmendmentReason,
        IReadOnlyList<AdminGameRosterPlayer> Players);

    public sealed class SaveLineupRequest
    {
        // Version the caller last saw; 0 when no lineup exists yet
        public int ExpectedVersion { get; set; }
        public List<Guid>? ParticipantIds { get; set; }
        public List<Guid>? StarterIds { get; set; }
    }

    public sealed class SignLineupRequest
    {
        public int ExpectedVersion { get; set; }
        public string? SignerName { get; set; }
        public string? Device { get; set; }
    }

    public sealed class LineupActor
    {
        public Guid? UserId { get; set; }
        public string Label { get; set; } = "tablet";
        public bool Verified { get; set; }
    }

    public interface ILineupService
    {
        Task<CoachGameManagerAccessResponse> GetGameManagerAccessAsync(Guid gameId, Guid teamId, Guid actorId, CancellationToken cancellationToken = default);
        Task<CoachRosterResult> GetAsync(Guid gameId, Guid teamId);
        Task<CoachRosterResult> SaveAsync(Guid gameId, Guid teamId, LineupActor actor, SaveLineupRequest request);
        Task<CoachRosterResult> SignAsync(Guid gameId, Guid teamId, LineupActor actor, SignLineupRequest request);
        Task<CoachRosterResult> UnlockAsync(Guid gameId, Guid teamId, Guid actorUserId, string? reason);
        Task<CoachRosterResult> GetAdminGameRosterAsync(Guid gameId, Guid teamId);
        Task<CoachRosterResult> AddParticipantsAsync(Guid gameId, Guid teamId, Guid actorUserId, AddGameParticipantsRequest request);
        // Starters for each locked team in the game, keyed by team id
        Task<Dictionary<Guid, List<Guid>>> GetLockedStartersAsync(Guid gameId);
        Task<(Guid HomeTeamId, Guid AwayTeamId)?> GetGameTeamsAsync(Guid gameId);
        Task<IEnumerable<CoachGameItem>> ListGamesForTeamAsync(Guid teamId);
        Task<bool> IsTipInManagedGameAsync(Guid gameId);
    }

    /// <summary>Private access code available only to the assigned home head coach of a managed game.</summary>
    public sealed record CoachGameManagerAccessResponse(string? Code);

    public class CoachGameItem
    {
        public Guid GameId { get; set; }
        public DateTime GameDateTime { get; set; }
        public string? Status { get; set; }
        public bool IsHome { get; set; }
        public string? OpponentName { get; set; }
        public string? OpponentLevelName { get; set; }
        public string? OpponentTeamType { get; set; }
        public string OpponentDisplayName => Infrastructure.TeamNameFormatter.Format(OpponentName, OpponentLevelName, OpponentTeamType);
        public bool IsTipInManaged { get; set; }
        public bool Locked { get; set; }
        // The coach site applies its browser-local date cutoff to eligible games.
        public bool NeedsLineup => IsTipInManaged && !Locked
            && !new[] { "final", "completed", "closed", "cancelled", "canceled", "postponed" }
                .Contains((Status ?? "").Trim().ToLowerInvariant());
    }

    public class LineupService : ILineupService
    {
        private readonly ISqlConnectionFactory _db;

        public LineupService(ISqlConnectionFactory db)
        {
            _db = db;
        }

        public async Task<CoachGameManagerAccessResponse> GetGameManagerAccessAsync(Guid gameId, Guid teamId, Guid actorId,
            CancellationToken cancellationToken = default)
        {
            using var conn = _db.CreateConnection();
            var code = await conn.QuerySingleOrDefaultAsync<string>(new CommandDefinition(@"
                SELECT t.ScorekeeperCode FROM dbo.Games g
                JOIN dbo.Teams t ON t.Id=g.HomeTeamId
                JOIN dbo.Organizations o ON o.OrganizationId=t.OrganizationId
                JOIN dbo.AuthUsers a ON a.Id=@actorId
                WHERE g.GameId=@gameId AND t.Id=@teamId AND t.IsActive=1 AND o.OrganizationType='Managed'
                    AND ISNULL(t.IsExternal,0)=0
                    AND a.IsActive=1 AND LOWER(LTRIM(RTRIM(a.Email)))=LOWER(LTRIM(RTRIM(t.HeadCoachEmail)))
                    AND (a.Role='SuperAdmin'
                        OR (a.Role='OrgAdmin' AND EXISTS (SELECT 1 FROM dbo.Users u
                            WHERE u.Id=a.Id AND u.OrganizationId=t.OrganizationId))
                        OR (a.Role IN ('Coach','TeamManager') AND EXISTS
                            (SELECT 1 FROM dbo.CoachTeams ct WHERE ct.TeamId=t.Id AND ct.UserId=a.Id)));",
                new { gameId, teamId, actorId }, cancellationToken: cancellationToken));
            if (string.IsNullOrWhiteSpace(code)) return new(null);
            code = code.Trim().ToUpperInvariant();
            if (!code.StartsWith("GM-", StringComparison.Ordinal)) code = "GM-" + code;
            if (!Regex.IsMatch(code, @"^GM-[A-Z0-9]{6}$"))
                throw new InvalidOperationException("The team's Game Manager code is invalid. Ask an administrator to regenerate it.");
            return new(code);
        }

        private sealed class GameRow
        {
            public Guid HomeTeamId { get; set; }
            public Guid AwayTeamId { get; set; }
            public string? Status { get; set; }
            public string? TeamName { get; set; }
            public string? LevelName { get; set; }
            public string? TeamType { get; set; }
            public bool IsTipInManaged { get; set; }
            public string TeamDisplayName => Infrastructure.TeamNameFormatter.Format(TeamName, LevelName, TeamType);
        }

        private sealed class LineupRow
        {
            public string ParticipantIdsJson { get; set; } = "[]";
            public string StarterIdsJson { get; set; } = "[]";
            public int Version { get; set; }
        }

        private sealed class EventRow
        {
            public string EventType { get; set; } = "";
            public int LineupVersion { get; set; }
            public string? SignerName { get; set; }
            public bool IsVerified { get; set; }
            public DateTime CreatedAtUtc { get; set; }
            public string? Reason { get; set; }
        }

        private sealed class RosterRow
        {
            public Guid PlayerId { get; set; }
            public string FirstName { get; set; } = "";
            public string LastName { get; set; } = "";
            public int? JerseyNumber { get; set; }
            public string? Position { get; set; }
            public bool IsGoalie { get; set; }
        }

        private static bool IsVarsity(string? level) =>
            (level ?? "").Trim().ToLowerInvariant().Contains("varsity");

        private static bool IsGoalie(RosterRow r) =>
            r.IsGoalie || string.Equals(r.Position?.Trim(), "G", StringComparison.OrdinalIgnoreCase)
                       || string.Equals(r.Position?.Trim(), "Goalie", StringComparison.OrdinalIgnoreCase);

        private static List<Guid> ParseIds(string? json)
        {
            if (string.IsNullOrWhiteSpace(json)) return new List<Guid>();
            try { return JsonSerializer.Deserialize<List<Guid>>(json) ?? new List<Guid>(); }
            catch { return new List<Guid>(); }
        }

        private static async Task<GameRow?> LoadGameAsync(IDbConnection conn, IDbTransaction? tx, Guid gameId, Guid teamId)
        {
            return await conn.QueryFirstOrDefaultAsync<GameRow>(@"
                SELECT g.HomeTeamId, g.AwayTeamId, g.Status, t.Name AS TeamName, l.Name AS LevelName, t.TeamType,
                    CAST(CASE WHEN homeOrg.OrganizationType='Managed' AND ISNULL(homeTeam.IsExternal,0)=0 THEN 1 ELSE 0 END AS bit) AS IsTipInManaged
                FROM dbo.Games g
                INNER JOIN dbo.Teams t ON t.Id = @TeamId
                INNER JOIN dbo.Teams homeTeam ON homeTeam.Id=g.HomeTeamId
                INNER JOIN dbo.Organizations homeOrg ON homeOrg.OrganizationId=homeTeam.OrganizationId
                LEFT JOIN dbo.Levels l ON l.Id = t.LevelId
                WHERE g.GameId = @GameId AND @TeamId IN (g.HomeTeamId, g.AwayTeamId);",
                new { GameId = gameId, TeamId = teamId }, tx);
        }

        private static async Task<EventRow?> LatestLockEventAsync(IDbConnection conn, IDbTransaction? tx, Guid gameId, Guid teamId)
        {
            return await conn.QueryFirstOrDefaultAsync<EventRow>(@"
                SELECT TOP 1 EventType, LineupVersion, SignerName, IsVerified, CreatedAtUtc, Reason
                FROM dbo.GameLineupEvents
                WHERE GameId = @GameId AND TeamId = @TeamId
                  AND EventType IN ('Sign', 'Unlock')
                ORDER BY CreatedAtUtc DESC, EventId DESC;",
                new { GameId = gameId, TeamId = teamId }, tx);
        }

        private static async Task<EventRow?> LatestAmendmentAsync(IDbConnection conn, IDbTransaction? tx, Guid gameId, Guid teamId)
        {
            return await conn.QueryFirstOrDefaultAsync<EventRow>(@"
                SELECT TOP 1 EventType, LineupVersion, SignerName, IsVerified, CreatedAtUtc, Reason
                FROM dbo.GameLineupEvents
                WHERE GameId = @GameId AND TeamId = @TeamId
                  AND EventType = 'AdminAdd'
                ORDER BY CreatedAtUtc DESC, EventId DESC;",
                new { GameId = gameId, TeamId = teamId }, tx);
        }

        private static async Task<List<RosterRow>> LoadRosterAsync(IDbConnection conn, IDbTransaction? tx, Guid teamId)
        {
            var rows = await conn.QueryAsync<RosterRow>(@"
                SELECT p.PlayerId, p.FirstName, p.LastName, re.JerseyNumber, re.Position, ISNULL(re.IsGoalie, 0) AS IsGoalie
                FROM dbo.RosterEntries re
                INNER JOIN dbo.Players p ON p.PlayerId = re.PlayerId
                WHERE re.TeamId = @TeamId AND re.RemovedAtUtc IS NULL;",
                new { TeamId = teamId }, tx);
            return rows.ToList();
        }

        private static string? Validate(string? levelName, List<Guid> participants, List<Guid> starters, List<RosterRow> roster)
        {
            if (participants.Count != participants.Distinct().Count()) return "Participants contain duplicates.";
            if (starters.Count != starters.Distinct().Count()) return "Starters contain duplicates.";

            var rosterIds = roster.Select(r => r.PlayerId).ToHashSet();
            if (participants.Any(p => !rosterIds.Contains(p))) return "Every participant must be on the team's active roster.";
            if (starters.Any(s => !participants.Contains(s))) return "Every starter must be a participant.";

            var starterRows = starters.Select(s => roster.First(r => r.PlayerId == s)).ToList();
            if (IsVarsity(levelName)
                && (starterRows.Count != 6 || starterRows.Count(IsGoalie) != 1))
                return "Varsity lineups need exactly 5 skaters and 1 goalie.";
            if (starters.Count == 0) return "Select at least one starter.";
            if (!starterRows.Any(IsGoalie)) return "Goalie selection required. Select a goalie as a starter.";
            return null;
        }

        private static LineupState BuildState(
            Guid gameId,
            Guid teamId,
            GameRow game,
            LineupRow? row,
            EventRow? lockEvent,
            EventRow? amendment = null)
        {
            var state = new LineupState
            {
                GameId = gameId, TeamId = teamId, TeamDisplayName = game.TeamDisplayName,
                LevelName = game.LevelName, IsVarsity = IsVarsity(game.LevelName),
                Version = row?.Version ?? 0,
                ParticipantIds = ParseIds(row?.ParticipantIdsJson),
                StarterIds = ParseIds(row?.StarterIdsJson),
                LastAmendedAtUtc = amendment?.CreatedAtUtc,
                LastAmendmentReason = amendment?.Reason,
            };
            if (lockEvent != null && lockEvent.EventType == "Sign")
            {
                state.Locked = true;
                state.SignedBy = lockEvent.SignerName;
                state.SignedAtUtc = lockEvent.CreatedAtUtc;
                state.SignedVerified = lockEvent.IsVerified;
            }
            return state;
        }

        public async Task<CoachRosterResult> GetAsync(Guid gameId, Guid teamId)
        {
            using var conn = _db.CreateConnection();
            var game = await LoadGameAsync(conn, null, gameId, teamId);
            if (game == null) return CoachRosterResult.NotFound("Game or team not found.");
            if (!game.IsTipInManaged) return CoachRosterResult.Forbidden("Lineups are only available for TipIn-managed games.");

            var row = await conn.QueryFirstOrDefaultAsync<LineupRow>(
                "SELECT ParticipantIdsJson, StarterIdsJson, Version FROM dbo.GameLineups WHERE GameId = @GameId AND TeamId = @TeamId;",
                new { GameId = gameId, TeamId = teamId });
            var lockEvent = await LatestLockEventAsync(conn, null, gameId, teamId);
            var amendment = await LatestAmendmentAsync(conn, null, gameId, teamId);
            return CoachRosterResult.Ok(BuildState(gameId, teamId, game, row, lockEvent, amendment));
        }

        public async Task<CoachRosterResult> SaveAsync(Guid gameId, Guid teamId, LineupActor actor, SaveLineupRequest request)
        {
            var participants = request.ParticipantIds ?? new List<Guid>();
            var starters = request.StarterIds ?? new List<Guid>();

            using var conn = _db.CreateConnection();
            using var tx = conn.BeginTransaction(IsolationLevel.Serializable);

            var game = await LoadGameAsync(conn, tx, gameId, teamId);
            if (game == null) return CoachRosterResult.NotFound("Game or team not found.");
            if (!game.IsTipInManaged) return CoachRosterResult.Forbidden("Lineups are only available for TipIn-managed games.");

            var error = Validate(game.LevelName, participants, starters, await LoadRosterAsync(conn, tx, teamId));
            if (error != null) return CoachRosterResult.Invalid(error);

            var current = await conn.QueryFirstOrDefaultAsync<LineupRow>(
                "SELECT ParticipantIdsJson, StarterIdsJson, Version FROM dbo.GameLineups WITH (UPDLOCK, HOLDLOCK) WHERE GameId = @GameId AND TeamId = @TeamId;",
                new { GameId = gameId, TeamId = teamId }, tx);
            var last = await LatestLockEventAsync(conn, tx, gameId, teamId);

            if (last?.EventType == "Sign")
                return CoachRosterResult.Warning("The lineup is signed and locked.", new { code = "LINEUP_LOCKED" });

            var currentVersion = current?.Version ?? 0;
            if (request.ExpectedVersion != currentVersion)
                return CoachRosterResult.Warning("The lineup was changed by someone else.",
                    new { code = "STALE_VERSION", currentVersion, current = BuildState(gameId, teamId, game, current, last) });

            var newVersion = currentVersion + 1;
            var args = new
            {
                GameId = gameId,
                TeamId = teamId,
                Participants = JsonSerializer.Serialize(participants),
                Starters = JsonSerializer.Serialize(starters),
                Version = newVersion,
                UserId = actor.UserId,
                By = actor.Label,
            };

            if (current == null)
            {
                await conn.ExecuteAsync(@"
                    INSERT INTO dbo.GameLineups (GameId, TeamId, ParticipantIdsJson, StarterIdsJson, Version, UpdatedByUserId, UpdatedBy)
                    VALUES (@GameId, @TeamId, @Participants, @Starters, @Version, @UserId, @By);", args, tx);
            }
            else
            {
                await conn.ExecuteAsync(@"
                    UPDATE dbo.GameLineups
                    SET ParticipantIdsJson = @Participants, StarterIdsJson = @Starters, Version = @Version,
                        UpdatedAtUtc = SYSUTCDATETIME(), UpdatedByUserId = @UserId, UpdatedBy = @By
                    WHERE GameId = @GameId AND TeamId = @TeamId;", args, tx);
            }

            await CopyToLiveStatusAsync(conn, tx, gameId, game, teamId, starters);
            tx.Commit();

            return CoachRosterResult.Ok(new LineupState
            {
                GameId = gameId, TeamId = teamId, TeamDisplayName = game.TeamDisplayName,
                LevelName = game.LevelName, IsVarsity = IsVarsity(game.LevelName),
                Version = newVersion, ParticipantIds = participants, StarterIds = starters,
            });
        }

        // GameLiveStatus.*StartersJson stays the copy the public view and tablet read
        private static async Task CopyToLiveStatusAsync(IDbConnection conn, IDbTransaction tx, Guid gameId, GameRow game, Guid teamId, List<Guid> starters)
        {
            var isHome = teamId == game.HomeTeamId;
            var json = JsonSerializer.Serialize(starters);
            var column = isHome ? "HomeStartersJson" : "AwayStartersJson";
            await conn.ExecuteAsync($@"
                IF OBJECT_ID('dbo.GameLiveStatus', 'U') IS NOT NULL
                MERGE dbo.GameLiveStatus AS target
                USING (SELECT @GameId AS GameId) AS source ON target.GameId = source.GameId
                WHEN MATCHED THEN UPDATE SET {column} = @Json, UpdatedAt = SYSUTCDATETIME()
                WHEN NOT MATCHED THEN INSERT (GameId, {column}) VALUES (@GameId, @Json);",
                new { GameId = gameId, Json = json }, tx);
        }

        public async Task<CoachRosterResult> SignAsync(Guid gameId, Guid teamId, LineupActor actor, SignLineupRequest request)
        {
            var signer = request.SignerName?.Trim();
            if (string.IsNullOrWhiteSpace(signer)) return CoachRosterResult.Invalid("Signer name is required.");
            if (signer.Length > 200) return CoachRosterResult.Invalid("Signer name is too long.");

            using var conn = _db.CreateConnection();
            using var tx = conn.BeginTransaction(IsolationLevel.Serializable);

            var game = await LoadGameAsync(conn, tx, gameId, teamId);
            if (game == null) return CoachRosterResult.NotFound("Game or team not found.");
            if (!game.IsTipInManaged) return CoachRosterResult.Forbidden("Lineups are only available for TipIn-managed games.");

            var current = await conn.QueryFirstOrDefaultAsync<LineupRow>(
                "SELECT ParticipantIdsJson, StarterIdsJson, Version FROM dbo.GameLineups WITH (UPDLOCK, HOLDLOCK) WHERE GameId = @GameId AND TeamId = @TeamId;",
                new { GameId = gameId, TeamId = teamId }, tx);
            if (current == null) return CoachRosterResult.Invalid("Save a lineup before signing.");

            var last = await LatestLockEventAsync(conn, tx, gameId, teamId);
            if (last?.EventType == "Sign")
                return CoachRosterResult.Warning("The lineup is already signed.", new { code = "LINEUP_LOCKED" });

            if (request.ExpectedVersion != current.Version)
                return CoachRosterResult.Warning("The lineup changed after you reviewed it.",
                    new { code = "STALE_VERSION", currentVersion = current.Version });

            var participants = ParseIds(current.ParticipantIdsJson);
            var starters = ParseIds(current.StarterIdsJson);
            var roster = await LoadRosterAsync(conn, tx, teamId);
            var error = Validate(game.LevelName, participants, starters, roster);
            if (error != null) return CoachRosterResult.Invalid(error);

            var snapshot = JsonSerializer.Serialize(new
            {
                version = current.Version,
                players = roster.Where(r => participants.Contains(r.PlayerId)).Select(r => new
                {
                    playerId = r.PlayerId, r.FirstName, r.LastName, r.JerseyNumber, r.Position,
                    starter = starters.Contains(r.PlayerId),
                }),
            });

            var eventId = Guid.NewGuid();
            await conn.ExecuteAsync(@"
                INSERT INTO dbo.GameLineupEvents (EventId, GameId, TeamId, EventType, LineupVersion, SignerName, Device, IsVerified, ActorUserId, SnapshotJson)
                VALUES (@EventId, @GameId, @TeamId, 'Sign', @Version, @Signer, @Device, @Verified, @UserId, @Snapshot);",
                new
                {
                    EventId = eventId, GameId = gameId, TeamId = teamId, Version = current.Version, Signer = signer,
                    Device = request.Device?.Trim(), Verified = actor.Verified, UserId = actor.UserId, Snapshot = snapshot,
                }, tx);
            tx.Commit();

            return CoachRosterResult.Ok(new { locked = true, version = current.Version, signedBy = signer });
        }

        public async Task<CoachRosterResult> UnlockAsync(Guid gameId, Guid teamId, Guid actorUserId, string? reason)
        {
            reason = reason?.Trim();
            if (string.IsNullOrWhiteSpace(reason)) return CoachRosterResult.Invalid("A reason is required to unlock a lineup.");
            if (reason.Length > 500) return CoachRosterResult.Invalid("Reason is too long.");

            using var conn = _db.CreateConnection();
            using var tx = conn.BeginTransaction(IsolationLevel.Serializable);

            var game = await LoadGameAsync(conn, tx, gameId, teamId);
            if (game == null) return CoachRosterResult.NotFound("Game or team not found.");
            if (!game.IsTipInManaged) return CoachRosterResult.Forbidden("Lineups are only available for TipIn-managed games.");

            var current = await conn.QueryFirstOrDefaultAsync<LineupRow>(
                "SELECT ParticipantIdsJson, StarterIdsJson, Version FROM dbo.GameLineups WITH (UPDLOCK, HOLDLOCK) WHERE GameId = @GameId AND TeamId = @TeamId;",
                new { GameId = gameId, TeamId = teamId }, tx);
            var last = await LatestLockEventAsync(conn, tx, gameId, teamId);
            if (current == null || last?.EventType != "Sign")
                return CoachRosterResult.Invalid("The lineup is not locked.");

            await conn.ExecuteAsync(@"
                INSERT INTO dbo.GameLineupEvents (EventId, GameId, TeamId, EventType, LineupVersion, ActorUserId, Reason, IsVerified)
                VALUES (@EventId, @GameId, @TeamId, 'Unlock', @Version, @UserId, @Reason, 1);",
                new { EventId = Guid.NewGuid(), GameId = gameId, TeamId = teamId, Version = current.Version, UserId = actorUserId, Reason = reason }, tx);
            tx.Commit();

            return CoachRosterResult.Ok(new { locked = false, version = current.Version });
        }

        public async Task<CoachRosterResult> GetAdminGameRosterAsync(Guid gameId, Guid teamId)
        {
            using var conn = _db.CreateConnection();
            var game = await LoadGameAsync(conn, null, gameId, teamId);
            if (game == null) return CoachRosterResult.NotFound("Game or team not found.");
            if (!game.IsTipInManaged) return CoachRosterResult.Forbidden("Lineups are only available for TipIn-managed games.");

            var current = await conn.QueryFirstOrDefaultAsync<LineupRow>(
                "SELECT ParticipantIdsJson, StarterIdsJson, Version FROM dbo.GameLineups WHERE GameId = @GameId AND TeamId = @TeamId;",
                new { GameId = gameId, TeamId = teamId });
            if (current == null) return CoachRosterResult.Invalid("The team does not have a saved game lineup.");

            var lockEvent = await LatestLockEventAsync(conn, null, gameId, teamId);
            var amendment = await LatestAmendmentAsync(conn, null, gameId, teamId);
            var state = BuildState(gameId, teamId, game, current, lockEvent, amendment);
            var participantIds = state.ParticipantIds.ToHashSet();
            var players = (await LoadRosterAsync(conn, null, teamId))
                .OrderBy(player => player.JerseyNumber ?? int.MaxValue)
                .ThenBy(player => player.LastName)
                .ThenBy(player => player.FirstName)
                .Select(player => new AdminGameRosterPlayer(
                    player.PlayerId,
                    $"{player.FirstName} {player.LastName}".Trim(),
                    player.JerseyNumber,
                    player.Position,
                    player.IsGoalie,
                    participantIds.Contains(player.PlayerId)))
                .ToList();

            return CoachRosterResult.Ok(new AdminGameRosterState(
                gameId,
                teamId,
                game.TeamDisplayName,
                state.Version,
                state.Locked,
                state.SignedBy,
                state.SignedAtUtc,
                state.LastAmendedAtUtc,
                state.LastAmendmentReason,
                players));
        }

        public async Task<CoachRosterResult> AddParticipantsAsync(
            Guid gameId,
            Guid teamId,
            Guid actorUserId,
            AddGameParticipantsRequest request)
        {
            var reason = request.Reason?.Trim();
            if (string.IsNullOrWhiteSpace(reason)) return CoachRosterResult.Invalid("A reason is required.");
            if (reason.Length > 500) return CoachRosterResult.Invalid("Reason is too long.");

            var requestedIds = request.PlayerIds?.Distinct().ToList() ?? new List<Guid>();
            if (requestedIds.Count == 0) return CoachRosterResult.Invalid("Select at least one player to add.");

            using var conn = _db.CreateConnection();
            using var tx = conn.BeginTransaction(IsolationLevel.Serializable);

            var game = await LoadGameAsync(conn, tx, gameId, teamId);
            if (game == null) return CoachRosterResult.NotFound("Game or team not found.");
            if (!game.IsTipInManaged) return CoachRosterResult.Forbidden("Lineups are only available for TipIn-managed games.");
            if (new[] { "final", "completed", "closed", "cancelled", "canceled", "postponed" }
                .Contains((game.Status ?? "").Trim().ToLowerInvariant()))
                return CoachRosterResult.Invalid("Players cannot be added after the game is closed.");

            var current = await conn.QueryFirstOrDefaultAsync<LineupRow>(
                "SELECT ParticipantIdsJson, StarterIdsJson, Version FROM dbo.GameLineups WITH (UPDLOCK, HOLDLOCK) WHERE GameId = @GameId AND TeamId = @TeamId;",
                new { GameId = gameId, TeamId = teamId }, tx);
            if (current == null) return CoachRosterResult.Invalid("The team does not have a saved game lineup.");
            var lockEvent = await LatestLockEventAsync(conn, tx, gameId, teamId);
            if (request.ExpectedVersion != current.Version)
            {
                var amendment = await LatestAmendmentAsync(conn, tx, gameId, teamId);
                return CoachRosterResult.Warning(
                    "The game roster was changed by someone else.",
                    new { code = "STALE_VERSION", currentVersion = current.Version, current = BuildState(gameId, teamId, game, current, lockEvent, amendment) });
            }

            var roster = await LoadRosterAsync(conn, tx, teamId);
            var rosterById = roster.ToDictionary(player => player.PlayerId);
            if (requestedIds.Any(playerId => !rosterById.ContainsKey(playerId)))
                return CoachRosterResult.Invalid("Every added player must be on the team's active roster.");

            var participants = ParseIds(current.ParticipantIdsJson);
            var existing = participants.ToHashSet();
            var addedIds = requestedIds.Where(existing.Add).ToList();
            if (addedIds.Count == 0) return CoachRosterResult.Invalid("The selected players are already active for this game.");
            participants.AddRange(addedIds);

            var newVersion = current.Version + 1;
            await conn.ExecuteAsync(@"
                UPDATE dbo.GameLineups
                SET ParticipantIdsJson = @Participants,
                    Version = @Version,
                    UpdatedAtUtc = SYSUTCDATETIME(),
                    UpdatedByUserId = @UserId,
                    UpdatedBy = 'admin:game-roster'
                WHERE GameId = @GameId AND TeamId = @TeamId;",
                new
                {
                    GameId = gameId,
                    TeamId = teamId,
                    Participants = JsonSerializer.Serialize(participants),
                    Version = newVersion,
                    UserId = actorUserId,
                }, tx);

            var snapshot = JsonSerializer.Serialize(new
            {
                addedPlayerIds = addedIds,
                players = addedIds.Select(playerId =>
                {
                    var player = rosterById[playerId];
                    return new
                    {
                        playerId,
                        player.FirstName,
                        player.LastName,
                        player.JerseyNumber,
                        player.Position,
                    };
                }),
            });
            await conn.ExecuteAsync(@"
                INSERT INTO dbo.GameLineupEvents
                    (EventId, GameId, TeamId, EventType, LineupVersion, ActorUserId, Reason, IsVerified, SnapshotJson)
                VALUES
                    (@EventId, @GameId, @TeamId, 'AdminAdd', @Version, @UserId, @Reason, 1, @Snapshot);",
                new
                {
                    EventId = Guid.NewGuid(),
                    GameId = gameId,
                    TeamId = teamId,
                    Version = newVersion,
                    UserId = actorUserId,
                    Reason = reason,
                    Snapshot = snapshot,
                }, tx);
            tx.Commit();

            return CoachRosterResult.Ok(new
            {
                version = newVersion,
                addedPlayerIds = addedIds,
                locked = lockEvent?.EventType == "Sign",
            });
        }

        public async Task<Dictionary<Guid, List<Guid>>> GetLockedStartersAsync(Guid gameId)
        {
            using var conn = _db.CreateConnection();
            var rows = await conn.QueryAsync<(Guid TeamId, string StarterIdsJson)>(@"
                SELECT l.TeamId, l.StarterIdsJson
                FROM dbo.GameLineups l
                INNER JOIN dbo.Games g ON g.GameId=l.GameId
                INNER JOIN dbo.Teams homeTeam ON homeTeam.Id=g.HomeTeamId
                INNER JOIN dbo.Organizations homeOrg ON homeOrg.OrganizationId=homeTeam.OrganizationId
                CROSS APPLY (
                    SELECT TOP 1 e.EventType
                    FROM dbo.GameLineupEvents e
                    WHERE e.GameId = l.GameId AND e.TeamId = l.TeamId
                      AND e.EventType IN ('Sign', 'Unlock')
                    ORDER BY e.CreatedAtUtc DESC, e.EventId DESC
                ) latest
                WHERE l.GameId = @GameId AND latest.EventType = 'Sign'
                    AND homeOrg.OrganizationType='Managed' AND ISNULL(homeTeam.IsExternal,0)=0;", new { GameId = gameId });
            return rows.ToDictionary(r => r.TeamId, r => ParseIds(r.StarterIdsJson));
        }

        public async Task<IEnumerable<CoachGameItem>> ListGamesForTeamAsync(Guid teamId)
        {
            using var conn = _db.CreateConnection();
            return (await conn.QueryAsync<CoachGameItem>(@"
                SELECT g.GameId, g.GameDateTime, g.Status,
                       CAST(CASE WHEN homeOrg.OrganizationType='Managed' AND ISNULL(homeTeam.IsExternal,0)=0 THEN 1 ELSE 0 END AS bit) AS IsTipInManaged,
                       CASE WHEN g.HomeTeamId = @TeamId THEN 1 ELSE 0 END AS IsHome,
                       opp.Name AS OpponentName,
                       ol.Name AS OpponentLevelName, opp.TeamType AS OpponentTeamType,
                       CASE WHEN (SELECT TOP 1 e.EventType FROM dbo.GameLineupEvents e
                                  WHERE e.GameId = g.GameId AND e.TeamId = @TeamId
                                    AND e.EventType IN ('Sign', 'Unlock')
                                  ORDER BY e.CreatedAtUtc DESC, e.EventId DESC) = 'Sign' THEN 1 ELSE 0 END AS Locked
                FROM dbo.Games g
                INNER JOIN dbo.Teams t ON t.Id=@TeamId
                INNER JOIN dbo.Teams homeTeam ON homeTeam.Id=g.HomeTeamId
                INNER JOIN dbo.Organizations homeOrg ON homeOrg.OrganizationId=homeTeam.OrganizationId
                INNER JOIN dbo.Teams opp ON opp.Id = CASE WHEN g.HomeTeamId = @TeamId THEN g.AwayTeamId ELSE g.HomeTeamId END
                LEFT JOIN dbo.Levels ol ON ol.Id = opp.LevelId
                WHERE @TeamId IN (g.HomeTeamId, g.AwayTeamId)
                  AND ISNULL(g.Status, '') <> 'Cancelled'
                  AND g.GameDateTime >= DATEADD(DAY, -7, SYSUTCDATETIME())
                  AND g.GameDateTime <= DATEADD(DAY, 60, SYSUTCDATETIME())
                ORDER BY g.GameDateTime;",
                new { TeamId = teamId })).ToList();
        }

        public async Task<(Guid HomeTeamId, Guid AwayTeamId)?> GetGameTeamsAsync(Guid gameId)
        {
            using var conn = _db.CreateConnection();
            var g = await conn.QueryFirstOrDefaultAsync<GameRow>(
                "SELECT HomeTeamId, AwayTeamId FROM dbo.Games WHERE GameId = @GameId;", new { GameId = gameId });
            return g == null ? null : (g.HomeTeamId, g.AwayTeamId);
        }

        public async Task<bool> IsTipInManagedGameAsync(Guid gameId)
        {
            using var conn = _db.CreateConnection();
            return await conn.ExecuteScalarAsync<bool>(@"
                SELECT CAST(CASE WHEN EXISTS (
                    SELECT 1
                    FROM dbo.Games g
                    INNER JOIN dbo.Teams homeTeam ON homeTeam.Id=g.HomeTeamId
                    INNER JOIN dbo.Organizations homeOrg ON homeOrg.OrganizationId=homeTeam.OrganizationId
                    WHERE g.GameId=@GameId AND homeOrg.OrganizationType='Managed'
                        AND ISNULL(homeTeam.IsExternal,0)=0
                ) THEN 1 ELSE 0 END AS bit);", new { GameId = gameId });
        }
    }
}

using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Dapper;
using TipInAPI.DTOs;
using TipInAPI.Infrastructure.Database;

namespace TipInAPI.Services
{
    public sealed class PlayerImportService : IPlayerImportService
    {
        private readonly ISqlConnectionFactory _connectionFactory;

        public PlayerImportService(ISqlConnectionFactory connectionFactory)
        {
            _connectionFactory = connectionFactory;
        }

        public async Task<PlayerImportPreviewResponse> PreviewAsync(
            PlayerImportRequest request,
            CancellationToken cancellationToken)
        {
            using var connection = _connectionFactory.CreateConnection();
            var plan = await BuildPlanAsync(connection, request, cancellationToken, null);
            return ToPreviewResponse(plan);
        }

        public async Task<PlayerImportResultResponse> ImportAsync(
            PlayerImportRequest request,
            CancellationToken cancellationToken)
        {
            using var connection = _connectionFactory.CreateConnection();
            using var transaction = connection.BeginTransaction(IsolationLevel.Serializable);
            var results = new List<PlayerImportResultRowResponse>();
            ImportPlan plan;

            try
            {
                plan = await BuildPlanAsync(
                    connection,
                    request,
                    cancellationToken,
                    transaction);
                var preview = ToPreviewResponse(plan);

                if (!preview.CanImport)
                {
                    throw new InvalidOperationException(
                        "The import contains invalid, duplicate, ambiguous, or conflicting player rows.");
                }

                foreach (var row in plan.Rows)
                {
                    if (row.TeamIds.Count == 0)
                        continue;

                    var playerId = row.PlayerId ?? Guid.NewGuid();
                    var playerCreated = row.PlayerId == null;

                    if (playerCreated)
                    {
                        await connection.ExecuteAsync(new CommandDefinition(@"
                            INSERT INTO Players (
                                PlayerId, FirstName, LastName, Grade, Position, JerseyNumber,
                                OrganizationId, IsActive, CreatedAt, UpdatedAt
                            )
                            VALUES (
                                @PlayerId, @FirstName, @LastName, @Grade, @Position, @JerseyNumber,
                                @OrganizationId, 1, SYSUTCDATETIME(), SYSUTCDATETIME()
                            );",
                            new
                            {
                                PlayerId = playerId,
                                row.FirstName,
                                row.LastName,
                                row.Request.Grade,
                                row.Request.Position,
                                row.Request.JerseyNumber,
                                OrganizationId = plan.OrganizationId
                            },
                            transaction,
                            cancellationToken: cancellationToken));
                    }

                    var assignmentsAdded = 0;
                    foreach (var teamId in row.TeamIds)
                    {
                        if (await EnsureTeamAssignmentAsync(
                            connection,
                            transaction,
                            playerId,
                            teamId,
                            row.Request.Position,
                            row.Request.JerseyNumber,
                            row.Request.Grade,
                            cancellationToken))
                        {
                            assignmentsAdded++;
                        }
                    }

                    results.Add(new PlayerImportResultRowResponse(
                        row.LineNumber,
                        row.Request.FullName.Trim(),
                        playerId,
                        playerCreated,
                        assignmentsAdded,
                        row.TeamIds.Count - assignmentsAdded));
                }

                transaction.Commit();
            }
            catch
            {
                transaction.Rollback();
                throw;
            }

            return new PlayerImportResultResponse(
                plan.OrganizationId,
                plan.TeamIds,
                results,
                results.Count(row => row.PlayerCreated),
                results.Count(row => !row.PlayerCreated),
                results.Sum(row => row.AssignmentsAdded),
                results.Sum(row => row.AssignmentsSkipped));
        }

        public async Task<PlayerTeamAssignmentResponse> AssignPlayersAsync(
            PlayerTeamAssignmentRequest request,
            CancellationToken cancellationToken)
        {
            var teamIds = (request.TeamIds ?? new List<Guid>())
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToArray();
            var playerIds = (request.PlayerIds ?? new List<Guid>())
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToArray();

            if (teamIds.Length == 0)
                throw new ArgumentException("At least one destination team is required.");
            if (playerIds.Length == 0)
                throw new ArgumentException("At least one player is required.");

            using var connection = _connectionFactory.CreateConnection();
            using var transaction = connection.BeginTransaction(IsolationLevel.Serializable);

            try
            {
                var teams = (await connection.QueryAsync<ImportTeamRow>(new CommandDefinition(@"
                    SELECT Id AS TeamId, OrganizationId, SeasonId, TeamType
                    FROM Teams
                    WHERE Id IN @TeamIds;",
                    new { TeamIds = teamIds },
                    transaction,
                    cancellationToken: cancellationToken))).ToArray();

                if (teams.Length != teamIds.Length || teams.Any(team => team.OrganizationId == null))
                    throw new ArgumentException("One or more destination teams are invalid.");
                if (teams.Select(team => team.OrganizationId).Distinct().Count() != 1)
                    throw new ArgumentException("All destination teams must belong to the same organization.");
                if (teams.Select(team => team.SeasonId).Distinct().Count() != 1)
                    throw new ArgumentException("All destination teams must belong to the same season.");
                if (teams
                    .Select(team => (team.TeamType ?? string.Empty).Trim())
                    .Distinct(StringComparer.OrdinalIgnoreCase)
                    .Count() != 1)
                {
                    throw new ArgumentException("All destination teams must have the same team type.");
                }

                var organizationId = teams[0].OrganizationId!.Value;
                var validPlayerIds = (await connection.QueryAsync<Guid>(new CommandDefinition(@"
                    SELECT PlayerId
                    FROM Players WITH (UPDLOCK, HOLDLOCK)
                    WHERE PlayerId IN @PlayerIds
                      AND OrganizationId = @OrganizationId
                      AND IsActive = 1;",
                    new { PlayerIds = playerIds, OrganizationId = organizationId },
                    transaction,
                    cancellationToken: cancellationToken))).ToArray();

                if (validPlayerIds.Length != playerIds.Length)
                {
                    throw new ArgumentException(
                        "Every selected player must be active and belong to the destination organization.");
                }

                var assignmentsAdded = 0;
                foreach (var playerId in playerIds)
                {
                    foreach (var teamId in teamIds)
                    {
                        if (await EnsureTeamAssignmentAsync(
                            connection,
                            transaction,
                            playerId,
                            teamId,
                            null,
                            null,
                            null,
                            cancellationToken))
                        {
                            assignmentsAdded++;
                        }
                    }
                }

                transaction.Commit();
                var assignmentTotal = playerIds.Length * teamIds.Length;
                return new PlayerTeamAssignmentResponse(
                    playerIds.Length,
                    assignmentsAdded,
                    assignmentTotal - assignmentsAdded);
            }
            catch
            {
                transaction.Rollback();
                throw;
            }
        }

        private static async Task<bool> EnsureTeamAssignmentAsync(
            IDbConnection connection,
            IDbTransaction transaction,
            Guid playerId,
            Guid teamId,
            string? position,
            int? jerseyNumber,
            int? grade,
            CancellationToken cancellationToken)
        {
            var assignmentExists = await connection.ExecuteScalarAsync<bool>(new CommandDefinition(@"
                SELECT CASE WHEN EXISTS (
                    SELECT 1
                    FROM PlayerTeams WITH (UPDLOCK, HOLDLOCK)
                    WHERE PlayerId = @PlayerId AND TeamId = @TeamId
                ) THEN 1 ELSE 0 END;",
                new { PlayerId = playerId, TeamId = teamId },
                transaction,
                cancellationToken: cancellationToken));

            if (!assignmentExists)
            {
                await connection.ExecuteAsync(new CommandDefinition(@"
                    INSERT INTO PlayerTeams (PlayerId, TeamId)
                    VALUES (@PlayerId, @TeamId);",
                    new { PlayerId = playerId, TeamId = teamId },
                    transaction,
                    cancellationToken: cancellationToken));
            }

            await connection.ExecuteAsync(new CommandDefinition(@"
                IF EXISTS (
                    SELECT 1 FROM RosterEntries
                    WHERE PlayerId = @PlayerId
                      AND TeamId = @TeamId
                )
                BEGIN
                    UPDATE RosterEntries
                    SET
                        RemovedAtUtc = NULL,
                        RemovedByUserId = NULL,
                        IsActive = 1,
                        UpdatedAt = SYSUTCDATETIME()
                    WHERE PlayerId = @PlayerId
                      AND TeamId = @TeamId
                      AND RemovedAtUtc IS NOT NULL;
                END
                ELSE
                BEGIN
                    INSERT INTO RosterEntries (
                        Id, TeamId, PlayerId, Position, JerseyNumber, Grade,
                        IsActive, CreatedAt, UpdatedAt
                    )
                    SELECT
                        NEWID(), @TeamId, @PlayerId,
                        COALESCE(@Position, p.Position),
                        COALESCE(@JerseyNumber, p.JerseyNumber),
                        COALESCE(@Grade, p.Grade),
                        1, SYSUTCDATETIME(), SYSUTCDATETIME()
                    FROM Players p
                    WHERE p.PlayerId = @PlayerId;
                END;",
                new
                {
                    PlayerId = playerId,
                    TeamId = teamId,
                    Position = position,
                    JerseyNumber = jerseyNumber,
                    Grade = grade
                },
                transaction,
                cancellationToken: cancellationToken));

            return !assignmentExists;
        }

        private static async Task<ImportPlan> BuildPlanAsync(
            IDbConnection connection,
            PlayerImportRequest request,
            CancellationToken cancellationToken,
            IDbTransaction? transaction)
        {
            var teamIds = (request.TeamIds ?? new List<Guid>())
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToArray();

            if (teamIds.Length == 0)
                throw new ArgumentException("At least one destination team is required.");
            if (request.Players == null || request.Players.Count == 0)
                throw new ArgumentException("At least one player row is required.");

            var teams = (await connection.QueryAsync<ImportTeamRow>(new CommandDefinition(@"
                SELECT
                    t.Id AS TeamId,
                    t.OrganizationId,
                    t.SeasonId,
                    t.TeamType
                FROM Teams t
                WHERE t.Id IN @TeamIds;",
                new { TeamIds = teamIds },
                transaction,
                cancellationToken: cancellationToken))).ToArray();

            if (teams.Length != teamIds.Length)
                throw new ArgumentException("One or more destination teams do not exist.");
            if (teams.Any(team => team.OrganizationId == null))
                throw new ArgumentException("Every destination team must belong to an organization.");

            var organizationIds = teams.Select(team => team.OrganizationId!.Value).Distinct().ToArray();
            if (organizationIds.Length != 1)
                throw new ArgumentException("All destination teams must belong to the same organization.");
            if (teams.Select(team => team.SeasonId).Distinct().Count() != 1)
                throw new ArgumentException("All destination teams must belong to the same season.");
            if (teams
                .Select(team => (team.TeamType ?? string.Empty).Trim())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .Count() != 1)
            {
                throw new ArgumentException("All destination teams must have the same team type.");
            }

            var organizationId = organizationIds[0];
            var candidateRows = await connection.QueryAsync<ImportCandidateRow>(new CommandDefinition(@"
                SELECT
                    p.PlayerId,
                    p.FirstName,
                    p.LastName,
                    p.Grade,
                    p.IsActive,
                    pt.TeamId
                FROM Players p
                LEFT JOIN PlayerTeams pt ON pt.PlayerId = p.PlayerId
                WHERE p.OrganizationId = @OrganizationId;",
                new { OrganizationId = organizationId },
                transaction,
                cancellationToken: cancellationToken));

            var candidates = candidateRows
                .GroupBy(row => row.PlayerId)
                .Select(group => new ImportCandidate(
                    group.Key,
                    group.First().FirstName ?? string.Empty,
                    group.First().LastName ?? string.Empty,
                    group.First().Grade,
                    group.First().IsActive,
                    group.Where(row => row.TeamId != null)
                        .Select(row => row.TeamId!.Value)
                        .ToHashSet()))
                .ToArray();

            var seenNames = new HashSet<string>(StringComparer.Ordinal);
            var plannedRows = new List<ImportPlanRow>();
            var allowedTeamIds = teamIds.ToHashSet();

            for (var index = 0; index < request.Players.Count; index++)
            {
                var input = request.Players[index];
                var selectedTeamIds = (input.TeamIds == null
                        ? teamIds
                        : input.TeamIds.Where(id => id != Guid.Empty).Distinct())
                    .ToArray();

                if (selectedTeamIds.Any(teamId => !allowedTeamIds.Contains(teamId)))
                {
                    throw new ArgumentException(
                        $"Player row {index + 2} includes a team outside the selected destination teams.");
                }

                var (firstName, lastName) = ParseName(input.FullName);
                var nameKey = NormalizeName(firstName, lastName);
                var status = "new";
                var message = "A new player will be created and assigned to the selected teams.";
                Guid? playerId = null;
                var existingTeamIds = new HashSet<Guid>();

                if (selectedTeamIds.Length == 0)
                {
                    status = "excluded";
                    message = "This player will not be imported.";
                }
                else if (string.IsNullOrEmpty(firstName) || string.IsNullOrEmpty(lastName))
                {
                    status = "invalid";
                    message = "A first and last name are required.";
                }
                else if (!seenNames.Add(nameKey))
                {
                    status = "duplicate";
                    message = "This player appears more than once in the import.";
                }
                else
                {
                    var nameMatches = candidates
                        .Where(candidate =>
                            NormalizeName(candidate.FirstName, candidate.LastName) == nameKey)
                        .ToArray();

                    if (nameMatches.Length > 1 && input.Grade != null)
                    {
                        var gradeMatches = nameMatches
                            .Where(candidate => candidate.Grade == input.Grade)
                            .ToArray();
                        if (gradeMatches.Length == 1)
                            nameMatches = gradeMatches;
                    }

                    if (nameMatches.Length > 1)
                    {
                        status = "ambiguous";
                        message = "Multiple organization players have this name; resolve the duplicate identities before importing.";
                    }
                    else if (nameMatches.Length == 1)
                    {
                        var match = nameMatches[0];
                        playerId = match.PlayerId;
                        existingTeamIds = match.TeamIds;

                        if (!match.IsActive)
                        {
                            status = "inactive";
                            message = "An inactive player already has this identity; reactivate or resolve that player before importing.";
                        }
                        else if (input.Grade != null && match.Grade != null && input.Grade != match.Grade)
                        {
                            status = "gradeConflict";
                            message = $"The existing player is grade {match.Grade}, but the import says grade {input.Grade}.";
                        }
                        else
                        {
                            var missingCount = selectedTeamIds.Count(teamId => !existingTeamIds.Contains(teamId));
                            status = missingCount == 0 ? "alreadyAssigned" : "existing";
                            message = missingCount == 0
                                ? "The player is already assigned to every selected team."
                                : $"The existing player will receive {missingCount} additional team assignment(s).";
                        }
                    }
                }

                plannedRows.Add(new ImportPlanRow(
                    index + 2,
                    input,
                    firstName,
                    lastName,
                    status,
                    message,
                    playerId,
                    selectedTeamIds,
                    existingTeamIds));
            }

            return new ImportPlan(organizationId, teamIds, plannedRows);
        }

        private static PlayerImportPreviewResponse ToPreviewResponse(ImportPlan plan)
        {
            var allowedStatuses = new HashSet<string>(
                new[] { "new", "existing", "alreadyAssigned", "excluded" },
                StringComparer.Ordinal);

            var rows = plan.Rows.Select(row =>
            {
                var existing = row.TeamIds.Where(row.ExistingTeamIds.Contains).ToArray();
                var missing = row.TeamIds.Where(teamId => !row.ExistingTeamIds.Contains(teamId)).ToArray();
                return new PlayerImportPreviewRowResponse(
                    row.LineNumber,
                    row.Request.FullName.Trim(),
                    row.Status,
                    row.PlayerId,
                    row.TeamIds,
                    existing,
                    missing,
                    row.Message);
            }).ToArray();

            var blockingIssueCount = plan.Rows.Count(row => !allowedStatuses.Contains(row.Status));
            var hasIncludedPlayers = plan.Rows.Any(row => row.TeamIds.Count > 0);
            return new PlayerImportPreviewResponse(
                plan.OrganizationId,
                plan.TeamIds,
                rows,
                plan.Rows.Count(row => row.TeamIds.Count > 0 && row.Status == "new"),
                plan.Rows.Count(row =>
                    row.TeamIds.Count > 0 &&
                    row.Status is "existing" or "alreadyAssigned"),
                rows.Sum(row => row.MissingTeamIds.Count),
                rows.Sum(row => row.ExistingTeamIds.Count),
                blockingIssueCount,
                blockingIssueCount == 0 && hasIncludedPlayers);
        }

        private static (string FirstName, string LastName) ParseName(string? fullName)
        {
            var value = string.Join(
                " ",
                (fullName ?? string.Empty)
                    .Trim()
                    .Split(' ', StringSplitOptions.RemoveEmptyEntries));

            if (value.Length == 0)
                return (string.Empty, string.Empty);

            var commaIndex = value.IndexOf(',');
            if (commaIndex >= 0)
            {
                var lastName = value[..commaIndex].Trim();
                var firstName = value[(commaIndex + 1)..].Trim();
                return (firstName, lastName);
            }

            var parts = value.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            return parts.Length < 2
                ? (parts[0], string.Empty)
                : (parts[0], string.Join(" ", parts.Skip(1)));
        }

        private static string NormalizeName(string firstName, string lastName) =>
            $"{firstName.Trim().ToLowerInvariant()}|{lastName.Trim().ToLowerInvariant()}";

        private sealed record ImportPlan(
            Guid OrganizationId,
            IReadOnlyList<Guid> TeamIds,
            IReadOnlyList<ImportPlanRow> Rows);

        private sealed record ImportPlanRow(
            int LineNumber,
            PlayerImportRowRequest Request,
            string FirstName,
            string LastName,
            string Status,
            string Message,
            Guid? PlayerId,
            IReadOnlyList<Guid> TeamIds,
            IReadOnlySet<Guid> ExistingTeamIds);

        private sealed record ImportCandidate(
            Guid PlayerId,
            string FirstName,
            string LastName,
            int? Grade,
            bool IsActive,
            HashSet<Guid> TeamIds);

        private sealed class ImportTeamRow
        {
            public Guid TeamId { get; set; }
            public Guid? OrganizationId { get; set; }
            public Guid SeasonId { get; set; }
            public string? TeamType { get; set; }
        }

        private sealed class ImportCandidateRow
        {
            public Guid PlayerId { get; set; }
            public string? FirstName { get; set; }
            public string? LastName { get; set; }
            public int? Grade { get; set; }
            public bool IsActive { get; set; }
            public Guid? TeamId { get; set; }
        }
    }
}

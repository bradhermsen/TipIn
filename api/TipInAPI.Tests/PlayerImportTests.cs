using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Dapper;
using TipInAPI.DTOs;
using TipInAPI.Services;
using Xunit;

namespace TipInAPI.Tests
{
    public sealed class PlayerImportTests
    {
        [Fact]
        public async Task ImportCreatesOnePlayerAndAssignsEverySelectedTeam()
        {
            using var db = new TestDatabase();
            var service = new PlayerImportService(db.Factory);
            var request = Request(
                new[] { db.HostTeamId, db.HostTeam2Id },
                new PlayerImportRowRequest
                {
                    FullName = "Alex Smith",
                    Position = "F",
                    JerseyNumber = 12,
                    Grade = 10
                });

            var preview = await service.PreviewAsync(request, CancellationToken.None);

            Assert.True(preview.CanImport);
            Assert.Equal(1, preview.NewPlayerCount);
            Assert.Equal(2, preview.AssignmentCount);

            var result = await service.ImportAsync(request, CancellationToken.None);

            Assert.Equal(1, result.PlayersCreated);
            Assert.Equal(2, result.AssignmentsAdded);
            var playerId = Assert.Single(result.Players).PlayerId;
            Assert.Equal(2, db.Scalar<int>(
                "SELECT COUNT(*) FROM PlayerTeams WHERE PlayerId = @playerId",
                new { playerId }));
            Assert.Equal(2, db.Scalar<int>(
                "SELECT COUNT(*) FROM RosterEntries WHERE PlayerId = @playerId AND RemovedAtUtc IS NULL",
                new { playerId }));

            var repeated = await service.ImportAsync(request, CancellationToken.None);

            Assert.Equal(0, repeated.PlayersCreated);
            Assert.Equal(0, repeated.AssignmentsAdded);
            Assert.Equal(2, repeated.AssignmentsSkipped);
            Assert.Equal(1, db.Scalar<int>(
                "SELECT COUNT(*) FROM Players WHERE OrganizationId = @orgId AND FirstName = 'Alex' AND LastName = 'Smith'",
                new { orgId = db.HostOrgId }));
        }

        [Fact]
        public async Task ImportAddsOnlyMissingTeamAndPreservesExistingRosterData()
        {
            using var db = new TestDatabase();
            var playerId = db.AddPlayer(
                db.HostOrgId,
                "Jordan",
                "Lee",
                jersey: 4,
                onTeam: db.HostTeamId);

            using (var connection = db.Factory.CreateConnection())
            {
                connection.Execute(@"
                    IF NOT EXISTS (
                        SELECT 1 FROM RosterEntries
                        WHERE PlayerId = @playerId AND TeamId = @teamId AND RemovedAtUtc IS NULL
                    )
                    INSERT INTO RosterEntries (
                        Id, TeamId, PlayerId, JerseyNumber, Notes, IsActive, CreatedAt, UpdatedAt
                    )
                    VALUES (
                        NEWID(), @teamId, @playerId, 99, 'preserve me', 1, SYSUTCDATETIME(), SYSUTCDATETIME()
                    );

                    UPDATE RosterEntries
                    SET JerseyNumber = 99, Notes = 'preserve me', RemovedAtUtc = SYSUTCDATETIME()
                    WHERE PlayerId = @playerId AND TeamId = @teamId AND RemovedAtUtc IS NULL;",
                    new { playerId, teamId = db.HostTeamId });
            }

            var service = new PlayerImportService(db.Factory);
            var request = Request(
                new[] { db.HostTeamId, db.HostTeam2Id },
                new PlayerImportRowRequest
                {
                    FullName = "Jordan Lee",
                    Position = "D",
                    JerseyNumber = 4
                });

            var preview = await service.PreviewAsync(request, CancellationToken.None);
            var previewRow = Assert.Single(preview.Players);

            Assert.True(preview.CanImport);
            Assert.Equal("existing", previewRow.Status);
            Assert.Single(previewRow.MissingTeamIds);

            var result = await service.ImportAsync(request, CancellationToken.None);

            Assert.Equal(0, result.PlayersCreated);
            Assert.Equal(1, result.AssignmentsAdded);
            Assert.Equal(1, result.AssignmentsSkipped);
            Assert.Equal(99, db.Scalar<int>(
                "SELECT JerseyNumber FROM RosterEntries WHERE PlayerId = @playerId AND TeamId = @teamId AND RemovedAtUtc IS NULL",
                new { playerId, teamId = db.HostTeamId }));
            Assert.Equal("preserve me", db.Scalar<string>(
                "SELECT Notes FROM RosterEntries WHERE PlayerId = @playerId AND TeamId = @teamId AND RemovedAtUtc IS NULL",
                new { playerId, teamId = db.HostTeamId }));
            Assert.Equal(0, db.Scalar<int>(
                "SELECT COUNT(*) FROM RosterEntries WHERE PlayerId = @playerId AND TeamId = @teamId AND RemovedAtUtc IS NOT NULL",
                new { playerId, teamId = db.HostTeamId }));
        }

        [Fact]
        public async Task PreviewBlocksAmbiguousDuplicateAndCrossOrganizationImports()
        {
            using var db = new TestDatabase();
            db.AddPlayer(db.HostOrgId, "Casey", "Brown");
            db.AddPlayer(db.HostOrgId, "Casey", "Brown");
            var service = new PlayerImportService(db.Factory);

            var ambiguous = await service.PreviewAsync(
                Request(
                    new[] { db.HostTeamId },
                    new PlayerImportRowRequest { FullName = "Casey Brown" }),
                CancellationToken.None);

            Assert.False(ambiguous.CanImport);
            Assert.Equal("ambiguous", Assert.Single(ambiguous.Players).Status);

            var duplicate = await service.PreviewAsync(
                Request(
                    new[] { db.HostTeamId },
                    new PlayerImportRowRequest { FullName = "Taylor Jones" },
                    new PlayerImportRowRequest { FullName = "Taylor Jones" }),
                CancellationToken.None);

            Assert.False(duplicate.CanImport);
            Assert.Equal("duplicate", duplicate.Players[1].Status);

            await Assert.ThrowsAsync<ArgumentException>(() =>
                service.PreviewAsync(
                    Request(
                        new[] { db.HostTeamId, db.OtherTeamId },
                        new PlayerImportRowRequest { FullName = "Taylor Jones" }),
                    CancellationToken.None));
        }

        [Fact]
        public async Task AssignPlayersAddsMissingTeamsAndIsIdempotent()
        {
            using var db = new TestDatabase();
            var playerId = db.AddPlayer(db.HostOrgId, "Morgan", "Taylor");
            var service = new PlayerImportService(db.Factory);
            var request = new PlayerTeamAssignmentRequest
            {
                PlayerIds = new List<Guid> { playerId },
                TeamIds = new List<Guid> { db.HostTeamId, db.HostTeam2Id }
            };

            var result = await service.AssignPlayersAsync(request, CancellationToken.None);

            Assert.Equal(1, result.PlayerCount);
            Assert.Equal(2, result.AssignmentsAdded);
            Assert.Equal(2, db.Scalar<int>(
                "SELECT COUNT(*) FROM PlayerTeams WHERE PlayerId = @playerId",
                new { playerId }));
            Assert.Equal(2, db.Scalar<int>(
                "SELECT COUNT(*) FROM RosterEntries WHERE PlayerId = @playerId AND RemovedAtUtc IS NULL",
                new { playerId }));

            var repeated = await service.AssignPlayersAsync(request, CancellationToken.None);

            Assert.Equal(0, repeated.AssignmentsAdded);
            Assert.Equal(2, repeated.AssignmentsSkipped);
        }

        [Fact]
        public async Task ImportUsesPerPlayerTeamSelectionsAndSkipsUnselectedPlayers()
        {
            using var db = new TestDatabase();
            var service = new PlayerImportService(db.Factory);
            var request = Request(
                new[] { db.HostTeamId, db.HostTeam2Id },
                new PlayerImportRowRequest
                {
                    FullName = "Alex Smith",
                    TeamIds = new List<Guid> { db.HostTeamId, db.HostTeam2Id }
                },
                new PlayerImportRowRequest
                {
                    FullName = "Jordan Lee",
                    TeamIds = new List<Guid> { db.HostTeam2Id }
                },
                new PlayerImportRowRequest
                {
                    FullName = "Casey Brown",
                    TeamIds = new List<Guid>()
                });

            var preview = await service.PreviewAsync(request, CancellationToken.None);

            Assert.True(preview.CanImport);
            Assert.Equal(2, preview.NewPlayerCount);
            Assert.Equal(3, preview.AssignmentCount);
            Assert.Equal("excluded", preview.Players[2].Status);

            var result = await service.ImportAsync(request, CancellationToken.None);

            Assert.Equal(2, result.PlayersCreated);
            Assert.Equal(3, result.AssignmentsAdded);
            Assert.Equal(0, db.Scalar<int>(
                "SELECT COUNT(*) FROM Players WHERE OrganizationId = @orgId AND FirstName = 'Casey' AND LastName = 'Brown'",
                new { orgId = db.HostOrgId }));
            Assert.Equal(1, db.Scalar<int>(
                @"SELECT COUNT(*)
                  FROM PlayerTeams pt
                  INNER JOIN Players p ON p.PlayerId = pt.PlayerId
                  WHERE p.FirstName = 'Jordan' AND p.LastName = 'Lee' AND pt.TeamId = @teamId",
                new { teamId = db.HostTeam2Id }));
        }

        private static PlayerImportRequest Request(
            IReadOnlyCollection<Guid> teamIds,
            params PlayerImportRowRequest[] players) =>
            new()
            {
                TeamIds = new List<Guid>(teamIds),
                Players = new List<PlayerImportRowRequest>(players)
            };
    }
}

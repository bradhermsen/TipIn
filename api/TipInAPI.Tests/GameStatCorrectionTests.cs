using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using Dapper;
using TipInAPI.DTOs;
using TipInAPI.Services;
using Xunit;

namespace TipInAPI.Tests
{
    public sealed class GameStatCorrectionTests
    {
        [Fact]
        public async Task AppliesFinalGameCorrectionAndRejectsStaleRevision()
        {
            using var db = new TestDatabase();
            using var conn = db.Factory.CreateConnection();
            conn.Execute(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "AddGameStatCorrections.sql")));
            var gameId = db.AddGame(db.HostTeamId, db.VisitorTeamId, -1, "Final");
            var scorerId = db.AddPlayer(db.HostOrgId, "Corrected", "Scorer", 18, db.HostTeamId);
            conn.Execute(@"
                INSERT INTO RosterEntries
                    (Id, TeamId, PlayerId, JerseyNumber, Notes, IsActive, CreatedAt, UpdatedAt)
                VALUES
                    (NEWID(), @TeamId, @PlayerId, 18, NULL, 1, SYSUTCDATETIME(), SYSUTCDATETIME());",
                new { TeamId = db.HostTeamId, PlayerId = scorerId });
            conn.Execute(@"
                INSERT INTO GameScoresheetDeliveries
                    (DeliveryId, GameId, CorrectionId, DeliveryType, RecipientsJson, Subject,
                     Status, ActorUserId, RequestedAtUtc, SentAtUtc)
                VALUES
                    (NEWID(), @GameId, NULL, 'Initial', '[""coach@example.test""]', 'Initial',
                     'Sent', @ActorUserId, SYSUTCDATETIME(), SYSUTCDATETIME());",
                new { GameId = gameId, ActorUserId = db.HostAdminId });

            var email = new RecordingEmailService();
            var service = new GameStatCorrectionService(db.Factory, email, new StubReportService(gameId));
            var request = new UpdateGameStatCorrectionRequest
            {
                ExpectedRevision = 0,
                Reason = "Official scorer confirmed player eighteen.",
                Goals = new[]
                {
                    new GameStatGoalResponse(null, db.HostTeamId, scorerId, null, null, 1, "12:30", "EV")
                },
                Penalties = new[]
                {
                    new GameStatPenaltyResponse(
                        null,
                        db.HostTeamId,
                        scorerId,
                        "Tripping",
                        2,
                        "Minor",
                        1,
                        "10:00",
                        null,
                        null,
                        false,
                        false,
                        "",
                        null)
                },
                HomeShots = new GameStatPeriodShotsResponse(1, 0, 0, 0),
                AwayShots = new GameStatPeriodShotsResponse(0, 0, 0, 0),
                Goalies = Array.Empty<GameStatGoalieResponse>()
            };

            var result = await service.ApplyAsync(gameId, db.HostAdminId, request, CancellationToken.None);

            Assert.Equal(1, result.Revision);
            Assert.Equal(1, result.HomeGoals);
            Assert.False(result.EmailRequested);
            Assert.False(result.EmailSent);
            Assert.Empty(email.Messages);
            Assert.Equal(1, conn.ExecuteScalar<int>(
                "SELECT COUNT(*) FROM GameGoals WHERE GameId=@GameId", new { GameId = gameId }));
            Assert.Equal("NotSent", conn.ExecuteScalar<string>(
                "SELECT NotificationStatus FROM GameStatCorrections WHERE GameId=@GameId", new { GameId = gameId }));

            var emailResult = await service.SendEmailAsync(
                gameId,
                result.CorrectionId,
                db.HostAdminId,
                new[] { "coach@example.test" },
                CancellationToken.None);

            Assert.True(emailResult.EmailSent);
            Assert.Single(email.Messages);
            Assert.Equal("Sent", conn.ExecuteScalar<string>(
                "SELECT NotificationStatus FROM GameStatCorrections WHERE GameId=@GameId", new { GameId = gameId }));
            await Assert.ThrowsAsync<GameStatCorrectionValidationException>(() =>
                service.SendEmailAsync(
                    gameId,
                    result.CorrectionId,
                    db.HostAdminId,
                    new[] { "other@example.test" },
                    CancellationToken.None));

            var editor = await service.GetEditorAsync(gameId, CancellationToken.None);
            Assert.NotNull(editor);
            Assert.Equal(1, editor.Revision);
            Assert.Single(editor.Goals);
            Assert.Null(Assert.Single(editor.Penalties).GoalPenaltyDisposition);

            await Assert.ThrowsAsync<GameStatCorrectionConflictException>(() =>
                service.ApplyAsync(gameId, db.HostAdminId, request, CancellationToken.None));
        }

        [Fact]
        public async Task LoadsHistoricalGoalieSummaryWithMissingAndStringValues()
        {
            using var db = new TestDatabase();
            using var conn = db.Factory.CreateConnection();
            conn.Execute(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "AddGameStatCorrections.sql")));
            var gameId = db.AddGame(db.HostTeamId, db.VisitorTeamId, -1, "Final");
            var homeTeamName = conn.ExecuteScalar<string>(
                "SELECT Name FROM Teams WHERE Id = @TeamId", new { TeamId = db.HostTeamId });
            const string goalieJson = """
                [{
                    "GoalieTeamName": "__HOME_TEAM__",
                    "GoalieName": "Historical Goalie",
                    "p1": "7",
                    "p2": null,
                    "p3": 3,
                    "ot": "1",
                    "timeInNetSeconds": "2700",
                    "goalsAgainstEstimate": "2",
                    "savesEstimate": "9",
                    "savePctEstimate": "0.818"
                }]
                """;
            conn.Execute(@"
                INSERT INTO GameStatsSnapshots (GameId, GoalieSummaryJson)
                VALUES (@GameId, @GoalieSummaryJson);",
                new
                {
                    GameId = gameId,
                    GoalieSummaryJson = goalieJson.Replace("__HOME_TEAM__", homeTeamName)
                });

            var service = new GameStatCorrectionService(
                db.Factory,
                new RecordingEmailService(),
                new StubReportService(gameId));

            var editor = await service.GetEditorAsync(gameId, CancellationToken.None);

            Assert.NotNull(editor);
            var goalie = Assert.Single(editor.Goalies);
            Assert.Equal(db.HostTeamId, goalie.TeamId);
            Assert.Equal("Historical Goalie", goalie.GoalieName);
            Assert.Equal(new GameStatPeriodShotsResponse(7, 0, 3, 1), goalie.ShotsAgainstByPeriod);
            Assert.Equal(2700, goalie.TimeInNetSeconds);
            Assert.Equal(2m, goalie.GoalsAgainstEstimate);
            Assert.Equal(9m, goalie.SavesEstimate);
            Assert.Equal(0.818m, goalie.SavePctEstimate);
        }

        private sealed class RecordingEmailService : IEmailService
        {
            public List<EmailSendRequest> Messages { get; } = new List<EmailSendRequest>();
            public Task SendAsync(EmailSendRequest request)
            {
                Messages.Add(request);
                return Task.CompletedTask;
            }
            public Task<EmailServerSettings> GetSettingsAsync(bool includeSecret = false) => throw new NotSupportedException();
            public Task<EmailServerSettings> SaveSettingsAsync(EmailServerSettings settings) => throw new NotSupportedException();
            public Task<IReadOnlyList<MediaOutletRecipient>> GetMediaOutletsAsync() => throw new NotSupportedException();
            public Task<IReadOnlyList<MediaOutletRecipient>> SaveMediaOutletsAsync(IEnumerable<MediaOutletRecipient> outlets) => throw new NotSupportedException();
        }

        private sealed class StubReportService : IGameSummaryReportService
        {
            private readonly Guid _gameId;
            public StubReportService(Guid gameId) { _gameId = gameId; }
            public Task<GameSummaryReport?> BuildReportAsync(Guid gameId) =>
                Task.FromResult<GameSummaryReport?>(new GameSummaryReport
                {
                    GameId = _gameId,
                    GameDateTime = DateTime.UtcNow
                });
            public byte[] BuildPdf(GameSummaryReport report) => new byte[] { 1, 2, 3 };
            public string BuildEmailBody(GameSummaryReport report) => "Summary";
        }
    }
}

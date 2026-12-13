using System;
using System.Collections.Generic;
using System.Data;
using System.Globalization;
using System.Linq;
using System.Net.Mail;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Dapper;
using TipInAPI.DTOs;
using TipInAPI.Infrastructure.Database;

namespace TipInAPI.Services
{
    public sealed class GameStatCorrectionService : IGameStatCorrectionService
    {
        private static readonly Regex TimePattern = new Regex(@"^(?:[0-5]?\d):[0-5]\d$", RegexOptions.Compiled);
        private static readonly Regex EmailPattern = new Regex(
            @"[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}",
            RegexOptions.Compiled | RegexOptions.IgnoreCase);

        private readonly ISqlConnectionFactory _connectionFactory;
        private readonly IEmailService _emailService;
        private readonly IGameSummaryReportService _reportService;

        public GameStatCorrectionService(
            ISqlConnectionFactory connectionFactory,
            IEmailService emailService,
            IGameSummaryReportService reportService)
        {
            _connectionFactory = connectionFactory;
            _emailService = emailService;
            _reportService = reportService;
        }

        public async Task<GameStatCorrectionEditorResponse?> GetEditorAsync(
            Guid gameId,
            CancellationToken cancellationToken)
        {
            using var conn = _connectionFactory.CreateConnection();
            var game = await conn.QueryFirstOrDefaultAsync<GameRow>(Command(@"
                SELECT g.GameId, g.Status, g.GameDateTime, g.HomeTeamId, ht.Name AS HomeTeamName,
                       g.AwayTeamId, at.Name AS AwayTeamName, g.Notes
                FROM dbo.Games g
                INNER JOIN dbo.Teams ht ON ht.Id = g.HomeTeamId
                INNER JOIN dbo.Teams at ON at.Id = g.AwayTeamId
                WHERE g.GameId = @GameId;",
                new { GameId = gameId }, cancellationToken: cancellationToken));

            if (game == null)
            {
                return null;
            }
            if (!IsFinal(game.Status))
            {
                throw new GameStatCorrectionConflictException("Only finalized games can be corrected.");
            }

            var revision = await conn.ExecuteScalarAsync<int>(Command(@"
                SELECT COUNT(*) FROM dbo.GameStatCorrections WHERE GameId = @GameId;",
                new { GameId = gameId }, cancellationToken: cancellationToken));

            var players = (await conn.QueryAsync<GameStatPlayerResponse>(Command(@"
                SELECT DISTINCT p.PlayerId, r.TeamId,
                       COALESCE(NULLIF(p.FullName, ''), LTRIM(RTRIM(CONCAT(p.FirstName, ' ', p.LastName)))) AS PlayerName,
                       COALESCE(r.JerseyNumber, p.JerseyNumber) AS JerseyNumber,
                       r.IsGoalie
                FROM dbo.RosterEntries r
                INNER JOIN dbo.Players p ON p.PlayerId = r.PlayerId
                WHERE r.TeamId IN @TeamIds
                ORDER BY r.TeamId, JerseyNumber, PlayerName;",
                new { TeamIds = new[] { game.HomeTeamId, game.AwayTeamId } },
                cancellationToken: cancellationToken))).ToList();

            var goals = (await conn.QueryAsync<GameStatGoalResponse>(Command(@"
                SELECT gg.EventId, gg.ScoringTeamId AS TeamId, gg.ScorerId, gg.Assist1Id, gg.Assist2Id,
                       gg.Period, gg.TimeInPeriod, gg.Strength
                FROM dbo.GameGoals gg
                WHERE gg.GameId = @GameId
                ORDER BY gg.Period, gg.TimeInPeriod, gg.CreatedAt;",
                new { GameId = gameId }, cancellationToken: cancellationToken))).ToList();

            var penalties = (await conn.QueryAsync<GameStatPenaltyResponse>(Command(@"
                SELECT gp.EventId, gp.TeamId, gp.PlayerId, gp.Infraction, gp.DurationMinutes,
                       COALESCE(JSON_VALUE(ge.Details, '$.PenaltyType'), 'Minor') AS PenaltyType,
                       gp.Period, gp.TimeInPeriod, gp.Notes,
                       JSON_VALUE(ge.Details, '$.SuspensionBehavior') AS SuspensionBehavior,
                       CASE WHEN JSON_VALUE(ge.Details, '$.RequiresRefereeNotes') = 'true' THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END AS RequiresRefereeNotes,
                       CASE WHEN JSON_VALUE(ge.Details, '$.ReviewRequired') = 'true' THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END AS ReviewRequired,
                       JSON_VALUE(ge.Details, '$.GoalPenaltyDisposition') AS GoalPenaltyDisposition,
                       JSON_VALUE(ge.Details, '$.RelatedGoalClientEventId') AS RelatedGoalClientEventId
                FROM dbo.GamePenalties gp
                INNER JOIN dbo.GameEvents ge ON ge.Id = gp.EventId
                WHERE gp.GameId = @GameId
                ORDER BY gp.Period, gp.TimeInPeriod, gp.CreatedAt;",
                new { GameId = gameId }, cancellationToken: cancellationToken))).ToList();

            var snapshot = await conn.QueryFirstOrDefaultAsync<SnapshotRow>(Command(@"
                SELECT HomeShotsP1, HomeShotsP2, HomeShotsP3, HomeShotsOT,
                       AwayShotsP1, AwayShotsP2, AwayShotsP3, AwayShotsOT, GoalieSummaryJson
                FROM dbo.GameStatsSnapshots
                WHERE GameId = @GameId;",
                new { GameId = gameId }, cancellationToken: cancellationToken));

            var recipientJson = await conn.QueryFirstOrDefaultAsync<string?>(Command(@"
                SELECT TOP 1 RecipientsJson
                FROM dbo.GameScoresheetDeliveries
                WHERE GameId = @GameId AND DeliveryType = 'Initial'
                ORDER BY RequestedAtUtc DESC;",
                new { GameId = gameId }, cancellationToken: cancellationToken));
            var recipientHistoryAvailable = !string.IsNullOrWhiteSpace(recipientJson);
            var recipients = ParseRecipients(recipientJson);
            if (recipients.Count == 0)
            {
                recipients = ExtractEmails(game.Notes);
            }

            var historyRows = (await conn.QueryAsync<CorrectionHistoryRow>(Command(@"
                SELECT c.CorrectionId, c.Revision, au.Email AS ActorName, c.Reason,
                       c.ChangeSummaryJson, c.NotificationStatus, c.NotificationError, c.CreatedAtUtc
                FROM dbo.GameStatCorrections c
                INNER JOIN dbo.AuthUsers au ON au.Id = c.ActorUserId
                WHERE c.GameId = @GameId
                ORDER BY c.Revision DESC;",
                new { GameId = gameId }, cancellationToken: cancellationToken))).ToList();

            return new GameStatCorrectionEditorResponse(
                game.GameId,
                game.Status ?? string.Empty,
                new DateTimeOffset(DateTime.SpecifyKind(game.GameDateTime, DateTimeKind.Utc)),
                game.HomeTeamId,
                game.HomeTeamName ?? "Home",
                game.AwayTeamId,
                game.AwayTeamName ?? "Away",
                revision,
                players,
                goals,
                penalties,
                new GameStatPeriodShotsResponse(
                    snapshot?.HomeShotsP1 ?? 0,
                    snapshot?.HomeShotsP2 ?? 0,
                    snapshot?.HomeShotsP3 ?? 0,
                    snapshot?.HomeShotsOT ?? 0),
                new GameStatPeriodShotsResponse(
                    snapshot?.AwayShotsP1 ?? 0,
                    snapshot?.AwayShotsP2 ?? 0,
                    snapshot?.AwayShotsP3 ?? 0,
                    snapshot?.AwayShotsOT ?? 0),
                ParseGoalies(snapshot?.GoalieSummaryJson, game),
                recipients,
                recipientHistoryAvailable,
                historyRows.Select(row => new GameStatCorrectionHistoryResponse(
                    row.CorrectionId,
                    row.Revision,
                    row.ActorName ?? "SuperAdmin",
                    row.Reason,
                    ReadSummary(row.ChangeSummaryJson),
                    row.NotificationStatus,
                    row.NotificationError,
                    new DateTimeOffset(DateTime.SpecifyKind(row.CreatedAtUtc, DateTimeKind.Utc)))).ToList());
        }

        public async Task<GameStatCorrectionResultResponse> ApplyAsync(
            Guid gameId,
            Guid actorUserId,
            UpdateGameStatCorrectionRequest request,
            CancellationToken cancellationToken)
        {
            ValidateRequest(request);
            var correctionId = Guid.NewGuid();
            int revision;
            int homeGoals;
            int awayGoals;

            using (var conn = _connectionFactory.CreateConnection())
            {
                EnsureOpen(conn);
                using var tx = conn.BeginTransaction(IsolationLevel.Serializable);
                var game = await conn.QueryFirstOrDefaultAsync<GameRow>(Command(@"
                    SELECT g.GameId, g.Status, g.GameDateTime, g.HomeTeamId, ht.Name AS HomeTeamName,
                           g.AwayTeamId, at.Name AS AwayTeamName, g.Notes
                    FROM dbo.Games g WITH (UPDLOCK, HOLDLOCK)
                    INNER JOIN dbo.Teams ht ON ht.Id = g.HomeTeamId
                    INNER JOIN dbo.Teams at ON at.Id = g.AwayTeamId
                    WHERE g.GameId = @GameId;",
                    new { GameId = gameId }, tx, cancellationToken));
                if (game == null)
                {
                    throw new KeyNotFoundException("Game not found.");
                }

                if (!IsFinal(game.Status))
                {
                    throw new GameStatCorrectionConflictException("Only finalized games can be corrected.");
                }

                revision = await conn.ExecuteScalarAsync<int>(Command(@"
                    SELECT COUNT(*) FROM dbo.GameStatCorrections WITH (UPDLOCK, HOLDLOCK)
                    WHERE GameId = @GameId;",
                    new { GameId = gameId }, tx, cancellationToken));
                if (revision != request.ExpectedRevision)
                {
                    throw new GameStatCorrectionConflictException(
                        "This game was corrected by another administrator. Reload before saving.");
                }

                var playerTeams = (await conn.QueryAsync<PlayerTeamRow>(Command(@"
                    SELECT DISTINCT r.PlayerId, r.TeamId
                    FROM dbo.RosterEntries r
                    WHERE r.TeamId IN @TeamIds;",
                    new { TeamIds = new[] { game.HomeTeamId, game.AwayTeamId } },
                    tx, cancellationToken))).ToList();
                ValidateParticipants(request, game, playerTeams);
                ValidateShotsAgainstGoals(request, game);

                var before = await LoadStateAsync(conn, tx, game, cancellationToken);
                var currentGoalIds = before.Goals.Where(x => x.EventId.HasValue)
                    .Select(x => x.EventId!.Value).ToHashSet();
                var currentPenaltyIds = before.Penalties.Where(x => x.EventId.HasValue)
                    .Select(x => x.EventId!.Value).ToHashSet();
                ValidateEventIds(request.Goals.Select(x => x.EventId), currentGoalIds, "goal");
                ValidateEventIds(request.Penalties.Select(x => x.EventId), currentPenaltyIds, "penalty");

                await SaveGoalsAsync(conn, tx, gameId, request.Goals, currentGoalIds, cancellationToken);
                await SavePenaltiesAsync(conn, tx, gameId, request.Penalties, currentPenaltyIds, cancellationToken);
                await SaveSnapshotAsync(conn, tx, gameId, request, cancellationToken);

                var after = await LoadStateAsync(conn, tx, game, cancellationToken);
                if (string.Equals(
                    JsonSerializer.Serialize(before),
                    JsonSerializer.Serialize(after),
                    StringComparison.Ordinal))
                {
                    throw new GameStatCorrectionValidationException(
                        "No statistic changes were detected.");
                }
                revision++;
                var summary = BuildChangeSummary(before, after, game);
                await conn.ExecuteAsync(Command(@"
                    INSERT INTO dbo.GameStatCorrections
                        (CorrectionId, GameId, Revision, ActorUserId, Reason, BeforeJson, AfterJson,
                         ChangeSummaryJson, NotificationStatus, CreatedAtUtc)
                    VALUES
                        (@CorrectionId, @GameId, @Revision, @ActorUserId, @Reason, @BeforeJson, @AfterJson,
                         @ChangeSummaryJson, 'NotSent', SYSUTCDATETIME());
                    UPDATE dbo.Games SET UpdatedAt = SYSUTCDATETIME() WHERE GameId = @GameId;",
                    new
                    {
                        CorrectionId = correctionId,
                        GameId = gameId,
                        Revision = revision,
                        ActorUserId = actorUserId,
                        Reason = request.Reason.Trim(),
                        BeforeJson = JsonSerializer.Serialize(before),
                        AfterJson = JsonSerializer.Serialize(after),
                        ChangeSummaryJson = JsonSerializer.Serialize(summary)
                    }, tx, cancellationToken));
                tx.Commit();

                homeGoals = request.Goals.Count(x => x.TeamId == game.HomeTeamId);
                awayGoals = request.Goals.Count(x => x.TeamId == game.AwayTeamId);
            }

            return new GameStatCorrectionResultResponse(
                correctionId, revision, homeGoals, awayGoals, false, false, null);
        }

        public async Task<GameStatCorrectionEmailResultResponse> SendEmailAsync(
            Guid gameId,
            Guid correctionId,
            Guid actorUserId,
            IReadOnlyList<string> recipients,
            CancellationToken cancellationToken)
        {
            var normalizedRecipients = NormalizeRecipients(recipients);
            var row = await LoadEmailContextAsync(gameId, correctionId, cancellationToken);
            if (row.Revision != row.LatestRevision)
            {
                throw new GameStatCorrectionConflictException(
                    "Only the latest saved correction can be sent.");
            }

            var originalRecipients = ParseRecipients(row.OriginalRecipientsJson);
            if (originalRecipients.Count == 0)
            {
                originalRecipients = ExtractEmails(row.GameNotes);
            }
            if (originalRecipients.Any(original =>
                !normalizedRecipients.Contains(original, StringComparer.OrdinalIgnoreCase)))
            {
                throw new GameStatCorrectionValidationException(
                    "Original scoresheet recipients cannot be removed from an update.");
            }

            return await SendCorrectionEmailAsync(
                gameId, correctionId, actorUserId, row.Revision, normalizedRecipients,
                row.HomeTeamName, row.AwayTeamName, row.GameDateTime, cancellationToken);
        }

        public async Task<GameStatCorrectionEmailResultResponse> RetryEmailAsync(
            Guid gameId,
            Guid correctionId,
            Guid actorUserId,
            CancellationToken cancellationToken)
        {
            var row = await LoadEmailContextAsync(gameId, correctionId, cancellationToken);
            if (row.Revision != row.LatestRevision)
            {
                throw new GameStatCorrectionConflictException(
                    "Only the latest saved correction can be sent.");
            }
            var recipients = ParseRecipients(row.RecipientsJson);
            if (recipients.Count == 0)
            {
                throw new GameStatCorrectionValidationException("No recipients are available for this correction.");
            }

            return await SendCorrectionEmailAsync(
                gameId, correctionId, actorUserId, row.Revision, recipients,
                row.HomeTeamName, row.AwayTeamName, row.GameDateTime, cancellationToken);
        }

        private async Task<RetryRow> LoadEmailContextAsync(
            Guid gameId,
            Guid correctionId,
            CancellationToken cancellationToken)
        {
            using var conn = _connectionFactory.CreateConnection();
            var row = await conn.QueryFirstOrDefaultAsync<RetryRow>(Command(@"
                SELECT c.CorrectionId, c.Revision, c.Reason, g.GameDateTime, g.Notes AS GameNotes,
                       ht.Name AS HomeTeamName, at.Name AS AwayTeamName,
                       (SELECT MAX(latest.Revision)
                        FROM dbo.GameStatCorrections latest
                        WHERE latest.GameId = c.GameId) AS LatestRevision,
                       (SELECT TOP 1 d.RecipientsJson
                        FROM dbo.GameScoresheetDeliveries d
                        WHERE d.CorrectionId = c.CorrectionId
                        ORDER BY d.RequestedAtUtc DESC) AS RecipientsJson,
                       (SELECT TOP 1 initial.RecipientsJson
                        FROM dbo.GameScoresheetDeliveries initial
                        WHERE initial.GameId = c.GameId AND initial.DeliveryType = 'Initial'
                        ORDER BY initial.RequestedAtUtc DESC) AS OriginalRecipientsJson
                FROM dbo.GameStatCorrections c
                INNER JOIN dbo.Games g ON g.GameId = c.GameId
                INNER JOIN dbo.Teams ht ON ht.Id = g.HomeTeamId
                INNER JOIN dbo.Teams at ON at.Id = g.AwayTeamId
                WHERE c.GameId = @GameId AND c.CorrectionId = @CorrectionId;",
                new { GameId = gameId, CorrectionId = correctionId },
                cancellationToken: cancellationToken));
            return row ?? throw new KeyNotFoundException("Correction not found.");
        }

        private async Task<GameStatCorrectionEmailResultResponse> SendCorrectionEmailAsync(
            Guid gameId,
            Guid correctionId,
            Guid actorUserId,
            int revision,
            IReadOnlyList<string> recipients,
            string homeTeamName,
            string awayTeamName,
            DateTime gameDateTime,
            CancellationToken cancellationToken)
        {
            if (recipients.Count == 0)
            {
                return new GameStatCorrectionEmailResultResponse(correctionId, false, "No recipients were selected.");
            }

            var deliveryId = Guid.NewGuid();
            var subject = $"Corrected Scoresheet: {awayTeamName} vs {homeTeamName}";
            using (var conn = _connectionFactory.CreateConnection())
            {
                await conn.ExecuteAsync(Command(@"
                    INSERT INTO dbo.GameScoresheetDeliveries
                        (DeliveryId, GameId, CorrectionId, DeliveryType, RecipientsJson, Subject,
                         Status, ActorUserId, RequestedAtUtc)
                    VALUES
                        (@DeliveryId, @GameId, @CorrectionId, 'Correction', @RecipientsJson, @Subject,
                         'Pending', @ActorUserId, SYSUTCDATETIME());",
                    new
                    {
                        DeliveryId = deliveryId,
                        GameId = gameId,
                        CorrectionId = correctionId,
                        RecipientsJson = JsonSerializer.Serialize(recipients),
                        Subject = subject,
                        ActorUserId = actorUserId
                    }, cancellationToken: cancellationToken));
            }

            string? error = null;
            try
            {
                var report = await _reportService.BuildReportAsync(gameId);
                if (report == null)
                {
                    throw new InvalidOperationException("The corrected scoresheet could not be generated.");
                }

                var updatedAtUtc = DateTimeOffset.UtcNow;
                var body = $"Hello,\n\n" +
                           $"An updated TipIn scoresheet is attached for the game between {awayTeamName} and {homeTeamName}.\n\n" +
                           "This scoresheet includes a correction made after the game was finalized. " +
                           "Please use the attached document as the official version and replace any previously distributed copies.\n\n" +
                           $"Correction details\nRevision: {revision}\n" +
                           $"Updated: {updatedAtUtc.ToString("MMMM d, yyyy 'at' h:mm tt 'UTC'", CultureInfo.InvariantCulture)}\n\n" +
                           "Thank you,\nTipIn Scoring";
                await _emailService.SendAsync(new EmailSendRequest
                {
                    To = recipients.ToList(),
                    Subject = subject,
                    BodyText = body,
                    Attachments =
                    {
                        new EmailAttachment
                        {
                            FileName = $"TipIn-Corrected-GameSummary-{gameDateTime:yyyyMMdd}-{gameId}-Revision-{revision}.pdf",
                            ContentType = "application/pdf",
                            Content = _reportService.BuildPdf(report)
                        }
                    }
                });
            }
            catch (Exception ex)
            {
                error = ex.Message;
            }

            using (var conn = _connectionFactory.CreateConnection())
            {
                await conn.ExecuteAsync(Command(@"
                    UPDATE dbo.GameScoresheetDeliveries
                    SET Status = @Status,
                        ErrorMessage = @Error,
                        SentAtUtc = CASE WHEN @Status = 'Sent' THEN SYSUTCDATETIME() ELSE NULL END
                    WHERE DeliveryId = @DeliveryId;
                    UPDATE dbo.GameStatCorrections
                    SET NotificationStatus = @Status, NotificationError = @Error
                    WHERE CorrectionId = @CorrectionId;",
                    new
                    {
                        DeliveryId = deliveryId,
                        CorrectionId = correctionId,
                        Status = error == null ? "Sent" : "Failed",
                        Error = string.IsNullOrWhiteSpace(error)
                            ? null
                            : error.Substring(0, Math.Min(error.Length, 2000))
                    }, cancellationToken: cancellationToken));
            }

            return new GameStatCorrectionEmailResultResponse(correctionId, error == null, error);
        }

        private static async Task<CorrectionState> LoadStateAsync(
            IDbConnection conn,
            IDbTransaction tx,
            GameRow game,
            CancellationToken cancellationToken)
        {
            var goals = (await conn.QueryAsync<GameStatGoalResponse>(Command(@"
                SELECT EventId, ScoringTeamId AS TeamId, ScorerId, Assist1Id, Assist2Id,
                       Period, TimeInPeriod, Strength
                FROM dbo.GameGoals WHERE GameId = @GameId
                ORDER BY Period, TimeInPeriod, CreatedAt;",
                new { game.GameId }, tx, cancellationToken))).ToList();
            var penalties = (await conn.QueryAsync<GameStatPenaltyResponse>(Command(@"
                SELECT gp.EventId, gp.TeamId, gp.PlayerId, gp.Infraction, gp.DurationMinutes,
                       COALESCE(JSON_VALUE(ge.Details, '$.PenaltyType'), 'Minor') AS PenaltyType,
                       gp.Period, gp.TimeInPeriod, gp.Notes,
                       JSON_VALUE(ge.Details, '$.SuspensionBehavior') AS SuspensionBehavior,
                       CASE WHEN JSON_VALUE(ge.Details, '$.RequiresRefereeNotes') = 'true' THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END AS RequiresRefereeNotes,
                       CASE WHEN JSON_VALUE(ge.Details, '$.ReviewRequired') = 'true' THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END AS ReviewRequired,
                       JSON_VALUE(ge.Details, '$.GoalPenaltyDisposition') AS GoalPenaltyDisposition,
                       JSON_VALUE(ge.Details, '$.RelatedGoalClientEventId') AS RelatedGoalClientEventId
                FROM dbo.GamePenalties gp
                INNER JOIN dbo.GameEvents ge ON ge.Id = gp.EventId
                WHERE gp.GameId = @GameId
                ORDER BY gp.Period, gp.TimeInPeriod, gp.CreatedAt;",
                new { game.GameId }, tx, cancellationToken))).ToList();
            var snapshot = await conn.QueryFirstOrDefaultAsync<SnapshotRow>(Command(@"
                SELECT HomeShotsP1, HomeShotsP2, HomeShotsP3, HomeShotsOT,
                       AwayShotsP1, AwayShotsP2, AwayShotsP3, AwayShotsOT, GoalieSummaryJson
                FROM dbo.GameStatsSnapshots WHERE GameId = @GameId;",
                new { game.GameId }, tx, cancellationToken));
            return new CorrectionState(
                goals,
                penalties,
                new GameStatPeriodShotsResponse(snapshot?.HomeShotsP1 ?? 0, snapshot?.HomeShotsP2 ?? 0, snapshot?.HomeShotsP3 ?? 0, snapshot?.HomeShotsOT ?? 0),
                new GameStatPeriodShotsResponse(snapshot?.AwayShotsP1 ?? 0, snapshot?.AwayShotsP2 ?? 0, snapshot?.AwayShotsP3 ?? 0, snapshot?.AwayShotsOT ?? 0),
                ParseGoalies(snapshot?.GoalieSummaryJson, game));
        }

        private static async Task SaveGoalsAsync(
            IDbConnection conn,
            IDbTransaction tx,
            Guid gameId,
            IReadOnlyList<GameStatGoalResponse> goals,
            HashSet<Guid> currentIds,
            CancellationToken cancellationToken)
        {
            var retained = goals.Where(x => x.EventId.HasValue).Select(x => x.EventId!.Value).ToHashSet();
            var removed = currentIds.Except(retained).ToArray();
            if (removed.Length > 0)
            {
                await conn.ExecuteAsync(Command(@"
                    DELETE FROM dbo.GameGoals WHERE GameId = @GameId AND EventId IN @EventIds;
                    DELETE FROM dbo.GameEvents WHERE GameId = @GameId AND EventType = 'Goal' AND Id IN @EventIds;",
                    new { GameId = gameId, EventIds = removed }, tx, cancellationToken));
            }

            foreach (var goal in goals)
            {
                var eventId = goal.EventId ?? Guid.NewGuid();
                var details = JsonSerializer.Serialize(new
                {
                    GoalStrength = NormalizeStrength(goal.Strength),
                    Source = "admin-correction"
                });
                if (goal.EventId.HasValue)
                {
                    await conn.ExecuteAsync(Command(@"
                        UPDATE dbo.GameEvents
                        SET Period=@Period, TimeInPeriod=@TimeInPeriod, TeamId=@TeamId, PlayerId=@ScorerId,
                            SecondaryPlayerId=@Assist1Id, Details=@Details
                        WHERE Id=@EventId AND GameId=@GameId AND EventType='Goal';
                        UPDATE dbo.GameGoals
                        SET ScoringTeamId=@TeamId, ScorerId=@ScorerId, Assist1Id=@Assist1Id, Assist2Id=@Assist2Id,
                            Strength=@Strength, Period=@Period, TimeInPeriod=@TimeInPeriod
                        WHERE EventId=@EventId AND GameId=@GameId;",
                        new
                        {
                            EventId = eventId,
                            GameId = gameId,
                            goal.TeamId,
                            goal.ScorerId,
                            goal.Assist1Id,
                            goal.Assist2Id,
                            goal.Period,
                            goal.TimeInPeriod,
                            Strength = NormalizeStrength(goal.Strength),
                            Details = details
                        }, tx, cancellationToken));
                }
                else
                {
                    await conn.ExecuteAsync(Command(@"
                        INSERT INTO dbo.GameEvents
                            (Id, GameId, EventType, Period, TimeInPeriod, TeamId, PlayerId, SecondaryPlayerId, Details, CreatedAt)
                        VALUES
                            (@EventId, @GameId, 'Goal', @Period, @TimeInPeriod, @TeamId, @ScorerId, @Assist1Id, @Details, SYSUTCDATETIME());
                        INSERT INTO dbo.GameGoals
                            (Id, GameId, EventId, ScoringTeamId, ScorerId, Assist1Id, Assist2Id, Strength, Period, TimeInPeriod, CreatedAt)
                        VALUES
                            (NEWID(), @GameId, @EventId, @TeamId, @ScorerId, @Assist1Id, @Assist2Id, @Strength, @Period, @TimeInPeriod, SYSUTCDATETIME());",
                        new
                        {
                            EventId = eventId,
                            GameId = gameId,
                            goal.TeamId,
                            goal.ScorerId,
                            goal.Assist1Id,
                            goal.Assist2Id,
                            goal.Period,
                            goal.TimeInPeriod,
                            Strength = NormalizeStrength(goal.Strength),
                            Details = details
                        }, tx, cancellationToken));
                }
            }
        }

        private static async Task SavePenaltiesAsync(
            IDbConnection conn,
            IDbTransaction tx,
            Guid gameId,
            IReadOnlyList<GameStatPenaltyResponse> penalties,
            HashSet<Guid> currentIds,
            CancellationToken cancellationToken)
        {
            var retained = penalties.Where(x => x.EventId.HasValue).Select(x => x.EventId!.Value).ToHashSet();
            var removed = currentIds.Except(retained).ToArray();
            if (removed.Length > 0)
            {
                await conn.ExecuteAsync(Command(@"
                    DELETE FROM dbo.GamePenalties WHERE GameId = @GameId AND EventId IN @EventIds;
                    DELETE FROM dbo.GameEvents WHERE GameId = @GameId AND EventType = 'Penalty' AND Id IN @EventIds;",
                    new { GameId = gameId, EventIds = removed }, tx, cancellationToken));
            }

            foreach (var penalty in penalties)
            {
                var eventId = penalty.EventId ?? Guid.NewGuid();
                var details = JsonSerializer.Serialize(new
                {
                    PenaltyType = penalty.PenaltyType.Trim(),
                    penalty.SuspensionBehavior,
                    penalty.RequiresRefereeNotes,
                    penalty.ReviewRequired,
                    GoalPenaltyDisposition = CleanNullable(penalty.GoalPenaltyDisposition),
                    penalty.RelatedGoalClientEventId,
                    Source = "admin-correction"
                });
                if (penalty.EventId.HasValue)
                {
                    await conn.ExecuteAsync(Command(@"
                        UPDATE dbo.GameEvents
                        SET Period=@Period, TimeInPeriod=@TimeInPeriod, TeamId=@TeamId, PlayerId=@PlayerId, Details=@Details
                        WHERE Id=@EventId AND GameId=@GameId AND EventType='Penalty';
                        UPDATE dbo.GamePenalties
                        SET TeamId=@TeamId, PlayerId=@PlayerId, Infraction=@Infraction,
                            DurationMinutes=@DurationMinutes, Period=@Period, TimeInPeriod=@TimeInPeriod, Notes=@Notes
                        WHERE EventId=@EventId AND GameId=@GameId;",
                        new
                        {
                            EventId = eventId,
                            GameId = gameId,
                            penalty.TeamId,
                            penalty.PlayerId,
                            Infraction = penalty.Infraction.Trim(),
                            penalty.DurationMinutes,
                            penalty.Period,
                            penalty.TimeInPeriod,
                            Notes = CleanNullable(penalty.Notes),
                            Details = details
                        }, tx, cancellationToken));
                }
                else
                {
                    await conn.ExecuteAsync(Command(@"
                        INSERT INTO dbo.GameEvents
                            (Id, GameId, EventType, Period, TimeInPeriod, TeamId, PlayerId, Details, CreatedAt)
                        VALUES
                            (@EventId, @GameId, 'Penalty', @Period, @TimeInPeriod, @TeamId, @PlayerId, @Details, SYSUTCDATETIME());
                        INSERT INTO dbo.GamePenalties
                            (Id, GameId, EventId, TeamId, PlayerId, Infraction, DurationMinutes, Period, TimeInPeriod, Notes, CreatedAt)
                        VALUES
                            (NEWID(), @GameId, @EventId, @TeamId, @PlayerId, @Infraction, @DurationMinutes, @Period, @TimeInPeriod, @Notes, SYSUTCDATETIME());",
                        new
                        {
                            EventId = eventId,
                            GameId = gameId,
                            penalty.TeamId,
                            penalty.PlayerId,
                            Infraction = penalty.Infraction.Trim(),
                            penalty.DurationMinutes,
                            penalty.Period,
                            penalty.TimeInPeriod,
                            Notes = CleanNullable(penalty.Notes),
                            Details = details
                        }, tx, cancellationToken));
                }
            }
        }

        private static async Task SaveSnapshotAsync(
            IDbConnection conn,
            IDbTransaction tx,
            Guid gameId,
            UpdateGameStatCorrectionRequest request,
            CancellationToken cancellationToken)
        {
            var goalieJson = JsonSerializer.Serialize(request.Goalies.Select(goalie => new
            {
                goalieTeamId = goalie.TeamId,
                goalieTeamName = goalie.TeamName,
                goalieName = goalie.GoalieName.Trim(),
                shotsAgainstByPeriod = new
                {
                    p1 = goalie.ShotsAgainstByPeriod.P1,
                    p2 = goalie.ShotsAgainstByPeriod.P2,
                    p3 = goalie.ShotsAgainstByPeriod.P3,
                    ot = goalie.ShotsAgainstByPeriod.OT
                },
                shotsAgainst = ShotTotal(goalie.ShotsAgainstByPeriod),
                goalie.TimeInNetSeconds,
                goalie.GoalsAgainstEstimate,
                goalie.SavesEstimate,
                goalie.SavePctEstimate
            }));
            await conn.ExecuteAsync(Command(@"
                MERGE dbo.GameStatsSnapshots AS target
                USING (SELECT @GameId AS GameId) AS source ON target.GameId = source.GameId
                WHEN MATCHED THEN UPDATE SET
                    HomeShotsP1=@HomeP1, HomeShotsP2=@HomeP2, HomeShotsP3=@HomeP3, HomeShotsOT=@HomeOT,
                    AwayShotsP1=@AwayP1, AwayShotsP2=@AwayP2, AwayShotsP3=@AwayP3, AwayShotsOT=@AwayOT,
                    HomeShotsTotal=@HomeTotal, AwayShotsTotal=@AwayTotal, GoalieSummaryJson=@GoalieJson,
                    UpdatedAt=SYSUTCDATETIME()
                WHEN NOT MATCHED THEN INSERT
                    (GameId, HomeShotsP1, HomeShotsP2, HomeShotsP3, HomeShotsOT,
                     AwayShotsP1, AwayShotsP2, AwayShotsP3, AwayShotsOT,
                     HomeShotsTotal, AwayShotsTotal, GoalieSummaryJson, CreatedAt, UpdatedAt)
                VALUES
                    (@GameId, @HomeP1, @HomeP2, @HomeP3, @HomeOT,
                     @AwayP1, @AwayP2, @AwayP3, @AwayOT,
                     @HomeTotal, @AwayTotal, @GoalieJson, SYSUTCDATETIME(), SYSUTCDATETIME());",
                new
                {
                    GameId = gameId,
                    HomeP1 = request.HomeShots.P1,
                    HomeP2 = request.HomeShots.P2,
                    HomeP3 = request.HomeShots.P3,
                    HomeOT = request.HomeShots.OT,
                    AwayP1 = request.AwayShots.P1,
                    AwayP2 = request.AwayShots.P2,
                    AwayP3 = request.AwayShots.P3,
                    AwayOT = request.AwayShots.OT,
                    HomeTotal = ShotTotal(request.HomeShots),
                    AwayTotal = ShotTotal(request.AwayShots),
                    GoalieJson = goalieJson
                }, tx, cancellationToken));
        }

        private static void ValidateRequest(UpdateGameStatCorrectionRequest request)
        {
            var reason = request.Reason?.Trim() ?? string.Empty;
            if (reason.Length < 10 || reason.Length > 500)
            {
                throw new GameStatCorrectionValidationException("Correction reason must be between 10 and 500 characters.");
            }
            ValidateShots(request.HomeShots, "Home");
            ValidateShots(request.AwayShots, "Away");
            foreach (var goal in request.Goals)
            {
                ValidateClock(goal.Period, goal.TimeInPeriod, "Goal");
                if (goal.TeamId == Guid.Empty || goal.ScorerId == Guid.Empty)
                    throw new GameStatCorrectionValidationException("Every goal requires a team and scorer.");
                if (goal.Assist1Id.HasValue && goal.Assist1Id == goal.ScorerId)
                    throw new GameStatCorrectionValidationException("A goal scorer cannot also be the first assist.");
                if (goal.Assist2Id.HasValue && (goal.Assist2Id == goal.ScorerId || goal.Assist2Id == goal.Assist1Id))
                    throw new GameStatCorrectionValidationException("Goal scorers and assists must be different players.");
            }
            foreach (var penalty in request.Penalties)
            {
                ValidateClock(penalty.Period, penalty.TimeInPeriod, "Penalty");
                if (penalty.TeamId == Guid.Empty || penalty.PlayerId == Guid.Empty)
                    throw new GameStatCorrectionValidationException("Every penalty requires a team and player.");
                if (string.IsNullOrWhiteSpace(penalty.Infraction) || penalty.Infraction.Trim().Length > 100)
                    throw new GameStatCorrectionValidationException("Every penalty requires an infraction of 100 characters or fewer.");
                if (penalty.DurationMinutes < 0 || penalty.DurationMinutes > 60)
                    throw new GameStatCorrectionValidationException("Penalty duration must be between 0 and 60 minutes.");
                if (!string.IsNullOrWhiteSpace(penalty.GoalPenaltyDisposition) &&
                    penalty.GoalPenaltyDisposition != "NoTimeServedDueToGoal" &&
                    penalty.GoalPenaltyDisposition != "ServedNormally")
                    throw new GameStatCorrectionValidationException("Penalty goal disposition is not supported.");
            }
            foreach (var goalie in request.Goalies)
            {
                if (goalie.TeamId == Guid.Empty || string.IsNullOrWhiteSpace(goalie.GoalieName))
                    throw new GameStatCorrectionValidationException("Every goalie summary requires a team and goalie name.");
                ValidateShots(goalie.ShotsAgainstByPeriod, "Goalie");
                if (goalie.TimeInNetSeconds < 0)
                    throw new GameStatCorrectionValidationException("Goalie time cannot be negative.");
            }
        }

        private static void ValidateParticipants(
            UpdateGameStatCorrectionRequest request,
            GameRow game,
            IReadOnlyCollection<PlayerTeamRow> playerTeams)
        {
            var teams = new HashSet<Guid> { game.HomeTeamId, game.AwayTeamId };
            foreach (var goal in request.Goals)
            {
                if (!teams.Contains(goal.TeamId)) throw new GameStatCorrectionValidationException("A goal uses a team that is not in this game.");
                ValidatePlayerTeam(goal.ScorerId, goal.TeamId, playerTeams, "Goal scorer");
                if (goal.Assist1Id.HasValue) ValidatePlayerTeam(goal.Assist1Id.Value, goal.TeamId, playerTeams, "First assist");
                if (goal.Assist2Id.HasValue) ValidatePlayerTeam(goal.Assist2Id.Value, goal.TeamId, playerTeams, "Second assist");
            }
            foreach (var penalty in request.Penalties)
            {
                if (!teams.Contains(penalty.TeamId)) throw new GameStatCorrectionValidationException("A penalty uses a team that is not in this game.");
                ValidatePlayerTeam(penalty.PlayerId, penalty.TeamId, playerTeams, "Penalty player");
            }
            foreach (var goalie in request.Goalies)
            {
                if (!teams.Contains(goalie.TeamId)) throw new GameStatCorrectionValidationException("A goalie summary uses a team that is not in this game.");
            }
        }

        private static void ValidateShotsAgainstGoals(UpdateGameStatCorrectionRequest request, GameRow game)
        {
            foreach (var entry in new[]
            {
                (game.HomeTeamId, request.HomeShots, "Home"),
                (game.AwayTeamId, request.AwayShots, "Away")
            })
            {
                var counts = request.Goals.Where(x => x.TeamId == entry.Item1)
                    .GroupBy(x => x.Period).ToDictionary(x => x.Key, x => x.Count());
                var shots = new[] { entry.Item2.P1, entry.Item2.P2, entry.Item2.P3, entry.Item2.OT };
                for (var period = 1; period <= 4; period++)
                {
                    if (shots[period - 1] < counts.GetValueOrDefault(period))
                    {
                        throw new GameStatCorrectionValidationException(
                            $"{entry.Item3} period {period} shots cannot be lower than goals.");
                    }
                }
            }
        }

        private static void ValidateEventIds(IEnumerable<Guid?> submittedIds, HashSet<Guid> currentIds, string label)
        {
            var supplied = submittedIds.Where(x => x.HasValue).Select(x => x!.Value).ToList();
            if (supplied.Count != supplied.Distinct().Count() || supplied.Any(id => !currentIds.Contains(id)))
            {
                throw new GameStatCorrectionConflictException($"The submitted {label} list is stale. Reload before saving.");
            }
        }

        private static void ValidatePlayerTeam(Guid playerId, Guid teamId, IEnumerable<PlayerTeamRow> teams, string label)
        {
            if (!teams.Any(x => x.PlayerId == playerId && x.TeamId == teamId))
            {
                throw new GameStatCorrectionValidationException($"{label} is not on the selected team roster.");
            }
        }

        private static void ValidateClock(int period, string time, string label)
        {
            if (period < 1 || period > 4 || string.IsNullOrWhiteSpace(time) || !TimePattern.IsMatch(time.Trim()))
                throw new GameStatCorrectionValidationException($"{label} period/time is invalid.");
        }

        private static void ValidateShots(GameStatPeriodShotsResponse shots, string label)
        {
            if (new[] { shots.P1, shots.P2, shots.P3, shots.OT }.Any(value => value < 0 || value > 200))
                throw new GameStatCorrectionValidationException($"{label} shots must be between 0 and 200 per period.");
        }

        private static List<string> NormalizeRecipients(IReadOnlyList<string>? recipients)
        {
            var normalized = (recipients ?? Array.Empty<string>())
                .Where(x => !string.IsNullOrWhiteSpace(x))
                .Select(x => x.Trim().ToLowerInvariant())
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            if (normalized.Count == 0)
                throw new GameStatCorrectionValidationException("At least one scoresheet recipient is required.");
            foreach (var address in normalized)
            {
                try
                {
                    var parsed = new MailAddress(address);
                    if (!string.Equals(parsed.Address, address, StringComparison.OrdinalIgnoreCase))
                        throw new FormatException();
                }
                catch (FormatException)
                {
                    throw new GameStatCorrectionValidationException($"Invalid recipient email: {address}");
                }
            }
            return normalized;
        }

        private static List<string> ParseRecipients(string? json)
        {
            if (string.IsNullOrWhiteSpace(json)) return new List<string>();
            try
            {
                return JsonSerializer.Deserialize<List<string>>(json) ?? new List<string>();
            }
            catch (JsonException)
            {
                return new List<string>();
            }
        }

        private static List<string> ExtractEmails(string? notes)
        {
            if (string.IsNullOrWhiteSpace(notes)) return new List<string>();
            var recipientText = string.Join(
                " ",
                notes.Split(new[] { "\r\n", "\n" }, StringSplitOptions.None)
                    .Where(line => line.TrimStart().StartsWith("Recipients:", StringComparison.OrdinalIgnoreCase)));
            return EmailPattern.Matches(recipientText).Select(match => match.Value.ToLowerInvariant())
                .Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        }

        private static IReadOnlyList<GameStatGoalieResponse> ParseGoalies(string? json, GameRow game)
        {
            if (string.IsNullOrWhiteSpace(json)) return Array.Empty<GameStatGoalieResponse>();
            try
            {
                using var doc = JsonDocument.Parse(json);
                if (doc.RootElement.ValueKind != JsonValueKind.Array) return Array.Empty<GameStatGoalieResponse>();
                var result = new List<GameStatGoalieResponse>();
                foreach (var item in doc.RootElement.EnumerateArray())
                {
                    var teamIdText = ReadString(item, "goalieTeamId");
                    var teamName = ReadString(item, "goalieTeamName") ?? string.Empty;
                    Guid teamId;
                    if (!Guid.TryParse(teamIdText, out teamId))
                    {
                        teamId = string.Equals(teamName, game.HomeTeamName, StringComparison.OrdinalIgnoreCase)
                            ? game.HomeTeamId : game.AwayTeamId;
                    }
                    var byPeriod = TryProperty(item, "shotsAgainstByPeriod");
                    var shots = new GameStatPeriodShotsResponse(
                        ReadInt(byPeriod.ValueKind == JsonValueKind.Object ? byPeriod : item, "p1"),
                        ReadInt(byPeriod.ValueKind == JsonValueKind.Object ? byPeriod : item, "p2"),
                        ReadInt(byPeriod.ValueKind == JsonValueKind.Object ? byPeriod : item, "p3"),
                        ReadInt(byPeriod.ValueKind == JsonValueKind.Object ? byPeriod : item, "ot"));
                    result.Add(new GameStatGoalieResponse(
                        teamId,
                        teamName,
                        ReadString(item, "goalieName") ?? string.Empty,
                        shots,
                        ReadInt(item, "timeInNetSeconds"),
                        ReadDecimal(item, "goalsAgainstEstimate"),
                        ReadDecimal(item, "savesEstimate"),
                        ReadDecimal(item, "savePctEstimate")));
                }
                return result;
            }
            catch (JsonException)
            {
                return Array.Empty<GameStatGoalieResponse>();
            }
        }

        private static JsonElement TryProperty(JsonElement element, string name)
        {
            if (element.ValueKind != JsonValueKind.Object)
            {
                return default;
            }
            if (element.TryGetProperty(name, out var value))
            {
                return value;
            }
            foreach (var property in element.EnumerateObject())
            {
                if (string.Equals(property.Name, name, StringComparison.OrdinalIgnoreCase))
                {
                    return property.Value;
                }
            }
            return default;
        }

        private static string? ReadString(JsonElement element, string name)
        {
            var value = TryProperty(element, name);
            return value.ValueKind == JsonValueKind.String ? value.GetString() : null;
        }

        private static int ReadInt(JsonElement element, string name)
        {
            var value = TryProperty(element, name);
            if (value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var number))
            {
                return number;
            }
            return value.ValueKind == JsonValueKind.String
                && int.TryParse(value.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var parsed)
                    ? parsed
                    : 0;
        }

        private static decimal ReadDecimal(JsonElement element, string name)
        {
            var value = TryProperty(element, name);
            if (value.ValueKind == JsonValueKind.Number && value.TryGetDecimal(out var number))
            {
                return number;
            }
            return value.ValueKind == JsonValueKind.String
                && decimal.TryParse(value.GetString(), NumberStyles.Any, CultureInfo.InvariantCulture, out var parsed)
                    ? parsed
                    : 0;
        }
        private static string ReadSummary(string json)
        {
            try
            {
                var values = JsonSerializer.Deserialize<List<string>>(json);
                return values == null ? string.Empty : string.Join(" ", values);
            }
            catch (JsonException)
            {
                return string.Empty;
            }
        }

        private static List<string> BuildChangeSummary(CorrectionState before, CorrectionState after, GameRow game)
        {
            var changes = new List<string>();
            var oldHome = before.Goals.Count(x => x.TeamId == game.HomeTeamId);
            var oldAway = before.Goals.Count(x => x.TeamId == game.AwayTeamId);
            var newHome = after.Goals.Count(x => x.TeamId == game.HomeTeamId);
            var newAway = after.Goals.Count(x => x.TeamId == game.AwayTeamId);
            if (oldHome != newHome || oldAway != newAway)
                changes.Add($"Final score changed from {game.AwayTeamName} {oldAway} - {game.HomeTeamName} {oldHome} to {game.AwayTeamName} {newAway} - {game.HomeTeamName} {newHome}.");
            AddCountChange(changes, "goal", before.Goals.Count, after.Goals.Count);
            AddCountChange(changes, "penalty", before.Penalties.Count, after.Penalties.Count);
            if (before.Goals.Count == after.Goals.Count &&
                !JsonSerializer.Serialize(before.Goals).Equals(JsonSerializer.Serialize(after.Goals), StringComparison.Ordinal))
                changes.Add("Goal details were updated.");
            if (before.Penalties.Count == after.Penalties.Count &&
                !JsonSerializer.Serialize(before.Penalties).Equals(JsonSerializer.Serialize(after.Penalties), StringComparison.Ordinal))
                changes.Add("Penalty details were updated.");
            if (!Equals(before.HomeShots, after.HomeShots) || !Equals(before.AwayShots, after.AwayShots))
                changes.Add("Team shot totals were updated.");
            if (!JsonSerializer.Serialize(before.Goalies).Equals(JsonSerializer.Serialize(after.Goalies), StringComparison.Ordinal))
                changes.Add("Goalie statistics were updated.");
            if (changes.Count == 0) changes.Add("Recorded game statistics were corrected.");
            return changes;
        }

        private static void AddCountChange(List<string> changes, string label, int before, int after)
        {
            if (before != after)
                changes.Add($"{char.ToUpperInvariant(label[0]) + label.Substring(1)} count changed from {before} to {after}.");
        }

        private static string NormalizeStrength(string? value) => (value ?? string.Empty).Trim().ToUpperInvariant() switch
        {
            "POWER PLAY" or "PP" => "PP",
            "SHORT HANDED" or "SHORTHANDED" or "SH" => "SH",
            "EMPTY NET" or "EN" => "EN",
            "PENALTY SHOT" or "PS" => "PS",
            _ => "EV"
        };
        private static int ShotTotal(GameStatPeriodShotsResponse shots) => shots.P1 + shots.P2 + shots.P3 + shots.OT;
        private static bool IsFinal(string? status) =>
            string.Equals(status, "Final", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(status, "Completed", StringComparison.OrdinalIgnoreCase);
        private static string? CleanNullable(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
        private static void EnsureOpen(IDbConnection connection)
        {
            if (connection.State != ConnectionState.Open) connection.Open();
        }
        private static CommandDefinition Command(
            string sql,
            object? parameters = null,
            IDbTransaction? transaction = null,
            CancellationToken cancellationToken = default) =>
            new CommandDefinition(sql, parameters, transaction, cancellationToken: cancellationToken);

        private sealed record CorrectionState(
            IReadOnlyList<GameStatGoalResponse> Goals,
            IReadOnlyList<GameStatPenaltyResponse> Penalties,
            GameStatPeriodShotsResponse HomeShots,
            GameStatPeriodShotsResponse AwayShots,
            IReadOnlyList<GameStatGoalieResponse> Goalies);
        private sealed class GameRow
        {
            public Guid GameId { get; set; }
            public string? Status { get; set; }
            public DateTime GameDateTime { get; set; }
            public Guid HomeTeamId { get; set; }
            public string? HomeTeamName { get; set; }
            public Guid AwayTeamId { get; set; }
            public string? AwayTeamName { get; set; }
            public string? Notes { get; set; }
        }
        private sealed class SnapshotRow
        {
            public int? HomeShotsP1 { get; set; }
            public int? HomeShotsP2 { get; set; }
            public int? HomeShotsP3 { get; set; }
            public int? HomeShotsOT { get; set; }
            public int? AwayShotsP1 { get; set; }
            public int? AwayShotsP2 { get; set; }
            public int? AwayShotsP3 { get; set; }
            public int? AwayShotsOT { get; set; }
            public string? GoalieSummaryJson { get; set; }
        }
        private sealed class PlayerTeamRow
        {
            public Guid PlayerId { get; set; }
            public Guid TeamId { get; set; }
        }
        private sealed class CorrectionHistoryRow
        {
            public Guid CorrectionId { get; set; }
            public int Revision { get; set; }
            public string? ActorName { get; set; }
            public string Reason { get; set; } = string.Empty;
            public string ChangeSummaryJson { get; set; } = "[]";
            public string NotificationStatus { get; set; } = string.Empty;
            public string? NotificationError { get; set; }
            public DateTime CreatedAtUtc { get; set; }
        }
        private sealed class RetryRow
        {
            public Guid CorrectionId { get; set; }
            public int Revision { get; set; }
            public int LatestRevision { get; set; }
            public string Reason { get; set; } = string.Empty;
            public DateTime GameDateTime { get; set; }
            public string HomeTeamName { get; set; } = string.Empty;
            public string AwayTeamName { get; set; } = string.Empty;
            public string? GameNotes { get; set; }
            public string? RecipientsJson { get; set; }
            public string? OriginalRecipientsJson { get; set; }
        }
    }
}

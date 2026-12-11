using System;
using System.Collections.Generic;

namespace TipInAPI.DTOs
{
    /// <summary>A player available when correcting a finalized game.</summary>
    public sealed record GameStatPlayerResponse(
        Guid PlayerId,
        Guid TeamId,
        string PlayerName,
        int? JerseyNumber,
        bool IsGoalie);

    /// <summary>A goal in a finalized game correction.</summary>
    public sealed record GameStatGoalResponse(
        Guid? EventId,
        Guid TeamId,
        Guid ScorerId,
        Guid? Assist1Id,
        Guid? Assist2Id,
        int Period,
        string TimeInPeriod,
        string Strength);

    /// <summary>A penalty in a finalized game correction.</summary>
    public sealed record GameStatPenaltyResponse(
        Guid? EventId,
        Guid TeamId,
        Guid PlayerId,
        string Infraction,
        int DurationMinutes,
        string PenaltyType,
        int Period,
        string TimeInPeriod,
        string? Notes,
        string? SuspensionBehavior,
        bool RequiresRefereeNotes,
        bool ReviewRequired,
        string? GoalPenaltyDisposition,
        string? RelatedGoalClientEventId);

    /// <summary>Period shot totals for a team.</summary>
    public sealed record GameStatPeriodShotsResponse(int P1, int P2, int P3, int OT);

    /// <summary>A goalie summary in a finalized game correction.</summary>
    public sealed record GameStatGoalieResponse(
        Guid TeamId,
        string TeamName,
        string GoalieName,
        GameStatPeriodShotsResponse ShotsAgainstByPeriod,
        int TimeInNetSeconds,
        decimal GoalsAgainstEstimate,
        decimal SavesEstimate,
        decimal SavePctEstimate);

    /// <summary>A prior finalized game correction.</summary>
    public sealed record GameStatCorrectionHistoryResponse(
        Guid CorrectionId,
        int Revision,
        string ActorName,
        string Reason,
        string ChangeSummary,
        string NotificationStatus,
        string? NotificationError,
        DateTimeOffset CreatedAtUtc);

    /// <summary>Data required to edit finalized game statistics.</summary>
    public sealed record GameStatCorrectionEditorResponse(
        Guid GameId,
        string Status,
        DateTimeOffset GameDateTime,
        Guid HomeTeamId,
        string HomeTeamName,
        Guid AwayTeamId,
        string AwayTeamName,
        int Revision,
        IReadOnlyList<GameStatPlayerResponse> Players,
        IReadOnlyList<GameStatGoalResponse> Goals,
        IReadOnlyList<GameStatPenaltyResponse> Penalties,
        GameStatPeriodShotsResponse HomeShots,
        GameStatPeriodShotsResponse AwayShots,
        IReadOnlyList<GameStatGoalieResponse> Goalies,
        IReadOnlyList<string> Recipients,
        bool RecipientHistoryAvailable,
        IReadOnlyList<GameStatCorrectionHistoryResponse> Corrections);

    /// <summary>Payload for replacing the official statistics of a finalized game.</summary>
    public sealed record UpdateGameStatCorrectionRequest
    {
        public required int ExpectedRevision { get; init; }
        public required string Reason { get; init; }
        public required IReadOnlyList<GameStatGoalResponse> Goals { get; init; }
        public required IReadOnlyList<GameStatPenaltyResponse> Penalties { get; init; }
        public required GameStatPeriodShotsResponse HomeShots { get; init; }
        public required GameStatPeriodShotsResponse AwayShots { get; init; }
        public required IReadOnlyList<GameStatGoalieResponse> Goalies { get; init; }
    }

    /// <summary>Recipients for a saved corrected scoresheet.</summary>
    public sealed record SendGameStatCorrectionEmailRequest
    {
        public required IReadOnlyList<string> Recipients { get; init; }
    }

    /// <summary>Result of saving a finalized game statistic correction.</summary>
    public sealed record GameStatCorrectionResultResponse(
        Guid CorrectionId,
        int Revision,
        int HomeGoals,
        int AwayGoals,
        bool EmailRequested,
        bool EmailSent,
        string? EmailError);

    /// <summary>Result of retrying a corrected scoresheet notification.</summary>
    public sealed record GameStatCorrectionEmailResultResponse(
        Guid CorrectionId,
        bool EmailSent,
        string? EmailError);
}

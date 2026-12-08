using System;
using System.Collections.Generic;

namespace TipInAPI.DTOs
{
    /// <summary>One player row submitted for a multi-team roster import.</summary>
    public sealed record PlayerImportRowRequest
    {
        public string FullName { get; init; } = string.Empty;
        public string? Position { get; init; }
        public int? JerseyNumber { get; init; }
        public int? Grade { get; init; }
        public List<Guid>? TeamIds { get; init; }
    }

    /// <summary>Payload for previewing or applying a player import to multiple teams.</summary>
    public sealed record PlayerImportRequest
    {
        public List<Guid> TeamIds { get; init; } = new();
        public List<PlayerImportRowRequest> Players { get; init; } = new();
    }

    /// <summary>Describes how one imported player row will be handled.</summary>
    public sealed record PlayerImportPreviewRowResponse(
        int LineNumber,
        string FullName,
        string Status,
        Guid? PlayerId,
        IReadOnlyList<Guid> SelectedTeamIds,
        IReadOnlyList<Guid> ExistingTeamIds,
        IReadOnlyList<Guid> MissingTeamIds,
        string Message);

    /// <summary>Summarizes a multi-team player import before any data is changed.</summary>
    public sealed record PlayerImportPreviewResponse(
        Guid OrganizationId,
        IReadOnlyList<Guid> TeamIds,
        IReadOnlyList<PlayerImportPreviewRowResponse> Players,
        int NewPlayerCount,
        int ExistingPlayerCount,
        int AssignmentCount,
        int AlreadyAssignedCount,
        int BlockingIssueCount,
        bool CanImport);

    /// <summary>Describes the result for one player in a completed multi-team import.</summary>
    public sealed record PlayerImportResultRowResponse(
        int LineNumber,
        string FullName,
        Guid PlayerId,
        bool PlayerCreated,
        int AssignmentsAdded,
        int AssignmentsSkipped);

    /// <summary>Summarizes a completed multi-team player import.</summary>
    public sealed record PlayerImportResultResponse(
        Guid OrganizationId,
        IReadOnlyList<Guid> TeamIds,
        IReadOnlyList<PlayerImportResultRowResponse> Players,
        int PlayersCreated,
        int ExistingPlayersMatched,
        int AssignmentsAdded,
        int AssignmentsSkipped);

    /// <summary>Payload for assigning existing players to one or more teams.</summary>
    public sealed record PlayerTeamAssignmentRequest
    {
        public List<Guid> PlayerIds { get; init; } = new();
        public List<Guid> TeamIds { get; init; } = new();
    }

    /// <summary>Summarizes additive team assignments for existing players.</summary>
    public sealed record PlayerTeamAssignmentResponse(
        int PlayerCount,
        int AssignmentsAdded,
        int AssignmentsSkipped);
}

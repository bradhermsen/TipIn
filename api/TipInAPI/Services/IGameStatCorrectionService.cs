using System;
using System.Threading;
using System.Threading.Tasks;
using TipInAPI.DTOs;

namespace TipInAPI.Services
{
    public interface IGameStatCorrectionService
    {
        Task<GameStatCorrectionEditorResponse?> GetEditorAsync(Guid gameId, CancellationToken cancellationToken);
        Task<GameStatCorrectionResultResponse> ApplyAsync(
            Guid gameId,
            Guid actorUserId,
            UpdateGameStatCorrectionRequest request,
            CancellationToken cancellationToken);
        Task<GameStatCorrectionEmailResultResponse> RetryEmailAsync(
            Guid gameId,
            Guid correctionId,
            Guid actorUserId,
            CancellationToken cancellationToken);
    }

    public sealed class GameStatCorrectionValidationException : Exception
    {
        public GameStatCorrectionValidationException(string message) : base(message) { }
    }

    public sealed class GameStatCorrectionConflictException : Exception
    {
        public GameStatCorrectionConflictException(string message) : base(message) { }
    }
}

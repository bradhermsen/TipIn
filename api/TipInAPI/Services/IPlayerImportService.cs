using System.Threading;
using System.Threading.Tasks;
using TipInAPI.DTOs;

namespace TipInAPI.Services
{
    public interface IPlayerImportService
    {
        Task<PlayerImportPreviewResponse> PreviewAsync(
            PlayerImportRequest request,
            CancellationToken cancellationToken);

        Task<PlayerImportResultResponse> ImportAsync(
            PlayerImportRequest request,
            CancellationToken cancellationToken);

        Task<PlayerTeamAssignmentResponse> AssignPlayersAsync(
            PlayerTeamAssignmentRequest request,
            CancellationToken cancellationToken);
    }
}

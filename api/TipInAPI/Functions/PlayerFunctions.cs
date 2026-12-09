using System;
using System.Collections.Generic;
using System.Linq;
using System.Net;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Azure.Functions.Worker;
using Microsoft.Azure.Functions.Worker.Http;
using TipInAPI.DTOs;
using TipInAPI.Services;
using TipInAPI.Infrastructure.Authorization;

namespace TipInAPI.Functions
{
    public class PlayersFunctions
    {
        private readonly IPlayersService _service;
        private readonly IAuthorizationService _authorizationService;
        private readonly ITeamAuthorizationService _teamAuthorizationService;
        private readonly ICoachTeamsService _coachTeamsService;
        private readonly IPlayerImportService _playerImportService;

        public PlayersFunctions(
            IPlayersService service,
            IAuthorizationService authorizationService,
            ITeamAuthorizationService teamAuthorizationService,
            ICoachTeamsService coachTeamsService,
            IPlayerImportService playerImportService)
        {
            _service = service;
            _authorizationService = authorizationService;
            _teamAuthorizationService = teamAuthorizationService;
            _coachTeamsService = coachTeamsService;
            _playerImportService = playerImportService;
        }

        private static bool IsTeamScopedRole(string role) =>
            role == "Coach" || role == "TeamManager";

        // =========================================================
        // GET ALL PLAYERS (DTO VERSION)
        // =========================================================
        [Function("GetPlayersDto")]
        public async Task<HttpResponseData> GetPlayersDto(
            [HttpTrigger(AuthorizationLevel.Anonymous, "get", Route = "players/dto")] HttpRequestData req)
        {
            // Validate authorization
            var token = AuthorizationHelper.ExtractBearerToken(req);
            if (string.IsNullOrEmpty(token))
                return await AuthorizationHelper.UnauthorizedResponse(req, "No authorization token provided");

            var (isValid, userId, role) = _authorizationService.ValidateToken(token);
            if (!isValid)
                return await AuthorizationHelper.UnauthorizedResponse(req, "Invalid or expired token");

            // SuperAdmin bypass - full access to all players
            if (role == "SuperAdmin")
            {
                var players = await _service.GetAllDtosAsync();
                var res = req.CreateResponse(HttpStatusCode.OK);
                await res.WriteAsJsonAsync(players);
                return res;
            }

            // Other roles can view their assigned players
            if (!_authorizationService.HasAnyRole(role, "OrgAdmin", "TeamManager", "Coach", "Viewer"))
                return await AuthorizationHelper.ForbiddenResponse(req, "Insufficient permissions to view players");

            var allPlayers = await _service.GetAllDtosAsync();

            // Coaches and team managers only see players on their assigned teams
            if (IsTeamScopedRole(role))
            {
                var assigned = await _teamAuthorizationService.GetAssignedTeamIdsAsync(Guid.Parse(userId), _coachTeamsService);
                allPlayers = allPlayers
                    .Where(p => p.Teams.Any(t => assigned.Contains(t.TeamId)))
                    .Select(p =>
                    {
                        p.Teams = p.Teams.Where(t => assigned.Contains(t.TeamId)).ToList();
                        return p;
                    })
                    .ToList();
            }

            var response = req.CreateResponse(HttpStatusCode.OK);
            await response.WriteAsJsonAsync(allPlayers);
            return response;
        }

        // =========================================================
        // GET PLAYER BY ID
        // =========================================================
        // GET PLAYER BY ID
        // =========================================================
        [Function("GetPlayerById")]
        public async Task<HttpResponseData> GetPlayerById(
            [HttpTrigger(AuthorizationLevel.Anonymous, "get", Route = "players/{id:guid}")] HttpRequestData req,
            Guid id)
        {
            // Validate authorization
            var token = AuthorizationHelper.ExtractBearerToken(req);
            if (string.IsNullOrEmpty(token))
                return await AuthorizationHelper.UnauthorizedResponse(req, "No authorization token provided");

            var (isValid, userId, role) = _authorizationService.ValidateToken(token);
            if (!isValid)
                return await AuthorizationHelper.UnauthorizedResponse(req, "Invalid or expired token");

            // SuperAdmin bypass - full access
            if (role == "SuperAdmin")
            {
                var player = await _service.GetByIdAsync(id);
                if (player == null)
                {
                    var notFound = req.CreateResponse(HttpStatusCode.NotFound);
                    await notFound.WriteStringAsync("Player not found");
                    return notFound;
                }
                var res = req.CreateResponse(HttpStatusCode.OK);
                await res.WriteAsJsonAsync(player);
                return res;
            }

            // Other roles can view their assigned players
            if (!_authorizationService.HasAnyRole(role, "OrgAdmin", "TeamManager", "Coach", "Viewer"))
                return await AuthorizationHelper.ForbiddenResponse(req, "Insufficient permissions to view player details");

            var playerData = await _service.GetByIdAsync(id);
            if (playerData == null)
            {
                var notFound = req.CreateResponse(HttpStatusCode.NotFound);
                await notFound.WriteStringAsync("Player not found");
                return notFound;
            }

            if (IsTeamScopedRole(role))
            {
                var assigned = await _teamAuthorizationService.GetAssignedTeamIdsAsync(Guid.Parse(userId), _coachTeamsService);
                if (!playerData.Teams.Any(t => assigned.Contains(t.TeamId)))
                {
                    // Same response as a missing player so IDs cannot be probed
                    var hidden = req.CreateResponse(HttpStatusCode.NotFound);
                    await hidden.WriteStringAsync("Player not found");
                    return hidden;
                }
                playerData.Teams = playerData.Teams.Where(t => assigned.Contains(t.TeamId)).ToList();
            }

            var response = req.CreateResponse(HttpStatusCode.OK);
            await response.WriteAsJsonAsync(playerData);
            return response;
        }

        // =========================================================
        // CREATE PLAYER
        // =========================================================
        [Function("CreatePlayer")]
        public async Task<HttpResponseData> CreatePlayer(
            [HttpTrigger(AuthorizationLevel.Anonymous, "post", Route = "players")] HttpRequestData req)
        {
            // Validate authorization
            var token = AuthorizationHelper.ExtractBearerToken(req);
            if (string.IsNullOrEmpty(token))
                return await AuthorizationHelper.UnauthorizedResponse(req, "No authorization token provided");

            var (isValid, userId, role) = _authorizationService.ValidateToken(token);
            if (!isValid)
                return await AuthorizationHelper.UnauthorizedResponse(req, "Invalid or expired token");

            // Only SuperAdmin and OrgAdmin can create players
            if (!_authorizationService.HasAnyRole(role, "SuperAdmin", "OrgAdmin"))
                return await AuthorizationHelper.ForbiddenResponse(req, "Only SuperAdmin or OrgAdmin can create players");

            var dto = await req.ReadFromJsonAsync<CreatePlayerDto>();

            if (dto == null)
            {
                var bad = req.CreateResponse(HttpStatusCode.BadRequest);
                await bad.WriteStringAsync("Invalid payload");
                return bad;
            }

            var id = await _service.CreateAsync(dto);

            var res = req.CreateResponse(HttpStatusCode.Created);
            await res.WriteAsJsonAsync(new { id });
            return res;
        }

        [Function("PreviewPlayerImport")]
        public async Task<HttpResponseData> PreviewPlayerImport(
            [HttpTrigger(AuthorizationLevel.Anonymous, "post", Route = "players/import-preview")] HttpRequestData req,
            CancellationToken cancellationToken)
        {
            var authorization = await AuthorizePlayerImportAsync(req);
            if (authorization.Error != null)
                return authorization.Error;

            var request = await req.ReadFromJsonAsync<PlayerImportRequest>();
            if (request == null)
                return await WriteImportErrorAsync(req, HttpStatusCode.BadRequest, "Invalid import payload.");

            var teamError = await AuthorizeImportTeamsAsync(
                req,
                authorization.UserId!.Value,
                authorization.Role!,
                request.TeamIds);
            if (teamError != null)
                return teamError;

            try
            {
                var preview = await _playerImportService.PreviewAsync(request, cancellationToken);
                var response = req.CreateResponse();
                await response.WriteAsJsonAsync(preview, HttpStatusCode.OK);
                return response;
            }
            catch (ArgumentException ex)
            {
                return await WriteImportErrorAsync(req, HttpStatusCode.BadRequest, ex.Message);
            }
        }

        [Function("ImportPlayersToTeams")]
        public async Task<HttpResponseData> ImportPlayersToTeams(
            [HttpTrigger(AuthorizationLevel.Anonymous, "post", Route = "players/import")] HttpRequestData req,
            CancellationToken cancellationToken)
        {
            var authorization = await AuthorizePlayerImportAsync(req);
            if (authorization.Error != null)
                return authorization.Error;

            var request = await req.ReadFromJsonAsync<PlayerImportRequest>();
            if (request == null)
                return await WriteImportErrorAsync(req, HttpStatusCode.BadRequest, "Invalid import payload.");

            var teamError = await AuthorizeImportTeamsAsync(
                req,
                authorization.UserId!.Value,
                authorization.Role!,
                request.TeamIds);
            if (teamError != null)
                return teamError;

            try
            {
                var result = await _playerImportService.ImportAsync(request, cancellationToken);
                var response = req.CreateResponse();
                await response.WriteAsJsonAsync(result, HttpStatusCode.OK);
                return response;
            }
            catch (ArgumentException ex)
            {
                return await WriteImportErrorAsync(req, HttpStatusCode.BadRequest, ex.Message);
            }
            catch (InvalidOperationException ex)
            {
                return await WriteImportErrorAsync(req, HttpStatusCode.Conflict, ex.Message);
            }
        }

        [Function("AssignPlayersToTeams")]
        public async Task<HttpResponseData> AssignPlayersToTeams(
            [HttpTrigger(AuthorizationLevel.Anonymous, "post", Route = "players/team-assignments")] HttpRequestData req,
            CancellationToken cancellationToken)
        {
            var authorization = await AuthorizePlayerImportAsync(req);
            if (authorization.Error != null)
                return authorization.Error;

            var request = await req.ReadFromJsonAsync<PlayerTeamAssignmentRequest>();
            if (request == null)
                return await WriteImportErrorAsync(req, HttpStatusCode.BadRequest, "Invalid assignment payload.");

            var teamError = await AuthorizeImportTeamsAsync(
                req,
                authorization.UserId!.Value,
                authorization.Role!,
                request.TeamIds);
            if (teamError != null)
                return teamError;

            try
            {
                var result = await _playerImportService.AssignPlayersAsync(request, cancellationToken);
                var response = req.CreateResponse();
                await response.WriteAsJsonAsync(result, HttpStatusCode.OK);
                return response;
            }
            catch (ArgumentException ex)
            {
                return await WriteImportErrorAsync(req, HttpStatusCode.BadRequest, ex.Message);
            }
        }

        private async Task<(Guid? UserId, string? Role, HttpResponseData? Error)> AuthorizePlayerImportAsync(
            HttpRequestData req)
        {
            var token = AuthorizationHelper.ExtractBearerToken(req);
            if (string.IsNullOrEmpty(token))
            {
                return (
                    null,
                    null,
                    await AuthorizationHelper.UnauthorizedResponse(req, "No authorization token provided"));
            }

            var (isValid, userId, role) = _authorizationService.ValidateToken(token);
            if (!isValid || !Guid.TryParse(userId, out var parsedUserId))
            {
                return (
                    null,
                    null,
                    await AuthorizationHelper.UnauthorizedResponse(req, "Invalid or expired token"));
            }

            if (!_authorizationService.HasAnyRole(role, "SuperAdmin", "OrgAdmin"))
            {
                return (
                    null,
                    null,
                    await AuthorizationHelper.ForbiddenResponse(
                        req,
                        "Only SuperAdmin or OrgAdmin can import players"));
            }

            return (parsedUserId, role, null);
        }

        private async Task<HttpResponseData?> AuthorizeImportTeamsAsync(
            HttpRequestData req,
            Guid userId,
            string role,
            IEnumerable<Guid>? teamIds)
        {
            var distinctTeamIds = (teamIds ?? Enumerable.Empty<Guid>())
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToArray();

            if (distinctTeamIds.Length == 0)
                return await WriteImportErrorAsync(req, HttpStatusCode.BadRequest, "At least one destination team is required.");

            foreach (var teamId in distinctTeamIds)
            {
                if (!await _teamAuthorizationService.CanAdminAccessTeamAsync(userId, role, teamId))
                {
                    return await AuthorizationHelper.ForbiddenResponse(
                        req,
                        "You can only import players into teams in your organization");
                }
            }

            return null;
        }

        private static async Task<HttpResponseData> WriteImportErrorAsync(
            HttpRequestData req,
            HttpStatusCode status,
            string message)
        {
            var response = req.CreateResponse();
            await response.WriteAsJsonAsync(new { error = message }, status);
            return response;
        }

        // =========================================================
        // UPDATE PLAYER
        // =========================================================
        [Function("UpdatePlayer")]
        public async Task<HttpResponseData> UpdatePlayer(
            [HttpTrigger(AuthorizationLevel.Anonymous, "put", Route = "players/{id:guid}")] HttpRequestData req,
            Guid id)
        {
            // Validate authorization
            var token = AuthorizationHelper.ExtractBearerToken(req);
            if (string.IsNullOrEmpty(token))
                return await AuthorizationHelper.UnauthorizedResponse(req, "No authorization token provided");

            var (isValid, userId, role) = _authorizationService.ValidateToken(token);
            if (!isValid)
                return await AuthorizationHelper.UnauthorizedResponse(req, "Invalid or expired token");

            // Only SuperAdmin, OrgAdmin, Coach, and TeamManager can update players
            if (!_authorizationService.HasAnyRole(role, "SuperAdmin", "OrgAdmin", "Coach", "TeamManager"))
                return await AuthorizationHelper.ForbiddenResponse(req, "Insufficient permissions to update players");

            var dto = await req.ReadFromJsonAsync<UpdatePlayerDto>();

            if (dto == null)
            {
                var bad = req.CreateResponse(HttpStatusCode.BadRequest);
                await bad.WriteStringAsync("Invalid payload");
                return bad;
            }

            if (IsTeamScopedRole(role))
            {
                var existing = await _service.GetByIdAsync(id);
                var assigned = await _teamAuthorizationService.GetAssignedTeamIdsAsync(Guid.Parse(userId), _coachTeamsService);
                if (existing == null || !existing.Teams.Any(t => assigned.Contains(t.TeamId)))
                    return await AuthorizationHelper.ForbiddenResponse(req, "You can only update players on your assigned teams");

                // Coaches cannot move a player between organizations or rewrite team assignments
                dto.OrganizationId = existing.OrganizationId;
                dto.TeamIds = new List<Guid>();
            }

            try
            {
                await _service.UpdateAsync(id, dto);
                return req.CreateResponse(HttpStatusCode.NoContent);
            }
            catch (Exception ex)
            {
                var error = req.CreateResponse(HttpStatusCode.InternalServerError);
                await error.WriteAsJsonAsync(new { error = ex.Message, innerError = ex.InnerException?.Message });
                return error;
            }
        }

        // =========================================================
        // DELETE PLAYER
        // =========================================================
        [Function("DeletePlayer")]
        public async Task<HttpResponseData> DeletePlayer(
            [HttpTrigger(AuthorizationLevel.Anonymous, "delete", Route = "players/{id:guid}")] HttpRequestData req,
            Guid id)
        {
            // Validate authorization
            var token = AuthorizationHelper.ExtractBearerToken(req);
            if (string.IsNullOrEmpty(token))
                return await AuthorizationHelper.UnauthorizedResponse(req, "No authorization token provided");

            var (isValid, userId, role) = _authorizationService.ValidateToken(token);
            if (!isValid)
                return await AuthorizationHelper.UnauthorizedResponse(req, "Invalid or expired token");

            // Only SuperAdmin and OrgAdmin can delete players
            if (!_authorizationService.HasAnyRole(role, "SuperAdmin", "OrgAdmin"))
                return await AuthorizationHelper.ForbiddenResponse(req, "Only SuperAdmin or OrgAdmin can delete players");

            await _service.DeleteAsync(id);
            return req.CreateResponse(HttpStatusCode.NoContent);
        }
    }
}

using System;
using System.Collections.Generic;
using System.Net;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Azure.Functions.Worker;
using Microsoft.Azure.Functions.Worker.Http;
using TipInAPI.DTOs;
using TipInAPI.Infrastructure.Authorization;
using TipInAPI.Services;

namespace TipInAPI.Functions
{
    public sealed class GameStatCorrectionFunctions
    {
        private readonly IAuthorizationService _authorizationService;
        private readonly IGameStatCorrectionService _service;

        public GameStatCorrectionFunctions(
            IAuthorizationService authorizationService,
            IGameStatCorrectionService service)
        {
            _authorizationService = authorizationService;
            _service = service;
        }

        [Function("GetGameStatCorrectionEditor")]
        public async Task<HttpResponseData> GetEditor(
            [HttpTrigger(AuthorizationLevel.Anonymous, "get", Route = "games/{gameId:guid}/stat-correction")]
            HttpRequestData req,
            Guid gameId,
            CancellationToken cancellationToken)
        {
            var authorization = await AuthorizeSuperAdminAsync(req);
            if (authorization.Error != null) return authorization.Error;

            GameStatCorrectionEditorResponse? editor;
            try
            {
                editor = await _service.GetEditorAsync(gameId, cancellationToken);
                if (editor == null) return req.CreateResponse(HttpStatusCode.NotFound);
            }
            catch (GameStatCorrectionConflictException ex)
            {
                return await ErrorAsync(req, HttpStatusCode.Conflict, ex.Message);
            }

            var response = req.CreateResponse(HttpStatusCode.OK);
            await response.WriteAsJsonAsync(editor, HttpStatusCode.OK, cancellationToken);
            return response;
        }

        [Function("CreateGameStatCorrection")]
        public async Task<HttpResponseData> CreateCorrection(
            [HttpTrigger(AuthorizationLevel.Anonymous, "post", Route = "games/{gameId:guid}/stat-corrections")]
            HttpRequestData req,
            Guid gameId,
            CancellationToken cancellationToken)
        {
            var authorization = await AuthorizeSuperAdminAsync(req);
            if (authorization.Error != null) return authorization.Error;

            UpdateGameStatCorrectionRequest? payload;
            try
            {
                payload = await req.ReadFromJsonAsync<UpdateGameStatCorrectionRequest>(cancellationToken);
            }
            catch (Exception ex) when (ex is InvalidOperationException || ex is System.Text.Json.JsonException)
            {
                return await ErrorAsync(req, HttpStatusCode.BadRequest, "Invalid correction payload.");
            }
            if (payload == null)
                return await ErrorAsync(req, HttpStatusCode.BadRequest, "Correction details are required.");

            try
            {
                var result = await _service.ApplyAsync(
                    gameId, authorization.ActorUserId!.Value, payload, cancellationToken);
                var response = req.CreateResponse(HttpStatusCode.Created);
                response.Headers.Add("Location", $"/api/games/{gameId}/stat-correction");
                await response.WriteAsJsonAsync(result, HttpStatusCode.Created, cancellationToken);
                return response;
            }
            catch (GameStatCorrectionValidationException ex)
            {
                return await ErrorAsync(req, HttpStatusCode.BadRequest, ex.Message);
            }
            catch (GameStatCorrectionConflictException ex)
            {
                return await ErrorAsync(req, HttpStatusCode.Conflict, ex.Message);
            }
            catch (KeyNotFoundException)
            {
                return req.CreateResponse(HttpStatusCode.NotFound);
            }
        }

        [Function("SendGameStatCorrectionEmail")]
        public async Task<HttpResponseData> SendEmail(
            [HttpTrigger(AuthorizationLevel.Anonymous, "post", Route = "games/{gameId:guid}/stat-corrections/{correctionId:guid}/email")]
            HttpRequestData req,
            Guid gameId,
            Guid correctionId,
            CancellationToken cancellationToken)
        {
            var authorization = await AuthorizeSuperAdminAsync(req);
            if (authorization.Error != null) return authorization.Error;

            SendGameStatCorrectionEmailRequest? payload;
            try
            {
                payload = await req.ReadFromJsonAsync<SendGameStatCorrectionEmailRequest>(cancellationToken);
            }
            catch (Exception ex) when (ex is InvalidOperationException || ex is System.Text.Json.JsonException)
            {
                return await ErrorAsync(req, HttpStatusCode.BadRequest, "Invalid email payload.");
            }
            if (payload == null)
                return await ErrorAsync(req, HttpStatusCode.BadRequest, "Email recipients are required.");

            try
            {
                var result = await _service.SendEmailAsync(
                    gameId, correctionId, authorization.ActorUserId!.Value,
                    payload.Recipients, cancellationToken);
                var response = req.CreateResponse(HttpStatusCode.OK);
                await response.WriteAsJsonAsync(result, HttpStatusCode.OK, cancellationToken);
                return response;
            }
            catch (GameStatCorrectionValidationException ex)
            {
                return await ErrorAsync(req, HttpStatusCode.BadRequest, ex.Message);
            }
            catch (GameStatCorrectionConflictException ex)
            {
                return await ErrorAsync(req, HttpStatusCode.Conflict, ex.Message);
            }
            catch (KeyNotFoundException)
            {
                return req.CreateResponse(HttpStatusCode.NotFound);
            }
        }

        [Function("RetryGameStatCorrectionEmail")]
        public async Task<HttpResponseData> RetryEmail(
            [HttpTrigger(AuthorizationLevel.Anonymous, "post", Route = "games/{gameId:guid}/stat-corrections/{correctionId:guid}/retry-email")]
            HttpRequestData req,
            Guid gameId,
            Guid correctionId,
            CancellationToken cancellationToken)
        {
            var authorization = await AuthorizeSuperAdminAsync(req);
            if (authorization.Error != null) return authorization.Error;

            try
            {
                var result = await _service.RetryEmailAsync(
                    gameId, correctionId, authorization.ActorUserId!.Value, cancellationToken);
                var response = req.CreateResponse(HttpStatusCode.OK);
                await response.WriteAsJsonAsync(result, HttpStatusCode.OK, cancellationToken);
                return response;
            }
            catch (GameStatCorrectionValidationException ex)
            {
                return await ErrorAsync(req, HttpStatusCode.BadRequest, ex.Message);
            }
            catch (GameStatCorrectionConflictException ex)
            {
                return await ErrorAsync(req, HttpStatusCode.Conflict, ex.Message);
            }
            catch (KeyNotFoundException)
            {
                return req.CreateResponse(HttpStatusCode.NotFound);
            }
        }

        private async Task<(Guid? ActorUserId, HttpResponseData? Error)> AuthorizeSuperAdminAsync(HttpRequestData req)
        {
            var token = AuthorizationHelper.ExtractBearerToken(req);
            if (string.IsNullOrWhiteSpace(token))
                return (null, await AuthorizationHelper.UnauthorizedResponse(req, "No authorization token provided"));

            var (valid, userId, role) = _authorizationService.ValidateToken(token);
            if (!valid || !Guid.TryParse(userId, out var actorUserId))
                return (null, await AuthorizationHelper.UnauthorizedResponse(req, "Invalid or expired token"));
            if (!_authorizationService.HasAnyRole(role, "SuperAdmin"))
                return (null, await AuthorizationHelper.ForbiddenResponse(req, "Only SuperAdmin can correct finalized game statistics."));
            return (actorUserId, null);
        }

        private static async Task<HttpResponseData> ErrorAsync(
            HttpRequestData req,
            HttpStatusCode status,
            string message)
        {
            var response = req.CreateResponse(status);
            await response.WriteAsJsonAsync(new { error = message }, status);
            return response;
        }
    }
}

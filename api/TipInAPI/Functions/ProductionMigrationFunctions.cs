using System;
using System.Linq;
using System.Net;
using System.Threading.Tasks;
using Microsoft.Azure.Functions.Worker;
using Microsoft.Azure.Functions.Worker.Http;
using Microsoft.Data.SqlClient;
using Microsoft.Extensions.Configuration;

namespace TipInAPI.Functions
{
    public class ProductionMigrationFunctions
    {
        private readonly IConfiguration _configuration;

        public ProductionMigrationFunctions(IConfiguration configuration)
        {
            _configuration = configuration;
        }

        [Function("ApplyMediaOutletRecipientScopesMigration")]
        public async Task<HttpResponseData> ApplyMediaOutletRecipientScopesMigration(
            [HttpTrigger(
                AuthorizationLevel.Anonymous,
                "post",
                Route = "internal/one-time/media-recipient-scopes-20261213")]
            HttpRequestData req)
        {
            var authorization = req.Headers.TryGetValues("Authorization", out var values)
                ? values.FirstOrDefault()
                : null;
            if (string.IsNullOrWhiteSpace(authorization) ||
                !authorization.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase))
            {
                return req.CreateResponse(HttpStatusCode.Unauthorized);
            }

            var builder = new SqlConnectionStringBuilder(
                _configuration.GetConnectionString("DefaultConnection"));
            builder.Remove("User ID");
            builder.Remove("Password");
            builder.Remove("Authentication");
            builder.IntegratedSecurity = false;
            builder.Encrypt = true;
            builder.TrustServerCertificate = false;

            await using var connection = new SqlConnection(builder.ConnectionString)
            {
                AccessToken = authorization["Bearer ".Length..].Trim()
            };
            await connection.OpenAsync();

            const string sql = @"
                IF OBJECT_ID('dbo.EmailMediaOutletScopes', 'U') IS NULL
                BEGIN
                    CREATE TABLE dbo.EmailMediaOutletScopes
                    (
                        MediaOutletId UNIQUEIDENTIFIER NOT NULL
                            CONSTRAINT PK_EmailMediaOutletScopes PRIMARY KEY,
                        RecipientScope NVARCHAR(40) NOT NULL
                            CONSTRAINT DF_EmailMediaOutletScopes_RecipientScope DEFAULT 'GeneralVarsity'
                    );
                END;";

            await using var command = connection.CreateCommand();
            command.CommandText = sql;
            await command.ExecuteNonQueryAsync();

            var response = req.CreateResponse(HttpStatusCode.OK);
            await response.WriteAsJsonAsync(new { applied = true });
            return response;
        }
    }
}

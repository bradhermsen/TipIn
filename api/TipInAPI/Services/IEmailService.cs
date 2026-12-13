using System.Collections.Generic;
using System.Threading.Tasks;

namespace TipInAPI.Services
{
    public class EmailServerSettings
    {
        public bool Enabled { get; set; }
        public string SmtpHost { get; set; } = "localhost";
        public int SmtpPort { get; set; } = 1025;
        public bool UseSsl { get; set; }
        public string? Username { get; set; }
        public string? Password { get; set; }
        public string FromAddress { get; set; } = "no-reply@tipinscoring.local";
        public string FromName { get; set; } = "TipIn Scoring";
        public bool HasPassword => !string.IsNullOrWhiteSpace(Password);
    }

    public class EmailSendRequest
    {
        public List<string> To { get; set; } = new List<string>();
        public string Subject { get; set; } = string.Empty;
        public string BodyText { get; set; } = string.Empty;
        public string? BodyHtml { get; set; }
        public List<EmailAttachment> InlineImages { get; set; } = new List<EmailAttachment>();
        public List<EmailAttachment> Attachments { get; set; } = new List<EmailAttachment>();
    }

    public class MediaOutletRecipient
    {
        public string Name { get; set; } = string.Empty;
        public string Email { get; set; } = string.Empty;
        public string Scope { get; set; } = MediaOutletScopes.GeneralVarsity;
    }

    public static class MediaOutletScopes
    {
        public const string GeneralVarsity = "GeneralVarsity";
        public const string MshslBoysVarsity = "MshslBoysVarsity";

        public static bool IsSupported(string? scope) =>
            string.Equals(scope, GeneralVarsity, System.StringComparison.Ordinal) ||
            string.Equals(scope, MshslBoysVarsity, System.StringComparison.Ordinal);
    }

    public class EmailAttachment
    {
        public string FileName { get; set; } = "attachment.bin";
        public string ContentType { get; set; } = "application/octet-stream";
        public string? ContentId { get; set; }
        public byte[] Content { get; set; } = System.Array.Empty<byte>();
    }

    public interface IEmailService
    {
        Task<EmailServerSettings> GetSettingsAsync(bool includeSecret = false);
        Task<EmailServerSettings> SaveSettingsAsync(EmailServerSettings settings);
        Task<IReadOnlyList<MediaOutletRecipient>> GetMediaOutletsAsync();
        Task<IReadOnlyList<MediaOutletRecipient>> SaveMediaOutletsAsync(IEnumerable<MediaOutletRecipient> outlets);
        Task SendAsync(EmailSendRequest request);
    }
}
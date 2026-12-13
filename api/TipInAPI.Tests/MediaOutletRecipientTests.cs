using System;
using System.Collections.Generic;
using System.Linq;
using TipInAPI.Functions;
using TipInAPI.Services;
using Xunit;

namespace TipInAPI.Tests
{
    public sealed class MediaOutletRecipientTests
    {
        [Theory]
        [InlineData("MSHSL", "Boys", "Varsity", true)]
        [InlineData("mshsl", "boys", "varsity", true)]
        [InlineData("Other", "Boys", "Varsity", false)]
        [InlineData("MSHSL", "Girls", "Varsity", false)]
        [InlineData("MSHSL", "Boys", "JV", false)]
        [InlineData(null, "Boys", "Varsity", false)]
        public void StrictMshslBoysVarsityClassification(
            string? league,
            string? teamType,
            string? level,
            bool expected)
        {
            Assert.Equal(
                expected,
                MobileGameManagerFunctions.IsMshslBoysVarsityGame(
                    league,
                    teamType,
                    level));
        }

        [Fact]
        public void SpecializedRecipientsRequireEligibleGameAndDeduplicateEmail()
        {
            var outlets = new List<MediaOutletRecipient>
            {
                new()
                {
                    Name = "General",
                    Email = "general@example.com",
                    Scope = MediaOutletScopes.GeneralVarsity
                },
                new()
                {
                    Name = "MSHSL",
                    Email = "mshsl@example.com",
                    Scope = MediaOutletScopes.MshslBoysVarsity
                },
                new()
                {
                    Name = "Duplicate",
                    Email = "GENERAL@example.com",
                    Scope = MediaOutletScopes.MshslBoysVarsity
                }
            };

            var ineligible = MobileGameManagerFunctions
                .SelectEligibleMediaOutlets(outlets, false);
            Assert.Single(ineligible);
            Assert.Equal("general@example.com", ineligible[0].Email);

            var eligible = MobileGameManagerFunctions
                .SelectEligibleMediaOutlets(outlets, true);
            Assert.Equal(2, eligible.Count);
            Assert.Contains(
                eligible,
                outlet => outlet.Email == "mshsl@example.com");
            Assert.Single(
                eligible,
                outlet => outlet.Email.Equals(
                    "general@example.com",
                    StringComparison.OrdinalIgnoreCase));
        }

    }
}

using System;
using System.Globalization;
using TipInAPI.Services;
using Xunit;

namespace TipInAPI.Tests
{
    public class AccessCodeServiceTests
    {
        [Theory]
        [InlineData("2026-12-01", "2026-12-02T00:30:00Z", true)]
        [InlineData("2026-12-01", "2026-12-01T05:59:59Z", false)]
        [InlineData("2026-12-01", "2026-12-01T06:00:59Z", false)]
        [InlineData("2026-12-01", "2026-12-01T06:01:00Z", true)]
        [InlineData("2026-12-01", "2026-12-02T05:59:59Z", true)]
        [InlineData("2026-12-01", "2026-12-02T06:00:00Z", false)]
        [InlineData("2026-07-01", "2026-07-02T00:30:00Z", true)]
        [InlineData("2026-07-01", "2026-07-01T05:00:59Z", false)]
        [InlineData("2026-07-01", "2026-07-01T05:01:00Z", true)]
        [InlineData("2026-07-01", "2026-07-02T05:00:00Z", false)]
        [InlineData("2026-03-08", "2026-03-09T04:59:59Z", true)]
        [InlineData("2026-03-08", "2026-03-09T05:00:00Z", false)]
        [InlineData("2026-11-01", "2026-11-02T05:59:59Z", true)]
        [InlineData("2026-11-01", "2026-11-02T06:00:00Z", false)]
        public void GameDayAccessUsesCentralTime(string gameDay, string utcNow, bool expected)
        {
            var service = new AccessCodeService(new FixedTimeProvider(
                DateTimeOffset.Parse(utcNow, CultureInfo.InvariantCulture)));
            var gameTime = DateTime.Parse(gameDay, CultureInfo.InvariantCulture).AddHours(19);

            Assert.Equal(expected, service.IsValidGameDay(gameTime));
        }

        private sealed class FixedTimeProvider : TimeProvider
        {
            private readonly DateTimeOffset _utcNow;
            public FixedTimeProvider(DateTimeOffset utcNow) { _utcNow = utcNow; }
            public override DateTimeOffset GetUtcNow() => _utcNow;
        }
    }
}

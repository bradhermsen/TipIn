IF OBJECT_ID('dbo.GameStatCorrections', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.GameStatCorrections
    (
        CorrectionId UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT PK_GameStatCorrections PRIMARY KEY,
        GameId UNIQUEIDENTIFIER NOT NULL,
        Revision INT NOT NULL,
        ActorUserId UNIQUEIDENTIFIER NOT NULL,
        Reason NVARCHAR(500) NOT NULL,
        BeforeJson NVARCHAR(MAX) NOT NULL,
        AfterJson NVARCHAR(MAX) NOT NULL,
        ChangeSummaryJson NVARCHAR(MAX) NOT NULL,
        NotificationStatus NVARCHAR(20) NOT NULL
            CONSTRAINT DF_GameStatCorrections_NotificationStatus DEFAULT 'Pending',
        NotificationError NVARCHAR(2000) NULL,
        CreatedAtUtc DATETIME2 NOT NULL
            CONSTRAINT DF_GameStatCorrections_CreatedAtUtc DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_GameStatCorrections_Games
            FOREIGN KEY (GameId) REFERENCES dbo.Games(GameId),
        CONSTRAINT FK_GameStatCorrections_AuthUsers
            FOREIGN KEY (ActorUserId) REFERENCES dbo.AuthUsers(Id),
        CONSTRAINT UQ_GameStatCorrections_Game_Revision UNIQUE (GameId, Revision),
        CONSTRAINT CK_GameStatCorrections_Reason_Length
            CHECK (LEN(LTRIM(RTRIM(Reason))) BETWEEN 10 AND 500)
    );
END;

IF OBJECT_ID('dbo.GameScoresheetDeliveries', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.GameScoresheetDeliveries
    (
        DeliveryId UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT PK_GameScoresheetDeliveries PRIMARY KEY,
        GameId UNIQUEIDENTIFIER NOT NULL,
        CorrectionId UNIQUEIDENTIFIER NULL,
        DeliveryType NVARCHAR(20) NOT NULL,
        RecipientsJson NVARCHAR(MAX) NOT NULL,
        Subject NVARCHAR(300) NOT NULL,
        Status NVARCHAR(20) NOT NULL,
        ErrorMessage NVARCHAR(2000) NULL,
        ActorUserId UNIQUEIDENTIFIER NULL,
        RequestedAtUtc DATETIME2 NOT NULL
            CONSTRAINT DF_GameScoresheetDeliveries_RequestedAtUtc DEFAULT SYSUTCDATETIME(),
        SentAtUtc DATETIME2 NULL,
        CONSTRAINT FK_GameScoresheetDeliveries_Games
            FOREIGN KEY (GameId) REFERENCES dbo.Games(GameId),
        CONSTRAINT FK_GameScoresheetDeliveries_Corrections
            FOREIGN KEY (CorrectionId) REFERENCES dbo.GameStatCorrections(CorrectionId),
        CONSTRAINT FK_GameScoresheetDeliveries_AuthUsers
            FOREIGN KEY (ActorUserId) REFERENCES dbo.AuthUsers(Id),
        CONSTRAINT CK_GameScoresheetDeliveries_Type
            CHECK (DeliveryType IN ('Initial', 'Correction')),
        CONSTRAINT CK_GameScoresheetDeliveries_Status
            CHECK (Status IN ('Pending', 'Sent', 'Failed'))
    );
END;

IF NOT EXISTS (
    SELECT 1
    FROM sys.indexes
    WHERE name = 'IX_GameScoresheetDeliveries_GameId_RequestedAtUtc'
      AND object_id = OBJECT_ID('dbo.GameScoresheetDeliveries')
)
BEGIN
    CREATE INDEX IX_GameScoresheetDeliveries_GameId_RequestedAtUtc
        ON dbo.GameScoresheetDeliveries(GameId, RequestedAtUtc DESC);
END;

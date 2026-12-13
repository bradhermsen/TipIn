IF OBJECT_ID('dbo.EmailMediaOutletScopes', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.EmailMediaOutletScopes
    (
        MediaOutletId UNIQUEIDENTIFIER NOT NULL
            CONSTRAINT PK_EmailMediaOutletScopes PRIMARY KEY,
        RecipientScope NVARCHAR(40) NOT NULL
            CONSTRAINT DF_EmailMediaOutletScopes_RecipientScope DEFAULT 'GeneralVarsity'
    );
END;

IF COL_LENGTH('dbo.EmailMediaOutlets', 'RecipientScope') IS NOT NULL
BEGIN
    EXEC sys.sp_executesql N'
        MERGE dbo.EmailMediaOutletScopes AS target
        USING
        (
            SELECT
                MediaOutletId,
                CASE
                    WHEN RecipientScope IN (''GeneralVarsity'', ''MshslBoysVarsity'')
                        THEN RecipientScope
                    ELSE ''GeneralVarsity''
                END AS RecipientScope
            FROM dbo.EmailMediaOutlets
        ) AS source
            ON source.MediaOutletId = target.MediaOutletId
        WHEN MATCHED THEN
            UPDATE SET RecipientScope = source.RecipientScope
        WHEN NOT MATCHED THEN
            INSERT (MediaOutletId, RecipientScope)
            VALUES (source.MediaOutletId, source.RecipientScope);';
END;

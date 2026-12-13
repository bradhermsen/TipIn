IF OBJECT_ID('dbo.EmailMediaOutlets', 'U') IS NOT NULL
   AND COL_LENGTH('dbo.EmailMediaOutlets', 'RecipientScope') IS NULL
BEGIN
    ALTER TABLE dbo.EmailMediaOutlets
    ADD RecipientScope NVARCHAR(40) NOT NULL
        CONSTRAINT DF_EmailMediaOutlets_RecipientScope DEFAULT 'GeneralVarsity';
END;

IF COL_LENGTH('dbo.EmailMediaOutlets', 'RecipientScope') IS NOT NULL
BEGIN
    EXEC sys.sp_executesql N'
        UPDATE dbo.EmailMediaOutlets
        SET RecipientScope = ''GeneralVarsity''
        WHERE RecipientScope NOT IN (''GeneralVarsity'', ''MshslBoysVarsity'');';
END;

-- Permit additive, audited administrator amendments to an existing game lineup.
IF OBJECT_ID('dbo.GameLineupEvents', 'U') IS NOT NULL
   AND EXISTS (
       SELECT 1
       FROM sys.check_constraints
       WHERE parent_object_id = OBJECT_ID('dbo.GameLineupEvents')
         AND name = 'CK_GameLineupEvents_Type'
         AND definition NOT LIKE '%AdminAdd%'
   )
BEGIN
    ALTER TABLE dbo.GameLineupEvents DROP CONSTRAINT CK_GameLineupEvents_Type;
    ALTER TABLE dbo.GameLineupEvents
        ADD CONSTRAINT CK_GameLineupEvents_Type
        CHECK (EventType IN ('Sign', 'Unlock', 'AdminAdd'));
END;

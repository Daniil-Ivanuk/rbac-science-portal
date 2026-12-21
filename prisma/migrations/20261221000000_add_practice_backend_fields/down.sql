BEGIN TRY

BEGIN TRAN;

-- DropForeignKey
ALTER TABLE [dbo].[Users]
DROP CONSTRAINT [Users_supervisorId_fkey];

-- DropIndex
DROP INDEX [Users_supervisorId_idx]
ON [dbo].[Users];

DROP INDEX [Articles_authorId_idx]
ON [dbo].[Articles];

-- DropDefaultConstraint
ALTER TABLE [dbo].[Users]
DROP CONSTRAINT [Users_hasAcademicDegree_df];

ALTER TABLE [dbo].[Users]
DROP CONSTRAINT [Users_isPostgraduate_df];

-- AlterTable
ALTER TABLE [dbo].[Users]
DROP COLUMN [hasAcademicDegree],
[isPostgraduate],
[supervisorId];

-- AlterTable
ALTER TABLE [dbo].[Articles]
DROP COLUMN [fileName],
[filePath],
[fileSize],
[fileType];

COMMIT TRAN;

END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0
    BEGIN
        ROLLBACK TRAN;
    END;
    THROW;
END CATCH;
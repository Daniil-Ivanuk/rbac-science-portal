BEGIN TRY

BEGIN TRAN;

-- AlterTable
ALTER TABLE [dbo].[Articles] ADD [fileName] NVARCHAR(255),
[filePath] NVARCHAR(500),
[fileSize] INT,
[fileType] NVARCHAR(100);

-- AlterTable
ALTER TABLE [dbo].[Users] ADD [hasAcademicDegree] BIT NOT NULL CONSTRAINT [Users_hasAcademicDegree_df] DEFAULT 0,
[isPostgraduate] BIT NOT NULL CONSTRAINT [Users_isPostgraduate_df] DEFAULT 0,
[supervisorId] UNIQUEIDENTIFIER;

-- CreateIndex
CREATE NONCLUSTERED INDEX [Articles_authorId_idx] ON [dbo].[Articles]([authorId]);

-- CreateIndex
CREATE NONCLUSTERED INDEX [Users_supervisorId_idx] ON [dbo].[Users]([supervisorId]);

-- AddForeignKey
ALTER TABLE [dbo].[Users] ADD CONSTRAINT [Users_supervisorId_fkey] FOREIGN KEY ([supervisorId]) REFERENCES [dbo].[Users]([id]) ON DELETE NO ACTION ON UPDATE NO ACTION;

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

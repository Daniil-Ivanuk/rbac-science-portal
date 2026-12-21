import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {describe, it, expect} from '@jest/globals';
import {rollbackMigration} from '../prisma/rollback.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('Prisma Rollback Mechanism Tests', () => {
  const migrationsDir = path.resolve(__dirname, '../prisma/migrations');

  const practiceMigration = '20261221000000_add_practice_backend_fields';

  it('should export rollbackMigration function', () => {
    expect(rollbackMigration).toBeDefined();
    expect(typeof rollbackMigration).toBe('function');
  });

  it('should have a corresponding down.sql file for each migration directory', () => {
    const migrationDirs = fs
      .readdirSync(migrationsDir, {withFileTypes: true})
      .filter((d: fs.Dirent) => d.isDirectory())
      .map((d: fs.Dirent) => d.name);

    expect(migrationDirs.length).toBeGreaterThan(0);

    for (const dirName of migrationDirs) {
      const downSqlPath = path.join(migrationsDir, dirName, 'down.sql');
      expect(fs.existsSync(downSqlPath)).toBe(true);

      const content = fs.readFileSync(downSqlPath, 'utf-8');
      expect(content.trim()).not.toBe('');
      if (dirName !== practiceMigration) {
        expect(content).toMatch(/\bDROP\s+TABLE\b/i);
      }
    }
  });

  it('should roll back practice fields without dropping tables', () => {
    const file = path.join(migrationsDir, practiceMigration, 'down.sql');
    const sql = fs
      .readFileSync(file, 'utf-8')
      .replace(/\/\*[\s\S]*?\*\/|--[^\r\n]*/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/\s*,\s*/g, ', ')
      .toUpperCase();

    expect(sql).not.toMatch(/\bDROP TABLE\b/);

    const users =
      'ALTER TABLE [dbo].[Users] DROP COLUMN [hasAcademicDegree], [isPostgraduate], [supervisorId];';
    const articles =
      'ALTER TABLE [dbo].[Articles] DROP COLUMN [fileName], [filePath], [fileSize], [fileType];';

    const usersIndex = sql.indexOf(users.toUpperCase());
    const articlesIndex = sql.indexOf(articles.toUpperCase());
    expect(usersIndex).toBeGreaterThanOrEqual(0);
    expect(articlesIndex).toBeGreaterThanOrEqual(0);

    const beforeUsers = sql.slice(0, usersIndex);
    for (const constraint of [
      'Users_supervisorId_fkey',
      'Users_hasAcademicDegree_df',
      'Users_isPostgraduate_df',
    ]) {
      const statement =
        'ALTER TABLE [dbo].[Users] DROP CONSTRAINT [' + constraint + '];';
      expect(beforeUsers).toContain(statement.toUpperCase());
    }

    expect(beforeUsers).toContain(
      'DROP INDEX [USERS_SUPERVISORID_IDX] ON [DBO].[USERS];',
    );
    expect(sql.slice(0, articlesIndex)).toContain(
      'DROP INDEX [ARTICLES_AUTHORID_IDX] ON [DBO].[ARTICLES];',
    );
  });

  it('should drop tables in reverse dependency order in down.sql', () => {
    const downSqlPath = path.join(
      migrationsDir,
      '20260929142518_init_rbac_schema',
      'down.sql',
    );
    const content = fs.readFileSync(downSqlPath, 'utf-8');

    const rolePermissionsIndex = content.indexOf('[dbo].[RolePermissions]');
    const userRolesIndex = content.indexOf('[dbo].[UserRoles]');
    const permissionsIndex = content.indexOf('[dbo].[Permissions]');
    const rolesIndex = content.indexOf('[dbo].[Roles]');
    const usersIndex = content.indexOf('[dbo].[Users]');

    expect(rolePermissionsIndex).toBeLessThan(rolesIndex);
    expect(rolePermissionsIndex).toBeLessThan(permissionsIndex);
    expect(userRolesIndex).toBeLessThan(usersIndex);
    expect(userRolesIndex).toBeLessThan(rolesIndex);
  });

  it('should reject malicious migration names with path traversal or injection characters', async () => {
    await expect(
      rollbackMigration({target: '../../malicious-path'}),
    ).resolves.toBe('invalid-target');

    await expect(
      rollbackMigration({target: "test'; DROP TABLE Users; --"}),
    ).resolves.toBe('invalid-target');
  });

  it('should reject an empty target instead of rolling back the latest migration', async () => {
    await expect(rollbackMigration({target: ''})).resolves.toBe(
      'invalid-target',
    );
  });
});

import type {PrismaClient, User} from '@prisma/client';

import {EntityNotFoundError, ValidationError} from '../core/errors.js';

const academicFields = {
  id: true,
  username: true,
  fullName: true,
  hasAcademicDegree: true,
  isPostgraduate: true,
  supervisorId: true,
} as const;

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export interface AcademicChanges {
  hasAcademicDegree?: boolean;
  isPostgraduate?: boolean;
  supervisorId?: string | null;
}

export interface UserRecord {
  id: string;
  username: string;
  fullName: string | null;
  isActive: boolean;
  createdAt: Date;
}

export interface UserStoreRecord extends UserRecord {
  passwordHash: string | null;
}

export interface CreateUserInput {
  username: string;
  passwordHash?: string | null | undefined;
  fullName?: string | null | undefined;
  isActive?: boolean | undefined;
}

export interface UserAccessConfig {
  userId: string;
  username: string;
  fullName: string | null;
  isActive: boolean;
  roles: string[];
  permissions: string[];
}

export class UserRepository {
  constructor(private readonly db: PrismaClient) {}

  private static _toRead(user: User): UserRecord {
    return {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      isActive: user.isActive,
      createdAt: user.createdAt,
    };
  }

  private static _toStore(user: User): UserStoreRecord {
    return {
      ...UserRepository._toRead(user),
      passwordHash: user.passwordHash,
    };
  }

  public async create(data: CreateUserInput): Promise<UserRecord> {
    const user = await this.db.user.create({
      data: {
        username: data.username,
        passwordHash: data.passwordHash ?? null,
        fullName: data.fullName ?? null,
        isActive: data.isActive ?? true,
      },
    });
    return UserRepository._toRead(user);
  }

  public async getById(id: string): Promise<UserRecord | null> {
    const user = await this.db.user.findUnique({where: {id}});
    return user ? UserRepository._toRead(user) : null;
  }

  public async getByUsername(
    username: string,
  ): Promise<UserStoreRecord | null> {
    const user = await this.db.user.findUnique({where: {username}});
    return user ? UserRepository._toStore(user) : null;
  }

  public async getAll(): Promise<UserRecord[]> {
    const users = await this.db.user.findMany({
      orderBy: {createdAt: 'desc'},
    });
    return users.map((user) => UserRepository._toRead(user));
  }

  public async getAcademicProfile(id: string) {
    return this.db.user.findUnique({
      where: {id},
      select: {
        ...academicFields,
        supervisor: {select: {fullName: true, username: true}},
      },
    });
  }

  public async getPostgraduates(supervisorId: string) {
    return this.db.user.findMany({
      where: {supervisorId, isPostgraduate: true},
      select: academicFields,
      orderBy: {username: 'asc'},
    });
  }

  // Administrative operation. Only the admin API should call this method.
  public async updateAcademicProfile(id: string, changes: AcademicChanges) {
    const {hasAcademicDegree, isPostgraduate, supervisorId} = changes;
    if (
      (hasAcademicDegree !== undefined &&
        typeof hasAcademicDegree !== 'boolean') ||
      (isPostgraduate !== undefined && typeof isPostgraduate !== 'boolean') ||
      (supervisorId !== undefined &&
        supervisorId !== null &&
        (typeof supervisorId !== 'string' || !uuid.test(supervisorId)))
    ) {
      throw new ValidationError('Invalid academic profile');
    }
    if (
      hasAcademicDegree === undefined &&
      isPostgraduate === undefined &&
      supervisorId === undefined
    ) {
      throw new ValidationError('No academic fields provided');
    }

    return this.db.$transaction(
      async (tx) => {
        const current = await tx.user.findUnique({
          where: {id},
          select: academicFields,
        });
        if (!current) throw new EntityNotFoundError('User not found');

        const postgraduate = isPostgraduate ?? current.isPostgraduate;
        if (!postgraduate && supervisorId != null) {
          throw new ValidationError(
            'Only a postgraduate can have a supervisor',
          );
        }

        const next = postgraduate
          ? supervisorId === undefined
            ? current.supervisorId
            : supervisorId
          : null;

        if (
          next &&
          next.toLowerCase() !== current.supervisorId?.toLowerCase()
        ) {
          const visited = new Set([current.id.toLowerCase()]);
          let cursor: string | null = next;
          while (cursor !== null) {
            const key = cursor.toLowerCase();
            if (visited.has(key)) {
              throw new ValidationError('Supervision cycle detected');
            }
            visited.add(key);
            const person: Pick<User, 'supervisorId' | 'isActive'> | null =
              await tx.user.findUnique({
                where: {id: cursor},
                select: {supervisorId: true, isActive: true},
              });
            if (!person) throw new EntityNotFoundError('Supervisor not found');
            if (cursor === next && !person.isActive) {
              throw new ValidationError('Supervisor is inactive');
            }
            cursor = person.supervisorId;
          }
        }
        return tx.user.update({
          where: {id: current.id},
          data: {
            hasAcademicDegree: hasAcademicDegree ?? current.hasAcademicDegree,
            isPostgraduate: postgraduate,
            supervisorId: next,
          },
          select: academicFields,
        });
      },
      {isolationLevel: 'Serializable'},
    );
  }

  public async setActiveStatus(
    id: string,
    isActive: boolean,
  ): Promise<UserRecord> {
    const user = await this.db.user.update({
      where: {id},
      data: {isActive},
    });
    return UserRepository._toRead(user);
  }

  public async assignRole(userId: string, roleId: number): Promise<void> {
    await this.db.userRole.upsert({
      where: {
        userId_roleId: {userId, roleId},
      },
      update: {},
      create: {
        userId,
        roleId,
      },
    });
  }

  public async revokeRole(userId: string, roleId: number): Promise<void> {
    await this.db.userRole.deleteMany({
      where: {
        userId,
        roleId,
      },
    });
  }

  public async getAccessConfig(
    userId: string,
  ): Promise<UserAccessConfig | null> {
    const user = await this.db.user.findUnique({
      where: {id: userId},
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: {
                  include: {
                    permission: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      return null;
    }

    const roles = user.roles.map((ur) => ur.role.name);
    const permissions = user.roles.flatMap((ur) =>
      ur.role.permissions.map((rp) => rp.permission.name),
    );

    return {
      userId: user.id,
      username: user.username,
      fullName: user.fullName,
      isActive: user.isActive,
      roles: [...new Set(roles)],
      permissions: [...new Set(permissions)],
    };
  }
}

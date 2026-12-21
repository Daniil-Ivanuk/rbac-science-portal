import {describe, expect, it, jest} from '@jest/globals';
import type {PrismaClient} from '@prisma/client';
import {UserRepository} from '../src/repositories/user.repository.js';
import {EntityNotFoundError, ValidationError} from '../src/core/errors.js';

const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const c = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function profile(id: string, supervisorId: string | null = null) {
  return {
    id,
    username: id,
    fullName: null,
    isActive: true,
    hasAcademicDegree: false,
    isPostgraduate: true,
    supervisorId,
  };
}

function setup(...rows: ReturnType<typeof profile>[]) {
  const user = {
    findUnique: jest.fn(
      async ({where}: {where: {id: string}; select: object}) =>
        rows.find((row) => row.id === where.id.toLowerCase()) ?? null,
    ),
    findMany: jest
      .fn<(query: object) => Promise<unknown[]>>()
      .mockResolvedValue([]),
    update: jest.fn(
      async ({where, data}: {where: {id: string}; data: object}) => ({
        id: where.id,
        ...data,
      }),
    ),
  };
  const transaction = jest.fn(
    async (
      run: (tx: {user: typeof user}) => Promise<unknown>,
      options: object,
    ) => {
      expect(options).toEqual({isolationLevel: 'Serializable'});
      return run({user});
    },
  );
  const db = {user, $transaction: transaction} as unknown as PrismaClient;
  return {repo: new UserRepository(db), user, transaction};
}

describe('Academic profiles and supervision', () => {
  it('selects only academic fields and filters by supervisor', async () => {
    const {repo, user} = setup(profile(a, b));
    await repo.getAcademicProfile(a);
    const select = {
      id: true,
      username: true,
      fullName: true,
      isPostgraduate: true,
      supervisorId: true,
      hasAcademicDegree: true,
    };
    expect(user.findUnique).toHaveBeenCalledWith({
      where: {id: a},
      select: {
        ...select,
        supervisor: {select: {fullName: true, username: true}},
      },
    });
    await repo.getPostgraduates(b);
    expect(user.findMany).toHaveBeenCalledWith({
      where: {supervisorId: b, isPostgraduate: true},
      select,
      orderBy: {username: 'asc'},
    });
  });

  it('assigns a supervisor in a serializable transaction', async () => {
    const {repo, transaction} = setup(profile(a), profile(b));
    await expect(
      repo.updateAcademicProfile(a, {supervisorId: b}),
    ).resolves.toMatchObject({supervisorId: b});
    expect(transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'Serializable',
    });
  });

  it('preserves the supervisor when only the degree changes', async () => {
    const {repo} = setup(profile(a, b));
    await expect(
      repo.updateAcademicProfile(a, {hasAcademicDegree: true}),
    ).resolves.toMatchObject({hasAcademicDegree: true, supervisorId: b});
  });

  it('clears supervision when postgraduate status is removed', async () => {
    const {repo} = setup(profile(a, b));
    await expect(
      repo.updateAcademicProfile(a, {isPostgraduate: false}),
    ).resolves.toMatchObject({isPostgraduate: false, supervisorId: null});
  });

  it('allows explicit unassignment without losing postgraduate status', async () => {
    const {repo} = setup(profile(a, b));
    await expect(
      repo.updateAcademicProfile(a, {supervisorId: null}),
    ).resolves.toMatchObject({isPostgraduate: true, supervisorId: null});
  });

  it('rejects self-assignment regardless of UUID casing', async () => {
    const {repo, user} = setup(profile(a));
    await expect(
      repo.updateAcademicProfile(a, {supervisorId: a.toUpperCase()}),
    ).rejects.toThrow(ValidationError);
    expect(user.update).not.toHaveBeenCalled();
  });

  it('rejects indirect cycles without changing existing supervision', async () => {
    const {repo, user} = setup(profile(a), profile(b, c), profile(c, a));
    await expect(
      repo.updateAcademicProfile(a, {supervisorId: b}),
    ).rejects.toThrow(ValidationError);
    expect(user.update).not.toHaveBeenCalled();
  });

  it('rejects a missing supervisor', async () => {
    const {repo, user} = setup(profile(a));
    await expect(
      repo.updateAcademicProfile(a, {supervisorId: b}),
    ).rejects.toThrow(EntityNotFoundError);
    expect(user.update).not.toHaveBeenCalled();
  });

  it('rejects an inactive supervisor', async () => {
    const {repo, user} = setup(profile(a), {...profile(b), isActive: false});
    await expect(
      repo.updateAcademicProfile(a, {supervisorId: b}),
    ).rejects.toThrow(ValidationError);
    expect(user.update).not.toHaveBeenCalled();
  });

  it('rejects assignment for a non-postgraduate', async () => {
    const {repo, user} = setup(
      {...profile(a), isPostgraduate: false},
      profile(b),
    );
    await expect(
      repo.updateAcademicProfile(a, {supervisorId: b}),
    ).rejects.toThrow(ValidationError);
    expect(user.update).not.toHaveBeenCalled();
  });
});

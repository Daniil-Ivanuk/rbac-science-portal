import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import Fastify, {type FastifyInstance} from 'fastify';
import {randomUUID} from 'node:crypto';
import {registerAcademicRoutes} from '../src/http/academic.routes.js';
import {JwtService} from '../src/core/jwt.service.js';
import {RbacContext} from '../src/core/context.js';
import {RbacError} from '../src/core/errors.js';
import type {UserRepository} from '../src/repositories/user.repository.js';

const actor = randomUUID();
const other = randomUUID();
const url = '/api/users/' + other + '/academic';
const me = '/api/auth/me/academic';
const user = {
  id: other,
  username: 'student',
  fullName: null,
  isPostgraduate: true,
  supervisorId: actor,
  hasAcademicDegree: false,
};
const account = {
  userId: actor,
  username: 'teacher',
  fullName: null,
  roles: ['Researcher'],
  permissions: [],
  isActive: true,
};
const admin = {...account, roles: ['Admin']};
function mockStore() {
  return {
    getAccessConfig: jest
      .fn<UserRepository['getAccessConfig']>()
      .mockResolvedValue(account),
    getAcademicProfile: jest
      .fn<UserRepository['getAcademicProfile']>()
      .mockResolvedValue({
        ...user,
        supervisor: {username: 'teacher', fullName: 'Teacher'},
      }),
    getPostgraduates: jest
      .fn<UserRepository['getPostgraduates']>()
      .mockResolvedValue([user]),
    updateAcademicProfile: jest
      .fn<UserRepository['updateAcademicProfile']>()
      .mockResolvedValue(user),
  };
}
describe('Academic HTTP API', () => {
  let server: FastifyInstance;
  let users: ReturnType<typeof mockStore>;
  let headers: {authorization: string};
  beforeEach(async () => {
    RbacContext.jwtSecret = randomUUID();
    const token = JwtService.generateToken({...account, name: 'Teacher'});
    headers = {authorization: 'Bearer ' + token};
    users = mockStore();
    server = Fastify();
    server.setErrorHandler((error, _req, reply) => {
      if (error instanceof RbacError)
        return reply.code(error.statusCode).send({error: error.message});
      return reply.code(500).send();
    });
    registerAcademicRoutes(server, users);
    await server.ready();
  });
  afterEach(async () => {
    await server.close();
  });

  it('requires a valid session', async () => {
    expect((await server.inject({method: 'GET', url: me})).statusCode).toBe(
      401,
    );
    expect(users.getAccessConfig).not.toHaveBeenCalled();
  });
  it('loads the signed-in profile', async () => {
    users.getAcademicProfile.mockResolvedValue({
      ...user,
      id: actor,
      supervisorId: null,
      supervisor: null,
    });
    const result = await server.inject({method: 'GET', url: me, headers});
    expect(result.statusCode).toBe(200);
    expect(result.json().user.id).toBe(actor);
    expect(users.getAcademicProfile).toHaveBeenCalledWith(actor);
  });
  it('returns the supervisor name to the signed-in postgraduate', async () => {
    users.getAcademicProfile.mockResolvedValue({
      ...user,
      id: actor,
      supervisorId: other,
      supervisor: {username: 'teacher', fullName: 'Teacher'},
    });
    const result = await server.inject({method: 'GET', url: me, headers});
    expect(result.json().user.supervisor).toEqual({
      username: 'teacher',
      fullName: 'Teacher',
    });
  });
  it('uses the session owner for the postgraduate list', async () => {
    const result = await server.inject({
      method: 'GET',
      url: '/api/auth/me/postgraduates',
      headers,
    });
    expect(result.json()).toEqual({postgraduates: [user]});
    expect(users.getPostgraduates).toHaveBeenCalledWith(actor);
  });
  it('rejects inactive accounts with a valid token', async () => {
    users.getAccessConfig.mockResolvedValue({...account, isActive: false});
    expect(
      (await server.inject({method: 'GET', url: me, headers})).statusCode,
    ).toBe(403);
    expect(users.getAcademicProfile).not.toHaveBeenCalled();
  });
  it('denies access to another profile for a researcher', async () => {
    expect(
      (await server.inject({method: 'GET', url, headers})).statusCode,
    ).toBe(403);
  });
  it('prevents a researcher from granting themselves a degree', async () => {
    const result = await server.inject({
      method: 'PATCH',
      url: '/api/users/' + actor + '/academic',
      headers,
      payload: {hasAcademicDegree: true},
    });
    expect(result.statusCode).toBe(403);
    expect(users.updateAcademicProfile).not.toHaveBeenCalled();
  });
  it('checks current roles even when the token still contains Admin', async () => {
    const token = JwtService.generateToken({...admin, name: 'Teacher'});
    const result = await server.inject({
      method: 'PATCH',
      url,
      headers: {authorization: 'Bearer ' + token},
      payload: {isPostgraduate: true},
    });
    expect(result.statusCode).toBe(403);
    expect(users.updateAcademicProfile).not.toHaveBeenCalled();
  });
  it('lets an administrator read a profile', async () => {
    users.getAccessConfig.mockResolvedValue(admin);
    expect((await server.inject({method: 'GET', url, headers})).json()).toEqual(
      {user: {...user, supervisor: {username: 'teacher', fullName: 'Teacher'}}},
    );
    expect(users.getAcademicProfile).toHaveBeenCalledWith(other);
  });
  it('returns 404 for a missing profile', async () => {
    users.getAccessConfig.mockResolvedValue(admin);
    users.getAcademicProfile.mockResolvedValue(null);
    expect(
      (await server.inject({method: 'GET', url, headers})).statusCode,
    ).toBe(404);
  });
  it('passes academic updates to the repository', async () => {
    users.getAccessConfig.mockResolvedValue(admin);
    const payload = {isPostgraduate: true, supervisorId: actor};
    const result = await server.inject({
      method: 'PATCH',
      url,
      headers,
      payload,
    });
    expect(result.statusCode).toBe(200);
    expect(users.updateAcademicProfile).toHaveBeenCalledWith(other, payload);
  });
  it('rejects unrelated fields', async () => {
    users.getAccessConfig.mockResolvedValue(admin);
    const result = await server.inject({
      method: 'PATCH',
      url,
      headers,
      payload: {isActive: true},
    });
    expect(result.statusCode).toBe(400);
    expect(users.updateAcademicProfile).not.toHaveBeenCalled();
  });
  it('rejects invalid IDs before querying Prisma for the target', async () => {
    users.getAccessConfig.mockResolvedValue(admin);
    const result = await server.inject({
      method: 'GET',
      url: '/api/users/invalid/academic',
      headers,
    });
    expect(result.statusCode).toBe(400);
    expect(users.getAcademicProfile).not.toHaveBeenCalled();
  });
});

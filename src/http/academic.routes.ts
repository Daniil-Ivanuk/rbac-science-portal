import type {FastifyInstance, FastifyRequest} from 'fastify';
import {
  AccessDeniedError,
  EntityNotFoundError,
  ValidationError,
} from '../core/errors.js';
import type {JwtPayload} from '../core/jwt.service.js';
import type {
  AcademicChanges,
  UserRepository,
} from '../repositories/user.repository.js';
import {authenticateRequest} from './auth.hook.js';

type AcademicStore = Pick<
  UserRepository,
  | 'getAcademicProfile'
  | 'getPostgraduates'
  | 'updateAcademicProfile'
  | 'getAccessConfig'
>;
type Authenticated = FastifyRequest & {user: JwtPayload};

// A JWT can outlive a role assignment or an active account.
export function createAccessHook(
  users: Pick<UserRepository, 'getAccessConfig'>,
) {
  return (requiredRoles: string[] = []) =>
    async (request: FastifyRequest) => {
      const token = await authenticateRequest(request);
      const current = await users.getAccessConfig(token.userId);
      if (
        !current?.isActive ||
        (requiredRoles.length &&
          !requiredRoles.some((role) => current.roles.includes(role)))
      ) {
        throw new AccessDeniedError();
      }
      (request as Authenticated).user = {
        ...token,
        roles: current.roles,
        permissions: current.permissions,
      };
    };
}

function targetId(request: FastifyRequest): string {
  const {id} = request.params as {id: string};
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) {
    throw new ValidationError('Invalid user ID');
  }
  return id;
}

function parseChanges(body: unknown): AcademicChanges {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('Expected an academic profile object');
  }
  const fields = Object.keys(body);
  const allowed = ['hasAcademicDegree', 'isPostgraduate', 'supervisorId'];
  if (!fields.length || fields.some((key) => !allowed.includes(key))) {
    throw new ValidationError('Provide only academic profile fields');
  }
  // UserRepository validates the exact types and the supervision chain.
  return body as AcademicChanges;
}

export function registerAcademicRoutes(
  server: FastifyInstance,
  users: AcademicStore,
) {
  const access = createAccessHook(users);
  const signedIn = {preHandler: access()};
  const admin = {preHandler: access(['Admin'])};

  async function profile(id: string) {
    const user = await users.getAcademicProfile(id);
    if (!user) throw new EntityNotFoundError('User not found');
    return {user};
  }

  server.get('/api/auth/me/academic', signedIn, async (request) =>
    profile((request as Authenticated).user.userId),
  );

  server.get('/api/auth/me/postgraduates', signedIn, async (request) => ({
    postgraduates: await users.getPostgraduates(
      (request as Authenticated).user.userId,
    ),
  }));

  server.get('/api/users/:id/academic', admin, async (request) =>
    profile(targetId(request)),
  );

  server.patch('/api/users/:id/academic', admin, async (request) => ({
    user: await users.updateAcademicProfile(
      targetId(request),
      parseChanges(request.body),
    ),
  }));
}

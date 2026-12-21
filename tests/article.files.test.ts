import {afterEach, beforeEach, describe, expect, it, jest} from '@jest/globals';
import {randomUUID} from 'node:crypto';
import {mkdtemp, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import Fastify, {type FastifyInstance} from 'fastify';
import type {PrismaClient} from '@prisma/client';
import {DocumentStorage, maxBytes} from '../src/core/document.storage.js';
import {
  registerArticleRoutes,
  visibleArticles,
} from '../src/http/article.routes.js';
import {RbacContext} from '../src/core/context.js';
import {JwtService} from '../src/core/jwt.service.js';
import {RbacError} from '../src/core/errors.js';

const id = randomUUID();
const other = randomUUID();
const profile = {
  id,
  username: 'student',
  fullName: null,
  supervisorId: other as string | null,
  isActive: true,
  isPostgraduate: true,
  hasAcademicDegree: false,
};
const actor = {
  userId: id,
  name: 'Student',
  username: 'student',
  roles: ['Researcher'],
  permissions: ['read:articles'],
};
const pdf = Buffer.from('%PDF-1.7\nminimal test\n%%EOF');
// Minimal ZIP fixture with Word document and content type entries.
const docx = Buffer.from(
  'UEsDBBQAAAAIAAyylV2T+DSMdwAAAJcAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbD2OQQ7CMAwEv1Llikg+0PbCHTjwAStxkKXYjpxQ4Pc0QupxtTujnR/fim2dbxuaUcLpDtavwLi48FZLIWl8MUr3Hy5uuqj0PQxocVBroQidVMImyWtF2VdZjaG3s+ZMEQ9+2KppxNZInlz80TCQnIY+rHP4//kBUEsDBBQAAAAIAAyylV3dWoYNDwAAAA0AAAARAAAAd29yZC9kb2N1bWVudC54bWyzKbdKyU8uzU3NK9G3AwBQSwECFAMUAAAACAAMspVdk/g0jHcAAACXAAAAEwAAAAAAAAAAAAAAgAEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUAxQAAAAIAAyylV3dWoYNDwAAAA0AAAARAAAAAAAAAAAAAACAAagAAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAgACAIAAAADmAAAAAAA=',
  'base64',
);
const boundary = 'portal-boundary-34';
function payload(name: string, bytes: Buffer, title = 'Research') {
  return Buffer.concat([
    Buffer.from(
      '--' +
        boundary +
        '\r\nContent-Disposition: form-data; name="file"; filename="' +
        name +
        '"\r\nContent-Type: application/octet-stream\r\n\r\n',
    ),
    bytes,
    Buffer.from(
      '\r\n--' +
        boundary +
        '\r\nContent-Disposition: form-data; name="title"\r\n\r\n' +
        title +
        '\r\n--' +
        boundary +
        '--\r\n',
    ),
  ]);
}
function mockDB() {
  const user = {
    findUnique: jest.fn(async () => ({
      ...profile,
      roles: [
        {
          role: {
            name: 'Researcher',
            permissions: [{permission: {name: 'read:articles'}}],
          },
        },
      ],
    })),
  };
  const article = {
    create: jest.fn(async ({data}: {data: Record<string, unknown>}) => ({
      ...data,
      id: 1,
      author: {username: 'student', fullName: null, supervisor: null},
    })),
    findFirst: jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue(null),
    updateMany: jest
      .fn<(...args: unknown[]) => Promise<{count: number}>>()
      .mockResolvedValue({count: 1}),
    delete: jest
      .fn<(...args: unknown[]) => Promise<unknown>>()
      .mockResolvedValue({}),
  };
  return {user, article};
}
describe('Article files and access rules', () => {
  let dir: string;
  let store: DocumentStorage;
  let db: ReturnType<typeof mockDB>;
  let app: FastifyInstance;
  let headers: {authorization: string};
  beforeEach(async () => {
    RbacContext.jwtSecret = randomUUID();
    headers = {authorization: 'Bearer ' + JwtService.generateToken(actor)};
    dir = await mkdtemp(join(tmpdir(), 'portal-'));
    store = new DocumentStorage(dir);
    db = mockDB();
    app = Fastify();
    app.setErrorHandler((err, _req, reply) => {
      const code =
        err instanceof RbacError
          ? err.statusCode
          : ((err as {statusCode?: number}).statusCode ?? 500);
      return reply.code(code).send({error: String(err)});
    });
    app.register(async (instance) => {
      await registerArticleRoutes(
        instance,
        db as unknown as PrismaClient,
        store,
      );
    });
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
    await rm(dir, {recursive: true, force: true});
  });
  function upload(name = 'paper.pdf', bytes = pdf, title = 'Research') {
    return app.inject({
      method: 'POST',
      url: '/api/articles/upload',
      headers: {
        ...headers,
        'content-type': 'multipart/form-data; boundary=' + boundary,
      },
      payload: payload(name, bytes, title),
    });
  }
  function asAdmin() {
    db.user.findUnique.mockResolvedValue({
      ...profile,
      roles: [
        {
          role: {
            name: 'Admin',
            permissions: [
              {permission: {name: 'read:articles'}},
              {permission: {name: 'write:articles'}},
            ],
          },
        },
      ],
    });
  }
  it('stores the file under a generated key and returns no path', async () => {
    const result = await upload('статья.pdf', pdf, 'Исследование');
    expect(result.statusCode).toBe(201);
    expect(result.json().data).toMatchObject({
      title: 'Исследование',
      fileName: 'статья.pdf',
      authorId: id,
      isPublished: false,
      fileSize: pdf.length,
    });
    expect(result.json().data).not.toHaveProperty('filePath');
    const [key] = await readdir(dir);
    expect(key).not.toBe('статья.pdf');
    expect(await store.read(key!)).toEqual(pdf);
  });
  it('accepts a Word package', async () => {
    expect((await upload('paper.docx', docx)).statusCode).toBe(201);
  });
  it('does not overwrite identical names', async () => {
    await upload();
    await upload();
    expect(await readdir(dir)).toHaveLength(2);
  });
  it('rejects a renamed text file', async () => {
    expect((await upload('test.pdf', Buffer.from('hello!'))).statusCode).toBe(
      400,
    );
    expect(await readdir(dir)).toHaveLength(0);
  });
  it('rejects an invalid Word archive', async () => {
    expect(
      (await upload('test.docx', Buffer.from('PK\x03\x04broken'))).statusCode,
    ).toBe(400);
  });
  it('rejects an empty document', async () => {
    expect((await upload('test.pdf', Buffer.alloc(0))).statusCode).toBe(400);
  });
  it('rejects a blank title', async () => {
    expect((await upload('test.pdf', pdf, '   ')).statusCode).toBe(400);
  });
  it('rejects oversized uploads', async () => {
    expect(
      (await upload('test.pdf', Buffer.alloc(maxBytes + 2))).statusCode,
    ).toBe(413);
    expect(db.article.create).not.toHaveBeenCalled();
  });
  it('requires a supervisor for postgraduates', async () => {
    db.user.findUnique.mockResolvedValueOnce({
      ...profile,
      roles: [
        {
          role: {
            name: 'Researcher',
            permissions: [{permission: {name: 'read:articles'}}],
          },
        },
      ],
    });
    db.user.findUnique.mockResolvedValueOnce({
      ...profile,
      roles: [],
      supervisorId: null,
    });
    expect((await upload()).statusCode).toBe(400);
    expect(await readdir(dir)).toHaveLength(0);
  });
  it('removes the file if the insert fails', async () => {
    db.article.create.mockRejectedValueOnce(new Error('database unavailable'));
    expect((await upload()).statusCode).toBe(500);
    expect(await readdir(dir)).toHaveLength(0);
  });
  it('checks visibility for both details and downloads', async () => {
    for (const url of ['/api/articles/1', '/api/articles/1/download']) {
      expect((await app.inject({method: 'GET', url, headers})).statusCode).toBe(
        404,
      );
      expect(db.article.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: {
            id: 1,
            OR: [
              {authorId: id},
              {author: {is: {isPostgraduate: true, supervisorId: id}}},
              {isPublished: true},
            ],
          },
        }),
      );
    }
  });
  it('returns an attachment with the original bytes', async () => {
    db.article.findFirst.mockResolvedValueOnce(
      await store.save('статья.pdf', pdf),
    );
    const result = await app.inject({
      method: 'GET',
      url: '/api/articles/1/download',
      headers,
    });
    expect(result.statusCode).toBe(200);
    expect(result.rawPayload).toEqual(pdf);
    expect(result.headers['content-disposition']).toContain(
      encodeURIComponent('статья.pdf'),
    );
  });
  it('restricts each list to its intended scope', () => {
    expect(visibleArticles(actor, 'mine')).toEqual({authorId: id});
    expect(visibleArticles(actor, 'postgraduates')).toEqual({
      author: {is: {isPostgraduate: true, supervisorId: id}},
    });
    expect(visibleArticles(actor, 'published')).toEqual({isPublished: true});
    expect(() => visibleArticles(actor, 'all')).toThrow();
    expect(visibleArticles({...actor, roles: ['Admin']}, 'all')).toEqual({});
  });
  it('rejects publishing without an academic degree', async () => {
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/articles/1/publish',
          headers,
        })
      ).statusCode,
    ).toBe(403);
    expect(db.article.updateMany).not.toHaveBeenCalled();
  });
  it('restricts publication to the signed-in author and unpublished rows', async () => {
    db.user.findUnique.mockResolvedValue({
      ...profile,
      hasAcademicDegree: true,
      roles: [
        {
          role: {
            name: 'Researcher',
            permissions: [{permission: {name: 'read:articles'}}],
          },
        },
      ],
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/articles/1/publish',
          headers,
        })
      ).statusCode,
    ).toBe(200);
    expect(db.article.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({id: 1, authorId: id, isPublished: false}),
      data: {isPublished: true},
    });
  });
  it('does not allow publishing via legacy updates', async () => {
    asAdmin();
    db.article.findFirst.mockResolvedValue({
      id: 1,
      authorId: other,
      filePath: randomUUID(),
    });
    expect(
      (
        await app.inject({
          method: 'PATCH',
          url: '/api/articles/1',
          headers,
          payload: {isPublished: true},
        })
      ).statusCode,
    ).toBe(400);
  });
  it('removes the stored document on administrative deletion', async () => {
    asAdmin();
    const file = await store.save('doc.pdf', pdf);
    db.article.findFirst.mockResolvedValue({id: 1, authorId: other, ...file});
    expect(
      (await app.inject({method: 'DELETE', url: '/api/articles/1', headers}))
        .statusCode,
    ).toBe(200);
    expect(await readdir(dir)).toHaveLength(0);
  });
});

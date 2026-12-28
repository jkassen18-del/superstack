import { describe, expect, it, vi } from 'vitest';
import { outline } from '../src/shared/openapi';
import { buildRequest, parseSpec, problems, snippets } from '../src/web/openapi';
import { sampleSpec } from './support/spec';

const spec = (over: object) => JSON.stringify({ openapi: '3.0.0', info: { title: 'T' }, paths: { '/a': { get: { responses: {} } } }, ...over });
const api = parseSpec(JSON.stringify(sampleSpec));
const op = (method: string, path: string) => api.operations.find((o) => o.method === method && o.path === path)!;

describe('reading a specification', () => {
  it('reads operations, references and examples', () => {
    expect(api.operations).toHaveLength(8);
    const page = op('GET', '/pages/{id}');
    expect(page.params[0]).toMatchObject({ name: 'id', required: true, example: 'incident-response' });
    expect(page.replies[0].example).toMatchObject({ id: 'incident-response', version: 7, visibility: 'company' });
    expect(op('POST', '/drafts').body!.fields.filter((f) => f.required).map((f) => f.name)).toEqual(['site', 'title', 'body']);
    expect(op('GET', '/health').secured).toBe(false);
    expect(page.secured).toBe(true);
  });

  it('gives every operation its own ID that works in an address', () => {
    const twins = parseSpec(spec({ paths: { '/a': { get: { operationId: 'x' }, post: { operationId: 'x' } } } }));
    const ids = [...api.operations, ...twins.operations].map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
  });

  it('gives the server and the browser the same endpoints', () => {
    const odd = spec({ paths: { '/a': { get: { operationId: 'x' }, post: { operationId: 'x' }, put: { operationId: 'x-2' }, delete: { operationId: '日本' }, head: {} }, '/b': { get: { operationId: 'y-2' }, post: { operationId: 'y' }, put: { operationId: 'y' } }, '/日本': { get: {} } } });
    for (const source of [JSON.stringify(sampleSpec), odd]) {
      const read = parseSpec(source).operations.map(({ id, method, path, summary }) => ({ id, method, path, summary }));
      expect(outline(source).endpoints).toEqual(read);
      expect(new Set(read.map((x) => x.id)).size).toBe(read.length);
    }
  });

  it.each([
    ['text that is not JSON', 'openapi: 3.1.0', /not valid JSON/],
    ['Swagger 2', '{"swagger":"2.0","paths":{}}', /not an OpenAPI 3/],
    ['no paths', '{"openapi":"3.1.0","paths":{}}', /no paths/],
    ['no operations', '{"openapi":"3.1.0","paths":{"/a":{}}}', /no operations/],
    ['a very large file', ' '.repeat(1_000_001), /over 1 MB/],
  ])('explains %s', (_, source, message) => expect(() => parseSpec(source)).toThrow(message));

  it('survives circular, remote and prototype references', () => {
    const body = (schema: object) => ({ responses: { 200: { description: '', content: { 'application/json': { schema } } } } });
    const odd = parseSpec(spec({
      paths: { '/loop': { get: body({ $ref: '#/components/schemas/Node' }) }, '/far': { get: body({ $ref: 'https://example.com/x.json' }) }, '/proto': { get: body({ $ref: '#/constructor/prototype' }) }, '/self': { $ref: '#/paths/~1self' } },
      components: { schemas: { Node: { type: 'object', properties: { child: { $ref: '#/components/schemas/Node' } } } } },
    }));
    expect(odd.operations).toHaveLength(3);
  });

  it('looks up a long reference once, and refuses more paths than endpoints', () => {
    const long = `#/x${'/a'.repeat(15_000)}`, file = (n: number) => JSON.stringify({ openapi: '3.1.0', paths: { '/ok': { get: {} }, ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`/${i}`, { $ref: '#/y' }])) }, y: { $ref: long } });
    const split = vi.spyOn(String.prototype, 'split');
    expect(outline(file(999)).endpoints).toHaveLength(1);
    expect(split.mock.contexts.filter((x) => String(x).length > 10_000)).toHaveLength(1);
    split.mockRestore();
    expect(() => outline(file(1000))).toThrow(/more than 1,000 endpoints/);
  });

  it('stays quick when schemas contain themselves many times', () => {
    const names = Array.from({ length: 40 }, (_, i) => `S${i}`);
    const properties = Object.fromEntries(names.map((n) => [n, { $ref: `#/components/schemas/${n}` }]));
    const schemas = Object.fromEntries(names.map((n) => [n, { type: 'object', properties }]));
    const content = { 'application/json': { schema: { $ref: '#/components/schemas/S0' } } };
    const before = performance.now();
    const heavy = parseSpec(spec({ paths: { '/a': { post: { requestBody: { content }, responses: { 200: { content } } } } }, components: { schemas } }));
    expect(performance.now() - before).toBeLessThan(1000);
    expect(heavy.operations[0].replies[0].fields.length).toBeLessThanOrEqual(400);
  });

  it('shares one limit between all operations of a hostile file', () => {
    const wide = { type: 'object', properties: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`p${i}`, { $ref: '#/components/schemas/Mid' }])) };
    const Mid = { type: 'object', required: Array.from({ length: 20_000 }, (_, i) => `r${i}`), properties: Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`q${i}`, { type: 'string', example: 'x'.repeat(200) }])) };
    // Each operation has a schema of its own, so remembering results is not enough.
    const paths = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`/a${i}`, { get: { responses: { 200: { content: { 'application/json': { schema: { allOf: [{ $ref: '#/components/schemas/Wide' }] } } } } } } }]));
    const before = performance.now(), source = spec({ paths, components: { schemas: { Wide: wide, Mid } } });
    const api = parseSpec(source);
    expect(performance.now() - before).toBeLessThan(3000);
    expect(api.operations).toHaveLength(1000);
    expect(api.operations.reduce((n, o) => n + o.replies[0].fields.length, 0)).toBeLessThanOrEqual(100_000);
    expect(api.operations[0].replies[0].fields.length).toBeGreaterThan(390);
  });

  it('does the work for a shared schema once', () => {
    const content = { 'application/json': { schema: { $ref: '#/components/schemas/S' } } };
    const paths = { '/a': { get: { responses: { 200: { content } } } }, '/b': { get: { responses: { 200: { content } } } } };
    const [a, b] = parseSpec(spec({ paths, components: { schemas: { S: { type: 'object', properties: { id: { type: 'string' } } } } } })).operations;
    expect(a.replies[0].fields).toHaveLength(1);
    expect(b.replies[0].fields).toBe(a.replies[0].fields);
    expect(b.replies[0].example).toBe(a.replies[0].example);
  });

  it('does not repeat a very large example inside other schemas', () => {
    const properties = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`p${i}`, { $ref: '#/components/schemas/Big' }]));
    const content = { 'application/json': { schema: { type: 'object', properties } } };
    const [op] = parseSpec(spec({ paths: { '/a': { post: { requestBody: { content }, responses: {} } } }, components: { schemas: { Big: { type: 'string', example: 'x'.repeat(100_000) } } } })).operations;
    expect(op.body!.example.length).toBeLessThan(600_000);
  });

  it('describes a list that contains itself', () => {
    const schemas = { V: { type: 'array', items: { $ref: '#/components/schemas/V' } }, O: { type: 'object', properties: { v: { $ref: '#/components/schemas/V' } } } };
    const responses = { 200: { content: { 'application/json': { schema: { $ref: '#/components/schemas/O' } } } } };
    expect(parseSpec(spec({ paths: { '/a': { get: { responses } } }, components: { schemas } })).operations[0].replies[0].fields[0].type).toMatch(/^list of/);
  });

  it('drops server addresses that are not web addresses', () => {
    const servers = ['javascript:alert(1)', '//evil.example', 'file:///etc', 'https://ok.example'].map((url) => ({ url }));
    expect(parseSpec(spec({ servers })).servers).toEqual(['https://ok.example']);
  });
});

describe('building a request', () => {
  it('encodes values so they cannot change the path or query', () => {
    expect(buildRequest(op('GET', '/pages/{id}'), 'https://x.example/api/', { 'path id': '../a?b#c' }, '').url).toBe('https://x.example/api/pages/..%2Fa%3Fb%23c');
    expect(buildRequest(op('GET', '/search'), '', { 'query q': 'a&b=c' }, '').url).toBe('/search?q=a%26b%3Dc');
  });

  it('copes with text that is not valid Unicode, and with replacement patterns', () => {
    const url = (v: string) => buildRequest(op('GET', '/pages/{id}'), '', { 'path id': v }, '').url;
    expect(url('\ud800')).toBe('/pages/%EF%BF%BD');
    expect(url('$&')).toBe('/pages/%24%26');
    expect(url('😀')).toBe('/pages/%F0%9F%98%80');
  });

  it('asks for missing values and valid JSON', () => {
    expect(problems(op('GET', '/pages/{id}'), {}, '')).toEqual(['Enter a value for id']);
    expect(problems(op('POST', '/drafts'), {}, '{')).toEqual(['The request body is not valid JSON']);
    expect(problems(op('POST', '/drafts'), {}, op('POST', '/drafts').body!.example)).toEqual([]);
  });

  it('writes safe code with a placeholder for the token', () => {
    const request = buildRequest(op('POST', '/drafts'), 'https://x.example', {}, `{"title":"it's $(whoami)"}`);
    const curl = snippets.curl(request);
    expect(curl).toContain(`'{"title":"it'\\''s $(whoami)"}'`);
    for (const write of Object.values(snippets)) expect(write(request)).toContain('YOUR_TOKEN');
    expect(snippets.curl(buildRequest(op('GET', '/health'), 'https://x.example', {}, ''))).not.toContain('YOUR_TOKEN');
  });
});

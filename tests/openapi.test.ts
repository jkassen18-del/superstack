import { describe, expect, it } from 'vitest';
import { sampleSpec } from '../src/web/api-sample';
import { buildRequest, parseSpec, problems, snippets } from '../src/web/openapi';

const spec = (over: object) => JSON.stringify({ openapi: '3.0.0', info: { title: 'T' }, paths: { '/a': { get: { responses: {} } } }, ...over });
const api = parseSpec(sampleSpec, 's');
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
    const twins = parseSpec(spec({ paths: { '/a': { get: { operationId: 'x' }, post: { operationId: 'x' } } } }), 'i');
    const ids = [...api.operations, ...twins.operations].map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
  });

  it.each([
    ['text that is not JSON', 'openapi: 3.1.0', /not valid JSON/],
    ['Swagger 2', '{"swagger":"2.0","paths":{}}', /not an OpenAPI 3/],
    ['no paths', '{"openapi":"3.1.0","paths":{}}', /no paths/],
    ['no operations', '{"openapi":"3.1.0","paths":{"/a":{}}}', /no operations/],
    ['a very large file', ' '.repeat(1_000_001), /over 1 MB/],
  ])('explains %s', (_, source, message) => expect(() => parseSpec(source, 'i')).toThrow(message));

  it('survives circular, remote and prototype references', () => {
    const body = (schema: object) => ({ responses: { 200: { description: '', content: { 'application/json': { schema } } } } });
    const odd = parseSpec(spec({
      paths: { '/loop': { get: body({ $ref: '#/components/schemas/Node' }) }, '/far': { get: body({ $ref: 'https://example.com/x.json' }) }, '/proto': { get: body({ $ref: '#/constructor/prototype' }) } },
      components: { schemas: { Node: { type: 'object', properties: { child: { $ref: '#/components/schemas/Node' } } } } },
    }), 'i');
    expect(odd.operations).toHaveLength(3);
  });

  it('stays quick when schemas contain themselves many times', () => {
    const names = Array.from({ length: 40 }, (_, i) => `S${i}`);
    const properties = Object.fromEntries(names.map((n) => [n, { $ref: `#/components/schemas/${n}` }]));
    const schemas = Object.fromEntries(names.map((n) => [n, { type: 'object', properties }]));
    const content = { 'application/json': { schema: { $ref: '#/components/schemas/S0' } } };
    const before = performance.now();
    const heavy = parseSpec(spec({ paths: { '/a': { post: { requestBody: { content }, responses: { 200: { content } } } } }, components: { schemas } }), 'i');
    expect(performance.now() - before).toBeLessThan(1000);
    expect(heavy.operations[0].replies[0].fields.length).toBeLessThanOrEqual(400);
  });

  it('describes a list that contains itself', () => {
    const schemas = { V: { type: 'array', items: { $ref: '#/components/schemas/V' } }, O: { type: 'object', properties: { v: { $ref: '#/components/schemas/V' } } } };
    const responses = { 200: { content: { 'application/json': { schema: { $ref: '#/components/schemas/O' } } } } };
    expect(parseSpec(spec({ paths: { '/a': { get: { responses } } }, components: { schemas } }), 'i').operations[0].replies[0].fields[0].type).toMatch(/^list of/);
  });

  it('drops server addresses that are not web addresses', () => {
    const servers = ['javascript:alert(1)', '//evil.example', 'file:///etc', 'https://ok.example'].map((url) => ({ url }));
    expect(parseSpec(spec({ servers }), 'i').servers).toEqual(['https://ok.example']);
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

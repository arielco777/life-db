import { parseRoute, ROUTE_JSON_SCHEMA, routeResultSchema } from './route';

describe('the route schema (task 72.1, AI-9)', () => {
  it('fills empty lists and keeps a period', () => {
    expect(parseRoute('{"type":"habit","habits":["Sleep"],"period":{"kind":"last_days","days":30}}')).toEqual(
      {
        ok: true,
        route: {
          type: 'habit',
          habits: ['Sleep'],
          goals: [],
          categories: [],
          accounts: [],
          words: [],
          period: { kind: 'last_days', days: 30 },
        },
      },
    );
    expect(parseRoute('  {"type":"none"}\n')).toMatchObject({ ok: true, route: { type: 'none' } });
  });

  it.each([
    ['not json', 'The reply was not valid JSON.'],
    ['{"type":"weather"}', /^type: /],
    ['{"type":"habit","habits":"Sleep"}', /^habits: /],
    ['{"type":"money","period":{"kind":"range","from":"2026-13-01","to":"2026-12-31"}}', /^period/],
    ['{"type":"period","period":{"kind":"last_days","days":0}}', /^period/],
    ['[]', /the reply|^: /],
  ])('rejects %s with a reason for the retry', (text, error) => {
    const r = parseRoute(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(error);
  });

  it('sends Ollama a JSON schema generated from the same definition', () => {
    const s = ROUTE_JSON_SCHEMA as {
      type: string;
      properties: Record<string, { enum?: string[] }>;
      required: string[];
    };
    expect(s.type).toBe('object');
    expect(s.properties.type!.enum).toEqual(routeResultSchema.shape.type.options);
    expect(Object.keys(s.properties).sort()).toEqual(Object.keys(routeResultSchema.shape).sort());
    // Every list is required in the output form; the period is optional.
    expect(s.required.sort()).toEqual(['accounts', 'categories', 'goals', 'habits', 'type', 'words']);
    expect(JSON.parse(JSON.stringify(ROUTE_JSON_SCHEMA))).toEqual(ROUTE_JSON_SCHEMA);
  });
});

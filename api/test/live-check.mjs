import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
const base = process.argv[2];
const client = new Client({ name: 'aqsc-live-check', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(new URL(base + '/mcp')));
console.log('server', JSON.stringify(client.getServerVersion?.() ?? {}), 'protocol', client.getNegotiatedProtocolVersion?.() ?? client.transport?.protocolVersion ?? '?');
const { tools } = await client.listTools();
console.log('tools', tools.map(t => t.name).join(', '));
let r = await client.callTool({ name: 'aqsc_get_criteria', arguments: { category: 'AQSC-II' } });
console.log('criteria II items', r.structuredContent.categories[0].items.length);
r = await client.callTool({ name: 'aqsc_get_declaration_kit', arguments: {} });
console.log('kit', r.structuredContent.valid_days, r.structuredContent.well_known_path, 'registration open:', r.structuredContent.registration.open);
r = await client.callTool({ name: 'aqsc_validate_declaration', arguments: { declaration: r.structuredContent.example } });
console.log('validate example', r.structuredContent.valid, r.structuredContent.problems.slice(0, 2));
r = await client.callTool({ name: 'aqsc_lookup_registrations', arguments: {} });
console.log('registry', r.isError ? 'ERROR ' + r.content[0].text : `total ${r.structuredContent.total}, checked_at ${r.structuredContent.checked_at}`);
for (const target of process.argv.slice(3)) {
  const t0 = Date.now();
  r = await client.callTool({ name: 'aqsc_precheck_form', arguments: { form_url: target } });
  const s = r.structuredContent;
  console.log('precheck', target, r.isError ? 'ERROR ' + r.content[0].text : `${Date.now() - t0}ms registrable=${s.registrable} | ${s.checks.map(c => c.id + ':' + c.result).join(' ')} | ${s.summary.slice(0, 90)}`);
}
await client.close();

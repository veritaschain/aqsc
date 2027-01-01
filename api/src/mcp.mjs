// The MCP server: the same five operations as the REST API, as tools.
import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { ApiError, VERSION, getCriteria, runPrecheck, validateDeclaration, declarationKit, lookupRegistrations } from './service.mjs';

const INSTRUCTIONS = [
  'AQSC（AIMQL Security Check）は、AI MQL合同会社が定める、問い合わせフォーム（AQSC-I）と生成AIの業務利用（AQSC-II）の情報管理の基準です。',
  'このサーバーは、基準の参照、問い合わせフォームの登録前チェック、自己適合宣言ファイルの確認、登録簿の照会を行います。すべて読み取りで、何も登録・変更しません。',
  '自己適合宣言は運営者自身による宣言です。結果を「認証」「審査済み」「合格」と表現しないでください。機械で確かめられるのは5件だけで、残りは運営者の確認に基づきます。',
  '進め方: aqsc_get_declaration_kit で手順を確認 → aqsc_get_criteria で8項目を読む → 宣言ファイルを作り aqsc_validate_declaration → 公開後に aqsc_precheck_form。'
].join('\n');

const reply = data => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data });
const failure = error => {
  if (error instanceof ApiError) return { isError: true, content: [{ type: 'text', text: error.message }] };
  throw error;
};
const tool = run => async args => {
  try {
    return reply(await run(args));
  } catch (error) {
    return failure(error);
  }
};
const READ = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };

/** `context` carries what one request needs: { cache, ip, fetch, now }. A fresh server is built for every request. */
export function createServer(context = {}) {
  const server = new McpServer({ name: 'aqsc', title: 'AQSC (AIMQL Security Check)', version: VERSION }, { instructions: INSTRUCTIONS });

  server.registerTool('aqsc_get_criteria', {
    title: 'AQSC基準を読む',
    description: 'AQSC基準 第1.0版の項目を返します。AQSC-I は問い合わせフォームの8項目、AQSC-II は生成AIの業務利用の7項目。各項目に、要求事項、確認方法、証拠の例、不適合の例があります。',
    inputSchema: z.strictObject({
      category: z.enum(['AQSC-I', 'AQSC-II']).optional().describe('区分。省略すると両方を返します。自己適合宣言の対象は AQSC-I だけです')
    }),
    annotations: { ...READ, openWorldHint: false }
  }, tool(args => getCriteria(args)));

  server.registerTool('aqsc_precheck_form', {
    title: '問い合わせフォームの登録前チェック',
    description: '問い合わせフォームの公開ページを読み、自己適合宣言の登録簿と同じ機械検証5件（M-01 宣言ファイルの設置、M-02 書式と日付、M-03 ページがHTTPS、M-04 送信先がHTTPS、M-05 利用目的のページ）を実行します。登録はしません。registrable が true なら登録できる状態です。観測できた入力欄、ファイル添付、外部フォームの埋め込みも返します。公開ページを数回読むだけで、フォームの送信、ログイン、ポートスキャンはしません。',
    inputSchema: z.strictObject({
      form_url: z.string().min(12).max(2000).describe('問い合わせフォームがあるページのURL。https:// で始まる公開URL（例: https://example.co.jp/contact）'),
      notice_url: z.string().min(12).max(2000).optional().describe('利用目的を示すページのURL。宣言ファイルがまだないときに、M-05 をこのURLで確かめます。省略すると宣言ファイルの値を使います')
    }),
    annotations: { ...READ, idempotentHint: false, openWorldHint: true }
  }, tool(args => runPrecheck(args, { ...context, now: context.now?.() })));

  server.registerTool('aqsc_validate_declaration', {
    title: '宣言ファイルの確認',
    description: '自己適合宣言の宣言ファイル（JSON）を、サイトに置く前に確かめます。書式、日付（確認日は宣言日の前30日以内、有効期限は宣言日を含め90日）、8項目すべてが適合として宣言されているかを見ます。problems が空なら valid は true。書かれた内容が事実かどうかは確かめません。',
    inputSchema: z.strictObject({
      declaration: z.union([z.string().max(65536), z.record(z.string(), z.unknown())]).describe('宣言ファイルの内容。JSONのオブジェクト、またはJSONの文字列'),
      form_url: z.string().max(2000).optional().describe('対象フォームのURL。指定すると、宣言ファイルの object.form_url と一致するかも確かめます')
    }),
    annotations: { ...READ, openWorldHint: false }
  }, tool(args => validateDeclaration(args, { now: context.now?.() })));

  server.registerTool('aqsc_get_declaration_kit', {
    title: '自己適合宣言の手順と見本',
    description: '自己適合宣言（AQSC-I）の宣言ファイルを作るための一式を返します。規程の数値（有効90日など）、置き場所（/.well-known/aqsc-declaration.json）、機械で確かめる項目と宣言だけの項目、手順、表示の注意、宣言ファイルの見本、登録の受付状況。',
    inputSchema: z.strictObject({
      include_schema: z.boolean().default(false).describe('true にすると、宣言ファイルのJSON Schemaも返します（約8KB）')
    }),
    annotations: { ...READ, openWorldHint: false }
  }, tool(args => declarationKit(args)));

  server.registerTool('aqsc_lookup_registrations', {
    title: '登録簿の照会',
    description: '自己適合宣言の公開登録簿を、登録番号（SD-AQSC-I-…）またはホスト名で照会します。状態（active、expired、suspended、withdrawn、revoked）と有効期限を返します。条件を省略すると一覧を返します。第三者審査の認証番号は対象外です（https://ai-mql.com/verify で照会）。',
    inputSchema: z.strictObject({
      id: z.string().max(40).optional().describe('登録番号。例: SD-AQSC-I-20270105-1a2b3c4d'),
      host: z.string().max(253).optional().describe('ホスト名。例: example.co.jp'),
      limit: z.number().int().min(1).max(100).default(50).describe('一度に返す件数'),
      offset: z.number().int().min(0).default(0).describe('読み飛ばす件数（続きを読むとき）')
    }),
    annotations: { ...READ, openWorldHint: true }
  }, tool(args => lookupRegistrations(args, { fetch: context.fetch })));

  return server;
}

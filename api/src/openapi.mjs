// OpenAPI 3.1 description of the REST API. Served at /openapi.json.
import { VERSION } from './service.mjs';

const json = schema => ({ 'application/json': { schema } });
const error = description => ({ description, content: json({ $ref: '#/components/schemas/Error' }) });
const query = (name, description, schema = { type: 'string' }, required = false) => ({ name, in: 'query', required, description, schema });

export const openapi = origin => ({
  openapi: '3.1.0',
  info: {
    title: 'AQSC API',
    version: VERSION,
    description: 'AQSC（AIMQL Security Check）の基準の参照、問い合わせフォームの登録前チェック、自己適合宣言ファイルの確認、登録簿の照会。すべて読み取りです。結果は機械で確かめた範囲の報告で、AI MQL合同会社による審査・認証・保証ではありません。',
    license: { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0' },
    contact: { name: 'AI MQL合同会社', url: 'https://ai-mql.com/aqsc' }
  },
  servers: [{ url: origin }],
  externalDocs: { description: '基準、規程、検証コード', url: 'https://github.com/veritaschain/aqsc' },
  paths: {
    '/api/v1/criteria': {
      get: {
        operationId: 'getCriteria', summary: 'AQSC基準 第1.0版',
        parameters: [query('category', '区分。省略すると両方', { type: 'string', enum: ['AQSC-I', 'AQSC-II'] })],
        responses: { 200: { description: '基準', content: json({ type: 'object' }) }, 400: error('category が不正') }
      }
    },
    '/api/v1/precheck': {
      get: {
        operationId: 'precheckFormGet', summary: '問い合わせフォームの登録前チェック',
        description: '公開ページを数回読むだけで、フォームの送信、ログイン、ポートスキャンはしません。呼び出し元ごとに毎分30回、対象ホストごとに毎分12回まで。',
        parameters: [query('form_url', 'フォームがあるページのURL（https://）', { type: 'string', format: 'uri' }, true), query('notice_url', '利用目的を示すページのURL', { type: 'string', format: 'uri' })],
        responses: { 200: { description: '検証結果', content: json({ $ref: '#/components/schemas/Precheck' }) }, 400: error('入力が不正'), 429: error('回数の上限') }
      },
      post: {
        operationId: 'precheckForm', summary: '問い合わせフォームの登録前チェック',
        requestBody: { required: true, content: json({ type: 'object', required: ['form_url'], properties: { form_url: { type: 'string', format: 'uri' }, notice_url: { type: 'string', format: 'uri' } } }) },
        responses: { 200: { description: '検証結果', content: json({ $ref: '#/components/schemas/Precheck' }) }, 400: error('入力が不正'), 429: error('回数の上限') }
      }
    },
    '/api/v1/declarations/validate': {
      post: {
        operationId: 'validateDeclaration', summary: '宣言ファイルの書式と日付の確認',
        requestBody: { required: true, content: json({ type: 'object', required: ['declaration'], properties: { declaration: { description: '宣言ファイルの内容（オブジェクトまたはJSON文字列）' }, form_url: { type: 'string', format: 'uri' } } }) },
        responses: { 200: { description: '確認結果', content: json({ type: 'object', required: ['valid', 'problems'], properties: { valid: { type: 'boolean' }, problems: { type: 'array', items: { type: 'string' } } } }) }, 400: error('入力が不正') }
      }
    },
    '/api/v1/declaration-kit': {
      get: {
        operationId: 'getDeclarationKit', summary: '自己適合宣言の手順、規程の数値、見本',
        parameters: [query('include_schema', 'true で宣言ファイルのJSON Schemaも返す', { type: 'boolean', default: false })],
        responses: { 200: { description: '一式', content: json({ type: 'object' }) } }
      }
    },
    '/api/v1/registrations': {
      get: {
        operationId: 'listRegistrations', summary: '自己適合宣言の登録簿の照会',
        parameters: [query('id', '登録番号（SD-AQSC-I-…）'), query('host', 'ホスト名'), query('limit', '件数', { type: 'integer', minimum: 1, maximum: 100, default: 50 }), query('offset', '読み飛ばす件数', { type: 'integer', minimum: 0, default: 0 })],
        responses: { 200: { description: '登録の一覧', content: json({ type: 'object' }) }, 400: error('入力が不正'), 503: error('登録簿を読み込めない') }
      }
    },
    '/api/v1/registrations/{id}': {
      get: {
        operationId: 'getRegistration', summary: '登録番号で1件を照会',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', pattern: '^SD-AQSC-I-\\d{8}-[0-9a-f]{8}$' } }],
        responses: { 200: { description: '登録', content: json({ type: 'object' }) }, 400: error('登録番号の形が不正'), 404: error('該当なし'), 503: error('登録簿を読み込めない') }
      }
    }
  },
  components: {
    schemas: {
      Error: { type: 'object', required: ['error'], properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' } } } } },
      Check: { type: 'object', required: ['id', 'label', 'result'], properties: { id: { type: 'string', examples: ['M-01'] }, item: { type: ['string', 'null'] }, label: { type: 'string' }, result: { type: 'string', enum: ['pass', 'fail', 'skip'] }, detail: { type: 'string' } } },
      Precheck: {
        type: 'object', required: ['summary', 'registrable', 'checks', 'errors'],
        properties: {
          summary: { type: 'string' }, registrable: { type: 'boolean', description: '機械検証5件がすべて通ったか' },
          checks: { type: 'array', items: { $ref: '#/components/schemas/Check' } }, errors: { type: 'array', items: { type: 'string' } }, notes: { type: 'array', items: { type: 'string' } },
          observed: { type: ['object', 'null'], description: 'ページから観測できたフォーム、入力欄、外部フォームの埋め込みなど' }, scope: { type: 'array', items: { type: 'object' }, description: '標準の対象範囲から外れる可能性（ファイル添付など）' },
          declared_only: { type: 'array', items: { type: 'string' }, description: '外から確かめられず、宣言だけに基づく項目' }, rules_version: { type: 'string' }, checked_at: { type: 'string', format: 'date-time' }, disclaimer: { type: 'string' }
        }
      }
    }
  }
});

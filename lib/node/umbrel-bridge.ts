import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { awsCredentialsProvider } from '@vercel/oidc-aws-credentials-provider';

type Request = {
  service: 'mempool' | 'lightning';
  path: string;
  method: 'GET' | 'POST';
  body?: string;
  macaroon?: string;
};

const functionArn = process.env.UMBREL_BRIDGE_FUNCTION_ARN;
const roleArn = process.env.UMBREL_BRIDGE_ROLE_ARN;
let client: LambdaClient | undefined;

export function umbrelBridgeConfigured(): boolean {
  return Boolean(functionArn && roleArn);
}

export async function umbrelBridgeFetch(request: Request, signal: AbortSignal): Promise<Response> {
  if (!functionArn || !roleArn) throw new Error('Umbrel bridge is not configured');
  signal.throwIfAborted();
  client ??= new LambdaClient({
    region: 'us-east-2',
    credentials: awsCredentialsProvider({ roleArn, audience: 'sts.amazonaws.com' }),
    // A Lambda invocation can have run even if its reply was lost.
    // Do not automatically retry invoice creation.
    maxAttempts: 1,
  });

  const result = await client.send(new InvokeCommand({
    FunctionName: functionArn,
    InvocationType: 'RequestResponse',
    Payload: Buffer.from(JSON.stringify(request)),
  }), { abortSignal: signal });
  if (result.FunctionError || !result.Payload || result.StatusCode !== 200) {
    throw new Error('Umbrel bridge invocation failed');
  }
  const { status, contentType, body } = JSON.parse(Buffer.from(result.Payload).toString('utf8'));
  if (!Number.isInteger(status) || status < 200 || status > 599 ||
    typeof contentType !== 'string' || typeof body !== 'string') {
    throw new Error('Invalid Umbrel bridge response');
  }
  return new Response([204, 205, 304].includes(status) ? null : Buffer.from(body, 'base64'), {
    status,
    headers: { 'content-type': contentType },
  });
}

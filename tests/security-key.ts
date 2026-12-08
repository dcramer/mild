import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

/** CBOR, only as much as an authenticator writes: small maps keyed by numbers or text, byte strings, text and small integers. */
type Cbor = number | string | Buffer | Map<number | string, Cbor>;

function head(major: number, length: number): Buffer {
  if (length < 24) return Buffer.from([(major << 5) | length]);
  if (length < 256) return Buffer.from([(major << 5) | 24, length]);
  return Buffer.from([(major << 5) | 25, length >> 8, length & 0xff]);
}

function cbor(value: Cbor): Buffer {
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
}

const b64u = (bytes: Buffer) => bytes.toString('base64url');
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest();

/**
 * A security key in memory, for tests: it makes one credential and signs challenges as a browser's WebAuthn would hand them
 * to Mild, for `origin` (whose host is the relying party).
 */
export function softKey(origin: string) {
  const rpId = new URL(origin).hostname;
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const id = randomBytes(16);
  let counter = 0;
  const flags = (extra: number) => Buffer.from([0x01 | 0x04 | extra]);
  const count = () => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32BE(counter++);
    return bytes;
  };
  const clientData = (type: string, challenge: string, from = origin) => Buffer.from(JSON.stringify({ type, challenge, origin: from, crossOrigin: false }));
  return {
    id: b64u(id),
    /** The answer to `navigator.credentials.create` for these options. */
    create(options: Record<string, unknown>, from = origin) {
      const cose = cbor(
        new Map<number, Cbor>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, Buffer.from(jwk.x!, 'base64url')],
          [-3, Buffer.from(jwk.y!, 'base64url')],
        ]),
      );
      const length = Buffer.alloc(2);
      length.writeUInt16BE(id.length);
      const authData = Buffer.concat([sha256(rpId), flags(0x40), count(), Buffer.alloc(16), length, id, cose]);
      const attestation = cbor(
        new Map<string, Cbor>([
          ['fmt', 'none'],
          ['attStmt', new Map()],
          ['authData', authData],
        ]),
      );
      return {
        id: b64u(id),
        rawId: b64u(id),
        type: 'public-key',
        response: {
          clientDataJSON: b64u(clientData('webauthn.create', options.challenge as string, from)),
          attestationObject: b64u(attestation),
          transports: ['usb'],
        },
        clientExtensionResults: {},
      };
    },
    /** The answer to `navigator.credentials.get` for these options. */
    get(options: Record<string, unknown>, from = origin) {
      const authData = Buffer.concat([sha256(rpId), flags(0), count()]);
      const data = clientData('webauthn.get', options.challenge as string, from);
      return {
        id: b64u(id),
        rawId: b64u(id),
        type: 'public-key',
        response: {
          clientDataJSON: b64u(data),
          authenticatorData: b64u(authData),
          signature: b64u(sign('sha256', Buffer.concat([authData, sha256(data)]), privateKey)),
        },
        clientExtensionResults: {},
      };
    },
  };
}

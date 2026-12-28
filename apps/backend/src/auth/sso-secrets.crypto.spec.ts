import {
  decryptSsoConfig,
  decryptSsoQueryResult,
  encryptSsoConfig,
  encryptSsoMutationArgs,
  parseEncryptionKey,
} from './sso-secrets.crypto';

describe('SSO secrets AES-256-GCM encryption', () => {
  const key = parseEncryptionKey('0123456789abcdef'.repeat(4));
  const otherKey = parseEncryptionKey('fedcba9876543210'.repeat(4));
  const sampleJson = JSON.stringify({
    clientId: 'okta-client',
    clientSecret: 'super-secret-value',
  });

  it('rejects malformed hex keys in parseEncryptionKey', () => {
    expect(() => parseEncryptionKey('too-short')).toThrow(/64-character hex/);
    expect(() => parseEncryptionKey('g'.repeat(64))).toThrow(/64-character hex/);
  });

  it('encrypts with enc:v1: prefix and decrypts back to the exact plaintext', () => {
    const encrypted = encryptSsoConfig(sampleJson, key);

    expect(encrypted.startsWith('enc:v1:')).toBe(true);
    expect(encrypted).not.toContain('super-secret-value');
    expect(decryptSsoConfig(encrypted, key)).toBe(sampleJson);
  });

  it('uses a fresh random IV on every encryption so identical plaintexts produce distinct ciphertexts', () => {
    const first = encryptSsoConfig(sampleJson, key);
    const second = encryptSsoConfig(sampleJson, key);

    expect(first).not.toBe(second);
    expect(decryptSsoConfig(first, key)).toBe(sampleJson);
    expect(decryptSsoConfig(second, key)).toBe(sampleJson);
  });

  it('does not double-encrypt an already encrypted envelope', () => {
    const encrypted = encryptSsoConfig(sampleJson, key);
    expect(encryptSsoConfig(encrypted, key)).toBe(encrypted);
  });

  it('fails loudly when the authentication tag or ciphertext is tampered with', () => {
    const encrypted = encryptSsoConfig(sampleJson, key);
    const [ivPart, tagPart, cipherPart] = encrypted.slice('enc:v1:'.length).split('.');
    const flippedTagChar = tagPart[0] === 'A' ? 'B' : 'A';
    const tamperedTag = `enc:v1:${ivPart}.${flippedTagChar}${tagPart.slice(1)}.${cipherPart}`;
    const flippedCipherChar = cipherPart[0] === 'A' ? 'B' : 'A';
    const tamperedCipher = `enc:v1:${ivPart}.${tagPart}.${flippedCipherChar}${cipherPart.slice(1)}`;

    expect(() => decryptSsoConfig(tamperedTag, key)).toThrow();
    expect(() => decryptSsoConfig(tamperedCipher, key)).toThrow();
  });

  it('fails loudly on malformed envelope structure or wrong IV/tag lengths', () => {
    expect(() => decryptSsoConfig('enc:v1:only-one-part', key)).toThrow(/Malformed/);
    expect(() => decryptSsoConfig('enc:v1:short.short.cipher', key)).toThrow(
      /Invalid IV or authentication tag/,
    );
  });

  it('fails loudly when decrypting with the wrong key', () => {
    const encrypted = encryptSsoConfig(sampleJson, key);
    expect(() => decryptSsoConfig(encrypted, otherKey)).toThrow();
  });

  it('passes through legacy plaintext JSON rows without throwing', () => {
    expect(decryptSsoConfig(sampleJson, key)).toBe(sampleJson);
  });
});

describe('SSO Prisma query extension transforms', () => {
  const key = parseEncryptionKey('0123456789abcdef'.repeat(4));
  const oidcJson = JSON.stringify({ clientSecret: 'oidc-secret' });
  const samlJson = JSON.stringify({ privateKey: 'saml-private-key' });

  it('encrypts create, update ({ set }), createMany (array), and upsert args without mutating caller input', () => {
    const createInput = { data: { providerId: 'p1', oidcConfig: oidcJson, samlConfig: null } };
    const createEncrypted = encryptSsoMutationArgs('create', createInput, key) as {
      data: { oidcConfig: string; samlConfig: null };
    };
    expect(createEncrypted.data.oidcConfig.startsWith('enc:v1:')).toBe(true);
    expect(createInput.data.oidcConfig).toBe(oidcJson);

    const updateSetEncrypted = encryptSsoMutationArgs(
      'update',
      { data: { samlConfig: { set: samlJson } } },
      key,
    ) as { data: { samlConfig: { set: string } } };
    expect(updateSetEncrypted.data.samlConfig.set.startsWith('enc:v1:')).toBe(true);
    expect(decryptSsoConfig(updateSetEncrypted.data.samlConfig.set, key)).toBe(samlJson);

    const createManyEncrypted = encryptSsoMutationArgs(
      'createMany',
      { data: [{ oidcConfig: oidcJson }, { samlConfig: samlJson }] },
      key,
    ) as { data: Array<{ oidcConfig?: string; samlConfig?: string }> };
    expect(createManyEncrypted.data[0].oidcConfig?.startsWith('enc:v1:')).toBe(true);
    expect(createManyEncrypted.data[1].samlConfig?.startsWith('enc:v1:')).toBe(true);

    const upsertEncrypted = encryptSsoMutationArgs(
      'upsert',
      { create: { oidcConfig: oidcJson }, update: { samlConfig: samlJson } },
      key,
    ) as { create: { oidcConfig: string }; update: { samlConfig: string } };
    expect(upsertEncrypted.create.oidcConfig.startsWith('enc:v1:')).toBe(true);
    expect(upsertEncrypted.update.samlConfig.startsWith('enc:v1:')).toBe(true);
  });

  it('decrypts single rows and arrays while leaving null and batch counts untouched', () => {
    const encryptedOidc = encryptSsoConfig(oidcJson, key);
    const encryptedSaml = encryptSsoConfig(samlJson, key);

    expect(
      decryptSsoQueryResult({ id: '1', oidcConfig: encryptedOidc, samlConfig: null }, key),
    ).toEqual({ id: '1', oidcConfig: oidcJson, samlConfig: null });

    expect(
      decryptSsoQueryResult(
        [
          { id: '1', oidcConfig: encryptedOidc, samlConfig: null },
          { id: '2', oidcConfig: null, samlConfig: encryptedSaml },
        ],
        key,
      ),
    ).toEqual([
      { id: '1', oidcConfig: oidcJson, samlConfig: null },
      { id: '2', oidcConfig: null, samlConfig: samlJson },
    ]);

    expect(decryptSsoQueryResult({ id: '1', oidcConfig: encryptedOidc }, key)).toStrictEqual({
      id: '1',
      oidcConfig: oidcJson,
    });

    expect(decryptSsoQueryResult(null, key)).toBeNull();
    expect(decryptSsoQueryResult({ count: 3 }, key)).toEqual({ count: 3 });
  });
});

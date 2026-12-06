import test from 'node:test';
import assert from 'node:assert/strict';
import {createDecipheriv,randomBytes,createCipheriv,pbkdf2Sync} from 'node:crypto';
import {derive,importKey,seal,open} from '../static/crypto.js';
test('Pages encryption interoperates with Node and rejects wrong keys and tampering',async()=>{
  const salt=randomBytes(16).toString('base64'),secret=randomBytes(32).toString('base64url');
  const raw=await derive('test-password',secret,salt);
  assert.deepEqual(Buffer.from(raw),pbkdf2Sync(`${secret}:test-password`,Buffer.from(salt,'base64'),310000,32,'sha256'));
  const key=await importKey(raw),plain=Buffer.from('private journal and location');
  const encrypted=await seal(key,plain),iv=encrypted.slice(0,12);
  const d=createDecipheriv('aes-256-gcm',raw,iv);d.setAuthTag(encrypted.slice(-16));
  assert.deepEqual(Buffer.concat([d.update(encrypted.slice(12,-16)),d.final()]),plain);
  const nonce=randomBytes(12),c=createCipheriv('aes-256-gcm',raw,nonce);
  const packaged=Buffer.concat([nonce,c.update(plain),c.final(),c.getAuthTag()]);
  assert.deepEqual(Buffer.from(await open(key,packaged)),plain);
  const wrong=await importKey(await derive('wrong',secret,salt));
  await assert.rejects(open(wrong,packaged));packaged[20]^=1;await assert.rejects(open(key,packaged));
});

export const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
export const decode = (text) => Uint8Array.from(atob(text), c => c.charCodeAt(0));
export async function derive(password, secret, salt) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${secret}:${password}`), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2', salt:decode(salt), iterations:310000, hash:'SHA-256'}, material, 256));
}
export const importKey = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt','decrypt']);
export async function seal(key, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM', iv}, key, bytes));
  const result = new Uint8Array(12 + cipher.length); result.set(iv); result.set(cipher,12); return result;
}
export async function open(key, bytes) {
  const b = new Uint8Array(bytes);
  return crypto.subtle.decrypt({name:'AES-GCM',iv:b.slice(0,12)},key,b.slice(12));
}

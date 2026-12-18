/** High-confidence secret patterns. Conservative guard, not a DLP guarantee. */
const credentialPattern = /(?:\bgsk_[A-Za-z0-9_-]{20,}|\bAIza[A-Za-z0-9_-]{30,}|\bsk-or-v1-[A-Za-z0-9_-]{24,}|\bgh[pousr]_[A-Za-z0-9_]{24,}|\bgithub_pat_[A-Za-z0-9_]{30,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9_.-]{30,})/i;
export function containsLikelyCredential({draft='',csv='',notes=''}={}) {
  return [draft,csv,notes].some(x=>typeof x==='string'&&credentialPattern.test(x));
}

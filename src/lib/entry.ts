import { isToken } from './domain';

export const entryQrText = (token: string) => 'BR-ENTRY:' + token;

export function entryCode(value: string) {
  const scan = value.trim();
  const token = scan.replace(/^BR-ENTRY:/, '');
  if (isToken(token)) return token;
  const serial = scan.toUpperCase();
  return /^T-BR-[A-Z0-9]{2,16}-[0-9]{6,19}$/.test(serial) ? serial : null;
}

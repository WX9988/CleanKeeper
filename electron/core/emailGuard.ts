const DISPOSABLE_DOMAINS = new Set([
  '10minutemail.com',
  '10minutemail.net',
  '10minmail.com',
  'guerrillamail.com',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'sharklasers.com',
  'grr.la',
  'pokemail.net',
  'spam4.me',
  'mailinator.com',
  'mailinator.net',
  'mailinator2.com',
  'tempmail.com',
  'tempmail.net',
  'tempmail.org',
  'temp-mail.org',
  'temp-mail.io',
  'temp-mail.ru',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
  'trashmail.com',
  'trashmail.net',
  'trashmail.org',
  'dispostable.com',
  'maildrop.cc',
  'getnada.com',
  'nada.email',
  'mohmal.com',
  'moakt.com',
  'moakt.ws',
  'moakt.cc',
  'linshi-email.com',
  'linshiyouxiang.net',
  'bccto.me',
  'bccto.cc',
  'chacuo.net',
  '027168.com',
  'snapmail.cc',
  'fakemail.net',
  'fakeinbox.com',
  'throwawaymail.com',
  'mintemail.com',
  'mytemp.email',
  'emailondeck.com',
  'burnermail.io',
  'mailnesia.com',
  'mailcatch.com',
  'inboxkitten.com',
  'harakirimail.com',
  'tmpmail.org',
  'tmpmail.net',
  'tmail.ws',
  'dropmail.me',
  'internxt.com',
  'cock.li',
  '33mail.com',
  'anonaddy.com',
  'simplelogin.co',
]);

export function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export function isDisposableEmail(email: string): boolean {
  const parts = email.trim().toLowerCase().split('@');
  if (parts.length !== 2) return false;
  const domain = parts[1];
  if (DISPOSABLE_DOMAINS.has(domain)) return true;
  if (/(tempmail|temp-mail|10minute|guerrilla|mailinator|trashmail|yopmail|linshi)/i.test(domain)) {
    return true;
  }
  return false;
}

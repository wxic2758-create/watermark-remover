import { createHmac, randomInt } from 'node:crypto';
import { hasPurchased } from './waffo.mjs';

export const verificationWindow = 10 * 60_000;
const verifiedWindow = 30 * 60_000;

export function cleanEmail(value, maxLength = 64) {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length > maxLength || !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email)) return null;
  return email;
}

function canonicalEmail(email) {
  const [name, domain] = email.split('@');
  return domain === 'gmail.com' || domain === 'googlemail.com'
    ? name.split('+')[0].replaceAll('.', '') + '@gmail.com'
    : email;
}

export function digest(config, scope, value) {
  return createHmac('sha256', config.firstMonthKey).update(scope + ':' + value).digest('hex');
}

export function emailKey(config, email) {
  return digest(config, 'email', canonicalEmail(email));
}

export async function eligibleEmail(config, code) {
  return !await hasPurchased(config, code.email, canonicalEmail(code.email));
}

export function firstMonthBrowser(config, owner) {
  return config.db.prepare(`SELECT email,email_hash,rejected FROM pro_email_codes
    WHERE mode=? AND owner_hash=? AND verified_at>?`).bind(config.mode, owner, Date.now() - verifiedWindow).first();
}

export function priorPayment(config, owner, userId = null) {
  if (userId && owner) {
    return config.db.prepare(`SELECT 1 FROM pro_orders
      WHERE mode=? AND (owner_hash=? OR user_id=?) AND (paid_at IS NOT NULL OR state='revoked') LIMIT 1`)
      .bind(config.mode, owner, userId).first();
  }
  if (userId) {
    return config.db.prepare(`SELECT 1 FROM pro_orders
      WHERE mode=? AND user_id=? AND (paid_at IS NOT NULL OR state='revoked') LIMIT 1`)
      .bind(config.mode, userId).first();
  }
  return config.db.prepare(`SELECT 1 FROM pro_orders
    WHERE mode=? AND owner_hash=? AND (paid_at IS NOT NULL OR state='revoked') LIMIT 1`).bind(config.mode, owner).first();
}

export async function firstMonthStatus(config, owner, order, user = null) {
  if (['creating', 'pending'].includes(order?.state) || order?.paid_at || order?.state === 'revoked' ||
      ((owner || user?.id) && await priorPayment(config, owner, user?.id))) return 'ineligible';
  if (user?.email) {
    const email = cleanEmail(user.email, 64);
    if (email) {
      const emailHash = emailKey(config, email);
      const [claimed, rejected] = await Promise.all([
        config.db.prepare(`SELECT 1 FROM pro_orders
          WHERE mode=? AND first_email_hash=? AND (state IN ('creating','pending','paid','expired','revoked') OR first_hold_until>?) LIMIT 1`)
          .bind(config.mode, emailHash, Date.now()).first(),
        config.db.prepare(`SELECT 1 FROM pro_email_codes WHERE mode=? AND email_hash=? AND rejected=1 LIMIT 1`)
          .bind(config.mode, emailHash).first(),
      ]);
      return claimed || rejected ? 'ineligible' : 'eligible';
    }
  }
  const verified = owner ? await firstMonthBrowser(config, owner) : null;
  if (!verified) return 'verify';
  if (verified.rejected) return 'ineligible';
  const claimed = await config.db.prepare(`SELECT 1 FROM pro_orders
    WHERE mode=? AND first_email_hash=? AND (state IN ('creating','pending','paid','expired','revoked') OR first_hold_until>?) LIMIT 1`)
    .bind(config.mode, verified.email_hash, Date.now()).first();
  return claimed ? 'ineligible' : 'eligible';
}

export function reserveMail(config, emailHash, ip, now, table, owner) {
  const { db, mode } = config;
  const network = digest(config, 'network', ip);
  return [
    db.prepare('DELETE FROM pro_email_sends WHERE mode=? AND sent_at<=?').bind(mode, now - 3600000),
    db.prepare(`INSERT INTO pro_email_sends(mode,email_hash,network_hash,sent_at)
      SELECT ?,?,?,? WHERE
        (SELECT COUNT(*) FROM pro_email_sends WHERE mode=? AND email_hash=?) < 3 AND
        (SELECT COUNT(*) FROM pro_email_sends WHERE mode=? AND network_hash=?) < 12 AND
        (SELECT COUNT(*) FROM pro_email_sends WHERE mode=?) < 120 AND
        NOT EXISTS (SELECT 1 FROM ${table} WHERE mode=? AND owner_hash=? AND sent_at>?)`)
      .bind(mode, emailHash, network, now, mode, emailHash, mode, network, mode, mode, owner, now - 60000),
  ];
}

export function deliverCode(config, email, code, subject, purpose) {
  return config.email.send({
    from: 'pro@verify.watermarkremovernow.com', to: email, subject,
    text: `Your verification code is ${code}. Enter it on WatermarkRemoverNow within 10 minutes to ${purpose}. If you did not request this code, you can ignore this email.`,
  });
}

export async function sendCode(config, owner, email, ip) {
  const { db, mode } = config;
  const now = Date.now();
  const emailHash = emailKey(config, email);
  const code = String(randomInt(100_000_000)).padStart(8, '0');
  const codeHash = digest(config, 'code', owner + ':' + code);
  const results = await db.batch([
    db.prepare('DELETE FROM pro_email_codes WHERE mode=? AND sent_at<=?').bind(mode, now - verifiedWindow - verificationWindow),
    ...reserveMail(config, emailHash, ip, now, 'pro_email_codes', owner),
    db.prepare(`INSERT INTO pro_email_codes(mode,owner_hash,email,email_hash,code_hash,sent_at)
      SELECT ?,?,?,?,?,? WHERE changes()=1
      ON CONFLICT(mode,owner_hash) DO UPDATE SET email=excluded.email,email_hash=excluded.email_hash,
        code_hash=excluded.code_hash,sent_at=excluded.sent_at,attempts=0,verified_at=NULL,rejected=0`)
      .bind(mode, owner, email, emailHash, codeHash, now),
  ]);
  if (!results.at(-1).meta.changes) return false;
  try {
    await deliverCode(config, email, code, 'Your WatermarkRemoverNow verification code', 'check your first-purchase offer');
  } catch (error) {
    await db.prepare('DELETE FROM pro_email_codes WHERE mode=? AND owner_hash=? AND code_hash=?')
      .bind(mode, owner, codeHash).run();
    throw error;
  }
  return true;
}

export async function verifyCode(config, owner, code) {
  const now = Date.now();
  const codeHash = digest(config, 'code', owner + ':' + code);
  const row = await config.db.prepare(`UPDATE pro_email_codes SET attempts=attempts+1,
      verified_at=CASE WHEN code_hash=? THEN ? ELSE NULL END
    WHERE mode=? AND owner_hash=? AND attempts<5 AND verified_at IS NULL AND sent_at>?
    RETURNING email,email_hash,verified_at`).bind(codeHash, now, config.mode, owner, now - verificationWindow).first();
  return row?.verified_at ? row : null;
}

export function rejectEmail(config, owner, emailHash) {
  return config.db.prepare('UPDATE pro_email_codes SET rejected=1 WHERE mode=? AND owner_hash=? AND email_hash=?')
    .bind(config.mode, owner, emailHash).run();
}

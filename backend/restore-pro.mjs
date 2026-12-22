import { randomInt } from 'node:crypto';
import { deliverCode, digest, emailKey, reserveMail, verificationWindow } from './first-month.mjs';

function restoreDigest(config, owner, email, code) {
  return digest(config, 'restore-pro', JSON.stringify([owner, email, code]));
}

export async function sendRestoreCode(config, owner, email, ip) {
  const { db, mode } = config;
  const now = Date.now();
  const code = String(randomInt(100_000_000)).padStart(8, '0');
  const codeHash = restoreDigest(config, owner, email, code);
  const results = await db.batch([
    db.prepare('DELETE FROM pro_restore_codes WHERE mode=? AND sent_at<=?').bind(mode, now - verificationWindow),
    ...reserveMail(config, emailKey(config, email), ip, now, 'pro_restore_codes', owner),
    db.prepare(`INSERT INTO pro_restore_codes(mode,owner_hash,code_hash,sent_at)
      SELECT ?,?,?,? WHERE changes()=1
      ON CONFLICT(mode,owner_hash) DO UPDATE SET code_hash=excluded.code_hash,
        sent_at=excluded.sent_at,attempts=0,consumed_at=NULL`).bind(mode, owner, codeHash, now),
  ]);
  if (!results.at(-1).meta.changes) return false;
  try {
    await deliverCode(config, email, code, 'Restore your WatermarkRemoverNow Pro pass', 'restore your Pro pass');
  } catch (error) {
    await db.prepare('DELETE FROM pro_restore_codes WHERE mode=? AND owner_hash=? AND code_hash=?')
      .bind(mode, owner, codeHash).run();
    throw error;
  }
  return true;
}

export async function consumeRestoreCode(config, owner, email, code) {
  const now = Date.now();
  const row = await config.db.prepare(`UPDATE pro_restore_codes
    SET attempts=attempts+1, consumed_at=CASE WHEN code_hash=? THEN ? ELSE NULL END
    WHERE mode=? AND owner_hash=? AND attempts<5 AND consumed_at IS NULL AND sent_at>?
    RETURNING consumed_at`)
    .bind(restoreDigest(config, owner, email, code), now, config.mode, owner, now - verificationWindow).first();
  return Boolean(row?.consumed_at);
}

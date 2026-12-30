// Adds up SOU's holder-reward payouts from the chain and serves the total at /api/rewards.
// Needs the secret HELIUS_API_KEY. Without it the counter stays hidden and the site works as before.
import { DurableObject } from 'cloudflare:workers';

const MINT = 'HBo4vhBfm1xhp8XVyeaDhQ2vKq79nA3TL4Tu6Uu6pump';
// PDA ["holder-rewards", MINT] under the pump program: SOU's own rewards account.
const REWARDS_ACCOUNT = 'Ezouj3Eh6kbvjbjZ67UWUquU7PvL8f4HNXp1VCbDg5i';
const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';
const SOL_QUOTES = ['So11111111111111111111111111111111111111112', '11111111111111111111111111111111'];
// Anchor event tag, then the DistributeFeeToHoldersEvent discriminator.
const EVENT = [228, 69, 165, 46, 81, 203, 154, 29, 227, 190, 215, 206, 176, 180, 165, 132];
const BATCH = 30; // stays under the free plan's 50 requests per run

// Secret names are case-sensitive, so accept either spelling.
const apiKey = env => (env.HELIUS_API_KEY || env.helius_api_key || '').trim();

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function decode58(text) {
  let n = 0n;
  for (const c of text) n = n * 58n + BigInt(ALPHABET.indexOf(c));
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n & 255n)); n >>= 8n; }
  for (const c of text) { if (c !== '1') break; bytes.unshift(0); }
  return bytes;
}
function encode58(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = '1' + out; }
  return out;
}

// Lamports paid to SOU holders by one transaction.
export function payoutsIn(tx) {
  if (!tx?.meta || tx.meta.err) return { lamports: 0n, count: 0 };
  const loaded = tx.meta.loadedAddresses || { writable: [], readonly: [] };
  const keys = [...tx.transaction.message.accountKeys, ...loaded.writable, ...loaded.readonly];
  let lamports = 0n, count = 0;
  for (const group of tx.meta.innerInstructions || []) {
    for (const ix of group.instructions) {
      if (keys[ix.programIdIndex] !== PUMP) continue;
      const data = decode58(ix.data);
      // tag+disc 16, timestamp 8, mint 32, quote mint 32, recipients 8, total 8
      if (data.length < 104 || EVENT.some((b, i) => data[i] !== b)) continue;
      if (encode58(data.slice(24, 56)) !== MINT) continue;
      if (!SOL_QUOTES.includes(encode58(data.slice(56, 88)))) continue;
      for (let i = 7; i >= 0; i--) lamports += BigInt(data[96 + i]) << BigInt(8 * i);
      count++;
    }
  }
  return { lamports, count };
}

export class Rewards extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS tx (sig TEXT PRIMARY KEY, done INTEGER NOT NULL DEFAULT 0, lamports TEXT NOT NULL DEFAULT \'0\', count INTEGER NOT NULL DEFAULT 0)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS pending ON tx (done)');
  }

  async rpc(method, params) {
    const url = this.env.RPC_URL || `https://mainnet.helius-rpc.com/?api-key=${apiKey(this.env)}`;
    await new Promise(r => setTimeout(r, 120)); // free plans limit requests per second
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    const body = await res.json();
    if (!res.ok || body.error) throw new Error(`${method}: ${body.error?.message || res.status}`);
    return body.result;
  }

  signatures(options) {
    return this.rpc('getSignaturesForAddress', [REWARDS_ACCOUNT, { limit: 1000, commitment: 'finalized', ...options }]);
  }

  save(list) {
    for (const s of list) if (!s.err) this.sql.exec('INSERT OR IGNORE INTO tx (sig) VALUES (?)', s.signature);
  }

  // Finds new transactions, and on first run walks back through the whole history.
  async discover() {
    const kv = this.ctx.storage;
    let head = await kv.get('head');
    if (head) {
      let before, newest;
      for (let page = 0; page < 20; page++) {
        const list = await this.signatures({ until: head, ...(before && { before }) });
        this.save(list);
        newest ||= list[0]?.signature;
        if (list.length < 1000) { if (newest) await kv.put('head', newest); break; }
        before = list.at(-1).signature;
      }
    }
    if (!(await kv.get('backfilled'))) {
      const cursor = await kv.get('cursor');
      const list = await this.signatures(cursor ? { before: cursor } : {});
      this.save(list);
      if (!head && list.length) await kv.put('head', list[0].signature);
      if (list.length) await kv.put('cursor', list.at(-1).signature);
      if (list.length < 1000) await kv.put('backfilled', true);
    }
  }

  async alarm() {
    let wait = 30000;
    try {
      await this.discover();
      for (const { sig } of this.sql.exec('SELECT sig FROM tx WHERE done = 0 LIMIT ?', BATCH).toArray()) {
        const tx = await this.rpc('getTransaction', [sig, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 1 }]);
        if (!tx) continue; // try again next run
        const { lamports, count } = payoutsIn(tx);
        this.sql.exec('UPDATE tx SET done = 1, lamports = ?, count = ? WHERE sig = ?', String(lamports), count, sig);
      }
      const busy = this.pending() > 0 || !(await this.ctx.storage.get('backfilled'));
      if (!busy) await this.ctx.storage.put('updatedAt', Date.now());
      wait = busy ? 2000 : 60000;
    } catch (err) {
      console.warn(String(err.message).replace(/api-key=[^&\s]+/g, 'api-key=hidden'));
    }
    await this.ctx.storage.setAlarm(Date.now() + wait);
  }

  pending() {
    return this.sql.exec('SELECT COUNT(*) AS n FROM tx WHERE done = 0').one().n;
  }

  async fetch() {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now());
    let lamports = 0n, payouts = 0;
    for (const row of this.sql.exec('SELECT lamports, count FROM tx WHERE count > 0')) {
      lamports += BigInt(row.lamports);
      payouts += row.count;
    }
    const updatedAt = (await this.ctx.storage.get('updatedAt')) || 0;
    // "ready" only once the whole history has been counted at least once.
    return Response.json({ ready: updatedAt > 0, sol: Number(lamports) / 1e9, payouts, updatedAt }, { headers: { 'Cache-Control': 'no-store' } });
  }
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== '/api/rewards') return env.ASSETS.fetch(request);
    if (!apiKey(env) && !env.RPC_URL) return Response.json({ ready: false });
    return env.REWARDS.get(env.REWARDS.idFromName('sou')).fetch(request);
  }
};

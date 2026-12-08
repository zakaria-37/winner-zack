// Accès base de données (PostgreSQL). En test local : pg-mem (base en mémoire).
let pool;

async function getPool() {
  if (pool) return pool;
  if (process.env.USE_MEMORY_DB === '1' || !process.env.DATABASE_URL) {
    const { newDb } = require('pg-mem');
    const mem = newDb({ autoCreateForeignKeyIndices: true });
    const { Pool } = mem.adapters.createPg();
    pool = new Pool();
    console.log('[db] base en mémoire (pg-mem) — données perdues au redémarrage');
  } else {
    const { Pool } = require('pg');
    const ssl = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false };
    pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl, max: 5 });
  }
  return pool;
}

async function q(text, params = []) {
  const p = await getPool();
  const res = await p.query(text, params);
  return res.rows;
}

async function migrate() {
  await q(`CREATE TABLE IF NOT EXISTS products (
    id SERIAL PRIMARY KEY,
    url TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    platform TEXT,
    niche TEXT,
    image_url TEXT,
    video_url TEXT,
    sales_proof TEXT,
    sales_count INTEGER DEFAULT 0,
    price TEXT,
    functions TEXT,
    material TEXT,
    difficulty TEXT,
    price_da INTEGER,
    wholesale_da INTEGER,
    keywords TEXT,
    link_kind TEXT,
    score REAL DEFAULT 0,
    prev_sales INTEGER,
    trend REAL DEFAULT 0,
    seen_count INTEGER DEFAULT 1,
    followed BOOLEAN DEFAULT FALSE,
    hidden BOOLEAN DEFAULT FALSE,
    first_seen TIMESTAMPTZ DEFAULT NOW(),
    last_seen TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS snapshots (
    id SERIAL PRIMARY KEY,
    product_id INTEGER NOT NULL,
    sales_count INTEGER,
    score REAL,
    at TIMESTAMPTZ DEFAULT NOW()
  )`);
  await q(`CREATE TABLE IF NOT EXISTS niches (
    name TEXT PRIMARY KEY,
    weight REAL DEFAULT 1,
    followed BOOLEAN DEFAULT FALSE,
    keywords TEXT DEFAULT '',
    last_searched TIMESTAMPTZ
  )`);
  await q(`CREATE TABLE IF NOT EXISTS runs (
    id SERIAL PRIMARY KEY,
    started_at TIMESTAMPTZ DEFAULT NOW(),
    finished_at TIMESTAMPTZ,
    status TEXT DEFAULT 'running',
    trigger TEXT,
    niches TEXT,
    found INTEGER DEFAULT 0,
    added INTEGER DEFAULT 0,
    message TEXT
  )`);
}

module.exports = { q, migrate };

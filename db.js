require('dotenv').config();
const { createClient } = require('@libsql/client');

let db;

function getDB() {
  if (!db) {
    db = createClient({
      url: process.env.TURSO_DATABASE_URL,
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
  }
  return db;
}

async function initDB() {
  const db = getDB();
  await db.batch([
    `CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      email         TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name     TEXT NOT NULL,
      phone         TEXT,
      city          TEXT DEFAULT 'Istanbul',
      country       TEXT DEFAULT 'Turkey',
      created_at    TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS subscriptions (
      id                      INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id                 INTEGER NOT NULL REFERENCES users(id),
      plan                    TEXT NOT NULL DEFAULT 'free',
      iyzico_subscription_ref TEXT,
      iyzico_customer_ref     TEXT,
      iyzico_pricing_plan_ref TEXT,
      status                  TEXT NOT NULL DEFAULT 'active',
      current_period_start    TEXT,
      current_period_end      TEXT,
      cancel_at_period_end    INTEGER DEFAULT 0,
      checkout_token          TEXT,
      created_at              TEXT DEFAULT (datetime('now')),
      updated_at              TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE TABLE IF NOT EXISTS webhook_events (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type       TEXT NOT NULL,
      payload          TEXT NOT NULL,
      subscription_ref TEXT,
      processed        INTEGER DEFAULT 0,
      received_at      TEXT DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_subscriptions_user_id ON subscriptions(user_id)`,
    `CREATE INDEX IF NOT EXISTS idx_subscriptions_checkout_token ON subscriptions(checkout_token)`,
    `CREATE INDEX IF NOT EXISTS idx_subscriptions_iyzico_ref ON subscriptions(iyzico_subscription_ref)`,
  ], 'write');
  console.log('Database ready (Turso)');
}

module.exports = { getDB, initDB };
